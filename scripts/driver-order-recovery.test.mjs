import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findRecoverableOpenOrders, latestOrderChangeMillis } from '../driver-order-recovery.js';

const stamp = value => ({ toMillis: () => value });

test('recovers only still-searching orders created or updated after the last server sync', () => {
  const orders = [
    { id: 'new', status: 'searching', createdAt: stamp(1200), updatedAt: stamp(1200) },
    { id: 'raised', status: 'searching', createdAt: stamp(800), updatedAt: stamp(1400) },
    { id: 'old', status: 'searching', createdAt: stamp(700), updatedAt: stamp(900) },
    { id: 'accepted', status: 'accepted', createdAt: stamp(1500), updatedAt: stamp(1500) },
    { id: 'cancelled', status: 'cancelled', createdAt: stamp(1600), updatedAt: stamp(1600) },
    { id: 'missing-time', status: 'searching' }
  ];
  assert.deepEqual(
    findRecoverableOpenOrders(orders, 1000).map(order => order.id),
    ['new', 'raised']
  );
});

test('uses the expected status for auction orders', () => {
  const orders = [
    { id: 'auction-new', status: 'bidding', createdAt: stamp(1200) },
    { id: 'ordinary', status: 'searching', createdAt: stamp(1300) }
  ];
  assert.deepEqual(findRecoverableOpenOrders(orders, 1000, 'bidding').map(order => order.id), ['auction-new']);
});

test('does not treat a first-time or invalid sync marker as a recovery window', () => {
  const orders = [{ id: 'old', status: 'searching', createdAt: stamp(1200) }];
  assert.deepEqual(findRecoverableOpenOrders(orders, 0), []);
  assert.deepEqual(findRecoverableOpenOrders(orders, NaN), []);
  assert.deepEqual(findRecoverableOpenOrders(orders, null), []);
  assert.deepEqual(findRecoverableOpenOrders(null, 1000), []);
});

test('supports numeric timestamps and strict boundary comparison', () => {
  const orders = [
    { id: 'same', status: 'searching', createdAt: 1000 },
    { id: 'later', status: 'searching', updatedAt: 1001 }
  ];
  assert.deepEqual(findRecoverableOpenOrders(orders, 1000).map(order => order.id), ['later']);
});


test('uses precise Firestore seconds and nanoseconds when tracking order changes', () => {
  const orders = [
    { status: 'searching', createdAt: { seconds: 10, nanoseconds: 100000000 } },
    { status: 'searching', createdAt: { seconds: 10, nanoseconds: 900000000 } }
  ];
  assert.equal(latestOrderChangeMillis(orders), 10900);
  assert.deepEqual(
    findRecoverableOpenOrders(orders, 10100).length,
    1
  );
});

test('latest order change marker is independent of the device clock', () => {
  const orders = [
    { createdAt: stamp(1200), updatedAt: stamp(1200) },
    { createdAt: stamp(900), updatedAt: stamp(1400) }
  ];
  assert.equal(latestOrderChangeMillis(orders), 1400);
  assert.equal(latestOrderChangeMillis([]), 0);
  assert.equal(latestOrderChangeMillis(null), 0);
});
