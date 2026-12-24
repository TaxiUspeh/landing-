const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createCarpoolBookingPushHandler } = require('./carpool-booking-push.cjs');

function fixture({ subscriptions = [], send } = {}) {
  const records = new Map([['carpoolBookings/booking-1', { status: 'confirmed', driverUid: 'driver-1' }]]);
  const calls = [];
  const db = {
    doc(path) {
      return {
        path,
        async get() {
          const value = records.get(path);
          return { exists: value !== undefined, data: () => value };
        },
        async set(value, options = {}) {
          const current = records.get(path) || {};
          records.set(path, options.merge ? { ...current, ...value } : value);
        }
      };
    },
    async runTransaction(callback) {
      const writes = [];
      const transaction = {
        async get(ref) {
          const value = records.get(ref.path);
          return { exists: value !== undefined, data: () => value };
        },
        set(ref, value, options = {}) {
          writes.push(() => {
            const current = records.get(ref.path) || {};
            records.set(ref.path, options.merge ? { ...current, ...value } : value);
          });
        },
        delete(ref) { writes.push(() => records.delete(ref.path)); }
      };
      const result = await callback(transaction);
      writes.forEach(write => write());
      return result;
    }
  };
  const rows = subscriptions.map((token, index) => ({
    ref: db.doc(`driverPushTokens/device-${index}`),
    data: () => ({ token, uid: 'driver-1', enabled: true })
  }));
  rows.forEach((row, index) => records.set(row.ref.path, { token: subscriptions[index], uid: 'driver-1', enabled: true }));
  const messaging = {
    async sendEachForMulticast(payload) {
      calls.push(payload.tokens);
      return send ? send(payload, calls.length, records) : {
        successCount: payload.tokens.length,
        failureCount: 0,
        responses: payload.tokens.map(() => ({ success: true }))
      };
    }
  };
  const handler = createCarpoolBookingPushHandler({
    db, messaging, eligibleSubscriptions: async () => rows,
    Timestamp: { fromMillis: value => ({ toMillis: () => value }) },
    now: () => 1000000,
    logger: { info() {} }
  });
  const event = {
    id: 'event-confirmed-1',
    time: new Date(1000000).toISOString(),
    params: { bookingId: 'booking-1' },
    data: {
      before: { data: () => ({ status: 'pending' }) },
      after: { data: () => ({ status: 'confirmed', driverUid: 'driver-1' }) }
    }
  };
  return { handler, event, records, calls };
}

test('a redelivered booking event does not send the same notification twice', async () => {
  const f = fixture({ subscriptions: ['token-a'] });
  await f.handler(f.event);
  await f.handler(f.event);
  assert.equal(f.calls.length, 1);
  assert.deepEqual(f.calls[0], ['token-a']);
  assert.equal([...f.records.entries()].some(([path, value]) => path.startsWith('driverPushDeliveries/') && value.complete === true), true);
});

test('a retry sends only destinations that were not previously accepted by FCM', async () => {
  const f = fixture({
    subscriptions: ['token-ok', 'token-retry'],
    send: (payload, call) => call === 1 ? {
      successCount: 1, failureCount: 1,
      responses: [{ success: true }, { success: false, error: { code: 'messaging/internal-error' } }]
    } : {
      successCount: 1, failureCount: 0,
      responses: [{ success: true }]
    }
  });
  await assert.rejects(f.handler(f.event), /temporarily unavailable/);
  await f.handler(f.event);
  assert.deepEqual(f.calls, [['token-ok', 'token-retry'], ['token-retry']]);
});

test('an outdated booking event is ignored after the booking has moved to another status', async () => {
  const f = fixture({ subscriptions: ['token-a'] });
  f.records.set('carpoolBookings/booking-1', { status: 'cancelled', driverUid: 'driver-1' });
  await f.handler(f.event);
  assert.equal(f.calls.length, 0);
});

test('a late invalid-token response does not delete a token refreshed during the send', async () => {
  const f = fixture({
    subscriptions: ['old-token'],
    send: (_payload, _call, records) => {
      records.set('driverPushTokens/device-0', { token: 'new-token', uid: 'driver-1', enabled: true });
      return {
        successCount: 0, failureCount: 1,
        responses: [{ success: false, error: { code: 'messaging/registration-token-not-registered' } }]
      };
    }
  });
  await f.handler(f.event);
  assert.deepEqual(f.records.get('driverPushTokens/device-0'), {
    token: 'new-token', uid: 'driver-1', enabled: true
  });
});
