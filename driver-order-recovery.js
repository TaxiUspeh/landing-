const timestampMillis = value => {
  if (Number.isFinite(value?.seconds) && Number.isFinite(value?.nanoseconds)) {
    return value.seconds * 1000 + value.nanoseconds / 1e6;
  }
  if (typeof value?.toMillis === 'function') return value.toMillis();
  return Number.isFinite(value) ? value : 0;
};

export function latestOrderChangeMillis(orders) {
  if (!Array.isArray(orders)) return 0;
  return orders.reduce((latest, order) => Math.max(
    latest,
    timestampMillis(order?.createdAt),
    timestampMillis(order?.updatedAt)
  ), 0);
}

// Return only still-open orders changed after this device last confirmed a
// server-backed snapshot. The caller supplies the expected status so auction
// offers and ordinary searching orders can share the same recovery logic.
export function findRecoverableOpenOrders(orders, lastSyncedAt, expectedStatus = 'searching') {
  if (!Number.isFinite(lastSyncedAt) || lastSyncedAt <= 0 || !Array.isArray(orders)) return [];
  return orders.filter(order => {
    if (order?.status !== expectedStatus) return false;
    const changedAt = Math.max(timestampMillis(order.createdAt), timestampMillis(order.updatedAt));
    return changedAt > lastSyncedAt;
  });
}
