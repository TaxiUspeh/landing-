const test = require('node:test');
const assert = require('node:assert/strict');
const { createTaxiSearchExpiryHandler } = require('./taxi-search-expiry.cjs');

function makeDb(initial, { failTransactionsFor = [] } = {}) {
  const documents = new Map(Object.entries(initial).map(([id, data]) => [id, { ...data }]));
  const refs = new Map();
  const failingIds = new Set(failTransactionsFor);
  const refFor = id => {
    if (!refs.has(id)) refs.set(id, { id, path: `orders/${id}` });
    return refs.get(id);
  };
  const db = {
    collection(name) {
      assert.equal(name, 'orders');
      let after = null;
      let pageSize = 500;
      const query = {
        where(field, op, value) {
          assert.equal(field, 'status'); assert.equal(op, '=='); assert.equal(value, 'searching');
          return query;
        },
        limit(value) { pageSize = value; return query; },
        startAfter(snapshot) { after = snapshot.id; return query; },
        async get() {
          const ids = [...documents.keys()]
            .filter(id => !after || id > after)
            .filter(id => documents.get(id).status === 'searching')
            .sort((a, b) => a.localeCompare(b))
            .slice(0, pageSize);
          return { empty: ids.length === 0, docs: ids.map(id => ({
            id, ref: refFor(id), data: () => documents.get(id)
          })) };
        }
      };
      return query;
    },
    async runTransaction(callback) {
      const updates = [];
      const tx = {
        async get(ref) {
          if (failingIds.has(ref.id)) {
            const error = new Error('simulated transaction failure');
            error.code = 'unavailable';
            throw error;
          }
          const data = documents.get(ref.id);
          return { exists: Boolean(data), data: () => data };
        },
        update(ref, patch) { updates.push([ref.id, patch]); }
      };
      const result = await callback(tx);
      for (const [id, patch] of updates) Object.assign(documents.get(id), patch);
      return result;
    }
  };
  return { db, documents };
}

test('pauses only expired unassigned taxi orders using resumed period timestamp', async () => {
  const now = 2_000_000;
  const old = now - 5 * 60 * 1000 - 1;
  const fresh = now - 4 * 60 * 1000;
  const { db, documents } = makeDb({
    expired: { serviceType: 'taxi', status: 'searching', createdAt: old },
    resumed: { serviceType: 'taxi', status: 'searching', createdAt: old, searchPeriodStartedAt: fresh },
    assigned: { serviceType: 'taxi', status: 'searching', createdAt: old, assignedDriverUid: 'driver-1' },
    nullDriver: { serviceType: 'taxi', status: 'searching', createdAt: old, assignedDriverUid: null },
    delivery: { serviceType: 'delivery', status: 'searching', createdAt: old },
    accepted: { serviceType: 'taxi', status: 'accepted', createdAt: old }
  });
  const handler = createTaxiSearchExpiryHandler({
    db,
    Timestamp: { fromMillis: value => ({ toMillis: () => value }) },
    now: () => now,
    logger: { info() {}, error() {} }
  });
  const result = await handler();
  assert.deepEqual(result, { scanned: 5, paused: 2, skipped: 3 });
  assert.equal(documents.get('expired').status, 'search_paused');
  assert.equal(documents.get('nullDriver').status, 'search_paused');
  assert.equal(documents.get('resumed').status, 'searching');
  assert.equal(documents.get('assigned').status, 'searching');
  assert.equal(documents.get('delivery').status, 'searching');
  assert.equal(documents.get('accepted').status, 'accepted');
});

test('continues processing other orders after one transaction fails and fails the sweep for retry', async () => {
  const now = 3_000_000;
  const old = now - 5 * 60 * 1000 - 1;
  const { db, documents } = makeDb({
    'a-failing-order': { serviceType: 'taxi', status: 'searching', createdAt: old },
    'b-valid-order': { serviceType: 'taxi', status: 'searching', createdAt: old }
  }, { failTransactionsFor: ['a-failing-order'] });
  const loggedErrors = [];
  const handler = createTaxiSearchExpiryHandler({
    db,
    Timestamp: { fromMillis: value => ({ toMillis: () => value }) },
    now: () => now,
    logger: { info() {}, error: (...args) => loggedErrors.push(args) }
  });

  await assert.rejects(handler(), /1 failed order/);
  assert.equal(documents.get('a-failing-order').status, 'searching');
  assert.equal(documents.get('b-valid-order').status, 'search_paused');
  assert.equal(loggedErrors.length, 1);
});

test('processes more than one page without skipping remaining expired orders', async () => {
  const now = 4_000_000;
  const old = now - 5 * 60 * 1000 - 1;
  const initial = Object.fromEntries(Array.from({ length: 501 }, (_, index) => [
    `taxi-${String(index).padStart(4, '0')}`,
    { serviceType: 'taxi', status: 'searching', createdAt: old }
  ]));
  const { db, documents } = makeDb(initial);
  const handler = createTaxiSearchExpiryHandler({
    db,
    Timestamp: { fromMillis: value => ({ toMillis: () => value }) },
    now: () => now,
    logger: { info() {}, error() {} }
  });

  const result = await handler();
  assert.equal(result.scanned, 501);
  assert.equal(result.paused, 501);
  assert.equal([...documents.values()].filter(order => order.status === 'search_paused').length, 501);
});
