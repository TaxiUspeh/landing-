import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findRecoverableOpenOrders } from '../driver-order-recovery.js';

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
