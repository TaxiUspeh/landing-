const { test } = require('node:test');
const assert = require('node:assert/strict');
const { removeInvalidPushSubscription } = require('./push-token-cleanup.cjs');

function fixture(initialToken) {
  const records = new Map([['driverPushTokens/device', { token: initialToken, enabled: true }]]);
  let beforeRead = null;
  const ref = { path: 'driverPushTokens/device' };
  const db = {
    async runTransaction(callback) {
      const writes = [];
      const transaction = {
        async get(document) {
          if (beforeRead) {
            const change = beforeRead;
            beforeRead = null;
            change(records);
          }
          const value = records.get(document.path);
          return { exists: value !== undefined, data: () => value };
        },
        delete(document) { writes.push(() => records.delete(document.path)); }
      };
      const result = await callback(transaction);
      writes.forEach(write => write());
      return result;
    }
  };
  return { db, ref, records, replaceBeforeRead(change) { beforeRead = change; } };
}

test('removes a registration only when the stored token is still the invalid token', async () => {
  const f = fixture('expired-token');
  const removed = await removeInvalidPushSubscription(f.db, f.ref, 'expired-token');
  assert.equal(removed, true);
  assert.equal(f.records.has(f.ref.path), false);
});

test('preserves a refreshed token when an older FCM response arrives late', async () => {
  const f = fixture('expired-token');
  f.replaceBeforeRead(records => records.set(f.ref.path, { token: 'new-token', enabled: true }));
  const removed = await removeInvalidPushSubscription(f.db, f.ref, 'expired-token');
  assert.equal(removed, false);
  assert.deepEqual(f.records.get(f.ref.path), { token: 'new-token', enabled: true });
});

test('does not recreate or delete a subscription that was already removed', async () => {
  const f = fixture('expired-token');
  f.records.delete(f.ref.path);
  const removed = await removeInvalidPushSubscription(f.db, f.ref, 'expired-token');
  assert.equal(removed, false);
  assert.equal(f.records.has(f.ref.path), false);
});

test('rejects incomplete cleanup arguments', async () => {
  await assert.rejects(removeInvalidPushSubscription({}, null, ''), TypeError);
});
