import test from 'node:test';
import assert from 'node:assert/strict';
import { cargoServiceDetails, auctionServiceDetails } from '../order-service-schema.js';

test('cargo details expose the same description and mover fields for every order source', () => {
  assert.deepEqual(cargoServiceDetails({ description: 'Диван', movers: '2' }), {
    description: 'Диван', cargoDescription: 'Диван', movers: 2
  });
  assert.deepEqual(cargoServiceDetails({ cargoDescription: 'Шкаф', movers: 1 }), {
    description: 'Шкаф', cargoDescription: 'Шкаф', movers: 1
  });
});

test('cargo schema preserves a supplied calculated fare without requiring it for dispatcher orders', () => {
  const fare = { firstHour: 6000, movers: 2 };
  assert.deepEqual(cargoServiceDetails({ description: 'Груз', movers: 2, cargoFare: fare }), {
    description: 'Груз', cargoDescription: 'Груз', movers: 2, cargoFare: fare
  });
  assert.equal(Object.hasOwn(cargoServiceDetails({ description: 'Груз' }), 'cargoFare'), false);
});

test('auction details use one shared price field and validate the amount', () => {
  assert.deepEqual(auctionServiceDetails(3500), { proposedPrice: 3500, priceSource: 'customer_offer' });
  assert.throws(() => auctionServiceDetails(3500.5), RangeError);
  assert.throws(() => auctionServiceDetails(499), RangeError);
});
