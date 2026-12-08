const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createNewOrderPushHandler } = require('./new-order-push');

function fixture(send) {
  const records = new Map([
    ['orders/order-1', { status: 'searching', source: 'online', serviceType: 'taxi' }]
  ]);
  const calls = [];
  const ref = path => ({
    path,
    async get() {
      const value = records.get(path);
      return { exists: value !== undefined, data: () => value };
    },
    async set(value, options = {}) {
      records.set(path, options.merge ? { ...(records.get(path) || {}), ...value } : value);
    },
    async delete() { records.delete(path); }
  });
  const db = {
    doc: ref,
    async runTransaction(callback) {
      return callback({
        get: async document => {
          const value = records.get(document.path);
          return { exists: value !== undefined, data: () => value };
        },
        set: (document, value, options = {}) => {
          records.set(document.path, options.merge ? { ...(records.get(document.path) || {}), ...value } : value);
        },
        delete: document => records.delete(document.path)
      });
    }
  };
  const subscriptions = ['token-a', 'token-b'].map((token, index) => {
    const subscriptionRef = ref(`driverPushTokens/device-${index}`);
    records.set(subscriptionRef.path, { token });
    return { data: () => ({ token }), ref: subscriptionRef };
  });
  const handler = createNewOrderPushHandler({
    db,
    messaging: { sendEachForMulticast: async message => {
      calls.push(message.tokens);
      return send(message.tokens, calls.length);
    } },
    Timestamp: { fromMillis: value => ({ toMillis: () => value }) },
    logger: { info() {} },
    eligibleSubscriptions: async () => subscriptions,
    soberExpensesReady: () => true,
    portalUrl: 'https://example.test/drivers.html',
    now: () => 1000000
  });
  const event = {
    id: 'event-1',
    time: new Date(1000000).toISOString(),
    params: { orderId: 'order-1' },
    data: { data: () => ({ status: 'searching' }) }
  };
  return { handler, event, calls, records };
}

test('retries only tokens not confirmed as delivered after a partial FCM failure', async () => {
  const f = fixture((tokens, attempt) => attempt === 1
    ? { successCount: 1, failureCount: 1, responses: [
      { success: true },
      { success: false, error: { code: 'messaging/server-unavailable' } }
    ] }
    : { successCount: 1, failureCount: 0, responses: [{ success: true }] });
  await assert.rejects(f.handler(f.event), /need retry/);
  await f.handler(f.event);
  assert.deepEqual(f.calls, [['token-a', 'token-b'], ['token-b']]);
});

test('does not send a stale creation event after the five-minute recovery window', async () => {
  const f = fixture(() => { throw new Error('must not send'); });
  f.event.time = new Date(1000000 - 300001).toISOString();
  await f.handler(f.event);
  assert.deepEqual(f.calls, []);
});

test('does not send if the order is no longer open', async () => {
  const f = fixture(() => { throw new Error('must not send'); });
  f.records.set('orders/order-1', { status: 'cancelled', source: 'online', serviceType: 'taxi' });
  await f.handler(f.event);
  assert.deepEqual(f.calls, []);
});


test('retries tokens when FCM returns fewer per-token results than requested', async () => {
  const f = fixture((tokens, attempt) => attempt === 1
    ? { successCount: 1, failureCount: 0, responses: [{ success: true }] }
    : { successCount: 1, failureCount: 0, responses: [{ success: true }] });
  await assert.rejects(f.handler(f.event), /need retry/);
  await f.handler(f.event);
  assert.deepEqual(f.calls, [['token-a', 'token-b'], ['token-b']]);
});

test('removes invalid registration tokens without retrying them', async () => {
  const f = fixture(() => ({ successCount: 1, failureCount: 1, responses: [
    { success: false, error: { code: 'messaging/registration-token-not-registered' } },
    { success: true }
  ] }));
  await f.handler(f.event);
  assert.equal(f.records.has('driverPushTokens/device-0'), false);
  assert.equal(f.records.has('driverPushTokens/device-1'), true);
  const delivery = [...f.records.entries()].find(([path]) => path.startsWith('driverPushDeliveries/'))?.[1];
  assert.equal(delivery?.complete, true);
});


test('does not send the same completed creation event twice', async () => {
  const f = fixture(tokens => ({
    successCount: tokens.length,
    failureCount: 0,
    responses: tokens.map(() => ({ success: true }))
  }));
  await f.handler(f.event);
  await f.handler(f.event);
  assert.deepEqual(f.calls, [['token-a', 'token-b']]);
});

test('releases the processing lease after a thrown FCM request so Eventarc can retry', async () => {
  let attempt = 0;
  const f = fixture(() => {
    attempt += 1;
    if (attempt === 1) throw new Error('temporary FCM outage');
    return { successCount: 2, failureCount: 0, responses: [{ success: true }, { success: true }] };
  });
  await assert.rejects(f.handler(f.event), /temporary FCM outage/);
  await f.handler(f.event);
  assert.equal(attempt, 2);
  const delivery = [...f.records.entries()].find(([path]) => path.startsWith('driverPushDeliveries/'))?.[1];
  assert.equal(delivery?.complete, true);
});
