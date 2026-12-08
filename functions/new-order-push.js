const { createHash } = require('node:crypto');

const INVALID_TOKEN_CODES = new Set([
  'messaging/invalid-registration-token',
  'messaging/registration-token-not-registered'
]);
const hash = value => createHash('sha256').update(value).digest('hex');
const millis = value => value?.toMillis?.() ?? 0;

function chunks(values, size) {
  const result = [];
  for (let index = 0; index < values.length; index += size) result.push(values.slice(index, index + size));
  return result;
}

function isEligibleOrder(order) {
  if (!order) return null;
  if (order.status === 'searching' && ['online', 'dispatcher'].includes(order.source)) {
    return { delivery: 'all_drivers', targetUid: '' };
  }
  const assignedDriverUid = String(order.assignedDriverUid || '');
  if (order.source === 'dispatcher' && order.status === 'accepted'
    && order.assignmentSource === 'dispatcher' && assignedDriverUid) {
    return { delivery: 'assigned_driver', targetUid: assignedDriverUid };
  }
  return null;
}

function createNewOrderPushHandler({ db, messaging, Timestamp, logger, eligibleSubscriptions,
  soberExpensesReady, portalUrl, now = Date.now }) {
  async function removeInvalidSubscription(ref, token) {
    await db.runTransaction(async transaction => {
      const snapshot = await transaction.get(ref);
      if (snapshot.exists && snapshot.data().token === token) transaction.delete(ref);
    });
  }

  return async function notifyNewOnlineOrder(event) {
    const eventOrder = event.data?.data();
    const orderId = String(event.params?.orderId || '');
    if (!eventOrder || !orderId) return;

    const eventTime = Date.parse(event.time || '');
    if (Number.isFinite(eventTime) && now() - eventTime > 300000) return;

    const orderRef = db.doc(`orders/${orderId}`);
    const currentOrder = (await orderRef.get()).data();
    const route = isEligibleOrder(currentOrder);
    if (!route) return;
    if (currentOrder.serviceType === 'soberDriver' && currentOrder.soberFare
      && !soberExpensesReady(currentOrder)) return;

    const subscriptions = await eligibleSubscriptions(route.targetUid, currentOrder);
    const uniqueSubscriptions = [...new Map(subscriptions
      .filter(snapshot => typeof snapshot.data()?.token === 'string' && snapshot.data().token)
      .map(snapshot => [snapshot.data().token, snapshot])).values()];
    if (!uniqueSubscriptions.length) {
      logger.info('Нет активных устройств для пуша заказа.', { orderId });
      return;
    }

    const eventRef = db.doc(`driverPushDeliveries/${hash(`new-order:${event.id || event.time || orderId}:${orderId}`)}`);
    const delivered = await db.runTransaction(async transaction => {
      const snapshot = await transaction.get(eventRef);
      const record = snapshot.data() || {};
      if (record.complete) return null;
      if (millis(record.leaseUntil) > now()) throw new Error('New-order push delivery is already running');
      transaction.set(eventRef, {
        ...record,
        orderId,
        leaseUntil: Timestamp.fromMillis(now() + 90000),
        expiresAt: Timestamp.fromMillis(now() + 7 * 86400000)
      }, { merge: true });
      return record.delivered || [];
    });
    if (delivered === null) return;

    const done = new Set(delivered);
    const pending = uniqueSubscriptions.filter(snapshot => !done.has(hash(snapshot.data().token)));
    const url = `${portalUrl}?order=${encodeURIComponent(orderId)}#driver-online-orders`;
    const message = {
      data: {
        type: 'new_order',
        orderId,
        title: route.delivery === 'assigned_driver'
          ? 'Диспетчер назначил заказ'
          : currentOrder.source === 'dispatcher' ? 'Новый заказ от диспетчера' : 'Новый онлайн-заказ',
        body: currentOrder.serviceType === 'cargo'
          ? 'Грузоперевозка: откройте кабинет, чтобы посмотреть маршрут и цену.'
          : 'Откройте кабинет, чтобы посмотреть маршрут и цену.',
        url
      },
      webpush: {
        headers: { TTL: '300', Urgency: 'high' },
        fcmOptions: { link: url }
      }
    };

    try {
      for (const group of chunks(pending, 500)) {
        const latestOrder = (await orderRef.get()).data();
        const latestRoute = isEligibleOrder(latestOrder);
        if (!latestRoute || latestRoute.delivery !== route.delivery
          || latestRoute.targetUid !== route.targetUid) break;

        const response = await messaging.sendEachForMulticast({
          ...message,
          tokens: group.map(snapshot => snapshot.data().token)
        });
        let hasRetryableFailure = !Array.isArray(response?.responses)
          || response.responses.length !== group.length;
        const invalid = [];
        for (let index = 0; index < group.length; index += 1) {
          const result = response?.responses?.[index];
          if (!result) {
            hasRetryableFailure = true;
            continue;
          }
          const subscription = group[index];
          const token = subscription.data().token;
          if (result.success || INVALID_TOKEN_CODES.has(result.error?.code)) {
            done.add(hash(token));
            if (!result.success) invalid.push({ ref: subscription.ref, token });
          } else {
            hasRetryableFailure = true;
          }
        }
        await eventRef.set({ delivered: [...done] }, { merge: true });
        await Promise.all(invalid.map(item => removeInvalidSubscription(item.ref, item.token)));
        logger.info('Пуш заказа обработан.', {
          orderId,
          delivery: route.delivery,
          sent: response.successCount,
          failed: response.failureCount
        });
        if (hasRetryableFailure) throw new Error('Some new-order pushes need retry');
      }
      await eventRef.set({ complete: true }, { merge: true });
    } finally {
      await eventRef.set({ leaseUntil: Timestamp.fromMillis(0) }, { merge: true });
    }
  };
}

module.exports = { createNewOrderPushHandler, isEligibleOrder };
