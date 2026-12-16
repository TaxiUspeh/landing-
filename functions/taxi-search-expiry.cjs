const TAXI_SEARCH_WINDOW_MS = 5 * 60 * 1000;
const PAGE_SIZE = 500;

function timestampMillis(value) {
  if (typeof value?.toMillis === 'function') return value.toMillis();
  if (value instanceof Date) return value.getTime();
  return Number.isFinite(Number(value)) ? Number(value) : 0;
}

function hasAssignedDriver(order) {
  const uid = order?.assignedDriverUid;
  return uid !== undefined && uid !== null && uid !== '';
}

function createTaxiSearchExpiryHandler({ db, Timestamp, logger = console, now = () => Date.now() }) {
  if (!db || !Timestamp) throw new TypeError('db and Timestamp are required');

  return async function pauseExpiredTaxiSearchOrders() {
    const cutoff = now() - TAXI_SEARCH_WINDOW_MS;
    let scanned = 0;
    let paused = 0;
    let skipped = 0;
    let cursor = null;

    while (true) {
      let query = db.collection('orders').where('status', '==', 'searching').limit(PAGE_SIZE);
      if (cursor) query = query.startAfter(cursor);
      const page = await query.get();
      if (page.empty) break;

      for (const snapshot of page.docs) {
        scanned += 1;
        const order = snapshot.data();
        if (order.serviceType !== 'taxi' || hasAssignedDriver(order)) {
          skipped += 1;
          continue;
        }
        const startedAt = timestampMillis(order.searchPeriodStartedAt || order.createdAt);
        if (!startedAt || startedAt > cutoff) {
          skipped += 1;
          continue;
        }

        const changed = await db.runTransaction(async transaction => {
          const freshSnapshot = await transaction.get(snapshot.ref);
          if (!freshSnapshot.exists) return false;
          const fresh = freshSnapshot.data();
          if (fresh.status !== 'searching' || fresh.serviceType !== 'taxi' || hasAssignedDriver(fresh)) return false;
          const freshStartedAt = timestampMillis(fresh.searchPeriodStartedAt || fresh.createdAt);
          if (!freshStartedAt || freshStartedAt > cutoff) return false;

          transaction.update(snapshot.ref, {
            status: 'search_paused',
            updatedAt: Timestamp.fromMillis(now())
          });
          return true;
        });
        if (changed) paused += 1;
        else skipped += 1;
      }

      cursor = page.docs[page.docs.length - 1];
      if (page.docs.length < PAGE_SIZE) break;
    }

    logger.info?.('Taxi search expiry sweep completed', { scanned, paused, skipped });
    return { scanned, paused, skipped };
  };
}

module.exports = {
  TAXI_SEARCH_WINDOW_MS,
  createTaxiSearchExpiryHandler,
  hasAssignedDriver,
  timestampMillis
};
