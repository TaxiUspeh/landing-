async function removeInvalidPushSubscription(db, ref, token) {
  if (!db || typeof db.runTransaction !== 'function' || !ref
    || typeof token !== 'string' || !token) {
    throw new TypeError('A Firestore database, subscription reference and token are required.');
  }
  return db.runTransaction(async transaction => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists || snapshot.data()?.token !== token) return false;
    transaction.delete(ref);
    return true;
  });
}

module.exports = { removeInvalidPushSubscription };
