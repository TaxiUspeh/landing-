const assert = require('node:assert/strict');
const { initializeApp, deleteApp } = require('firebase-admin/app');
const { getFirestore, Timestamp } = require('firebase-admin/firestore');
const { createTaxiSearchExpiryHandler } = require('./taxi-search-expiry.cjs');

async function main() {
  const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST;
  const projectId = process.env.GCLOUD_PROJECT || process.env.GOOGLE_CLOUD_PROJECT || '';
  if (!emulatorHost) throw new Error('FIRESTORE_EMULATOR_HOST is required; refusing to run against a remote database.');
  if (!projectId.startsWith('demo-')) throw new Error(`Expected an isolated demo project, received: ${projectId || '(empty)'}`);

  const app = initializeApp({ projectId }, `taxi-search-expiry-emulator-${process.pid}`);
  const db = getFirestore(app);
  const now = Date.now();
  const old = Timestamp.fromMillis(now - 5 * 60 * 1000 - 1000);
  const fresh = Timestamp.fromMillis(now - 4 * 60 * 1000);
  const prefix = `__taxi_search_expiry_test_${process.pid}_`;
  const cases = {
    expired: { serviceType: 'taxi', status: 'searching', createdAt: old },
    resumed: { serviceType: 'taxi', status: 'searching', createdAt: old, searchPeriodStartedAt: fresh },
    assigned: { serviceType: 'taxi', status: 'searching', createdAt: old, assignedDriverUid: 'test-driver' },
    nullDriver: { serviceType: 'taxi', status: 'searching', createdAt: old, assignedDriverUid: null },
    delivery: { serviceType: 'delivery', status: 'searching', createdAt: old },
    accepted: { serviceType: 'taxi', status: 'accepted', createdAt: old }
  };
  const refs = Object.entries(cases).map(([key, value]) => db.collection('orders').doc(prefix + key));
  try {
    await Promise.all(refs.map((ref, index) => ref.set(Object.values(cases)[index])));
    const handler = createTaxiSearchExpiryHandler({
      db,
      Timestamp,
      now: () => now,
      logger: { info() {}, error: console.error }
    });

    await Promise.all([handler(), handler()]);
    const snapshots = await Promise.all(refs.map(ref => ref.get()));
    const statusById = Object.fromEntries(snapshots.map(snapshot => [snapshot.id.slice(prefix.length), snapshot.data().status]));

    assert.equal(statusById.expired, 'search_paused');
    assert.equal(statusById.nullDriver, 'search_paused');
    assert.equal(statusById.resumed, 'searching');
    assert.equal(statusById.assigned, 'searching');
    assert.equal(statusById.delivery, 'searching');
    assert.equal(statusById.accepted, 'accepted');
    process.stdout.write('Firestore Emulator taxi search expiry integration: PASS (concurrent runs, transactions, service/status guards)\\n');
  } finally {
    await Promise.all(refs.map(ref => ref.delete()));
    await deleteApp(app);
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
