const { createHash } = require('node:crypto');
const { removeInvalidPushSubscription } = require('./push-token-cleanup.cjs');

const INVALID_TOKEN_CODES = new Set([
  'messaging/invalid-registration-token',
  'messaging/registration-token-not-registered'
]);
const hash = value => createHash('sha256').update(value).digest('hex');
const millis = value => value?.toMillis?.() ?? 0;

function createCarpoolBookingPushHandler({ db, messaging, Timestamp, eligibleSubscriptions, logger = { info() {} }, now = Date.now }) {
  return async function notifyCarpoolBooking(event) {
    const before = event.data?.before?.data();
    const after = event.data?.after?.data();
    const bookingId = String(event.params?.bookingId || '');
    if (!bookingId || !after || before?.status === after.status
      || !['confirmed', 'cancelled', 'disputed'].includes(after.status)) return;

    const bookingRef = db.doc(`carpoolBookings/${bookingId}`);
    const currentBooking = await bookingRef.get();
    if (!currentBooking.exists || currentBooking.data()?.status !== after.status) return;

    const driverUid = String(after.driverUid || '');
    if (!driverUid) return;
    const subscriptions = await eligibleSubscriptions(driverUid);
    const unique = [...new Map(subscriptions
      .filter(snapshot => typeof snapshot.data()?.token === 'string' && snapshot.data().token)
      .map(snapshot => [snapshot.data().token, snapshot])).values()];

    const eventIdentity = String(event.id || event.time || `${bookingId}:${after.status}`);
    const deliveryRef = db.doc(`driverPushDeliveries/${hash(`carpool-booking:${eventIdentity}:${bookingId}`)}`);
    const delivered = await db.runTransaction(async transaction => {
      const snapshot = await transaction.get(deliveryRef);
      const record = snapshot.data() || {};
      if (record.complete) return null;
      if (millis(record.leaseUntil) > now()) throw new Error('Carpool booking notification is already being sent');
      transaction.set(deliveryRef, {
        ...record,
        bookingId,
        leaseUntil: Timestamp.fromMillis(now() + 90000),
        expiresAt: Timestamp.fromMillis(now() + 7 * 86400000)
      }, { merge: true });
      return record.delivered || [];
    });
    if (delivered === null) return;

    const done = new Set(delivered);
    const pending = unique.filter(snapshot => !done.has(hash(snapshot.data().token)));
    const data = {
      type: 'carpool',
      orderId: `carpool_${bookingId}`,
      title: after.status === 'confirmed' ? 'Новая бронь в вашей попутке'
        : after.status === 'cancelled' ? 'Бронь попутки отменена' : 'Бронь передана диспетчеру',
      body: 'Откройте раздел «Попутки», чтобы проверить места и пассажиров.',
      url: 'https://taxiuspeh.github.io/landing-/drivers.html?carpool=1'
    };

    try {
      for (let index = 0; index < pending.length; index += 500) {
        const latestBooking = await bookingRef.get();
        if (!latestBooking.exists || latestBooking.data()?.status !== after.status) break;
        const group = pending.slice(index, index + 500);
        const response = await messaging.sendEachForMulticast({
          data,
          tokens: group.map(snapshot => snapshot.data().token),
          webpush: { headers: { TTL: '300', Urgency: 'high' }, fcmOptions: { link: data.url } }
        });
        let retryableFailure = false;
        for (let i = 0; i < response.responses.length; i += 1) {
          const result = response.responses[i];
          const subscription = group[i];
          const token = subscription.data().token;
          if (result.success) {
            done.add(hash(token));
          } else if (INVALID_TOKEN_CODES.has(result.error?.code)) {
            await removeInvalidPushSubscription(db, subscription.ref, token);
            done.add(hash(token));
          } else {
            retryableFailure = true;
          }
        }
        await deliveryRef.set({ delivered: [...done] }, { merge: true });
        logger.info('Пуш бронирования попутки обработан.', {
          bookingId,
          sent: response.successCount,
          failed: response.failureCount
        });
        if (retryableFailure) throw new Error('Carpool booking push temporarily unavailable');
      }
      await deliveryRef.set({ complete: true }, { merge: true });
    } finally {
      await deliveryRef.set({ leaseUntil: Timestamp.fromMillis(0) }, { merge: true });
    }
  };
}

module.exports = { createCarpoolBookingPushHandler };
