import { readFile } from 'node:fs/promises';
import {
  initializeTestEnvironment,
  assertSucceeds
} from '@firebase/rules-unit-testing';
import { doc, setDoc, serverTimestamp } from 'firebase/firestore';
import { offerFields, priceSettings } from '../../customer-pricing.js';

const env = await initializeTestEnvironment({
  projectId: 'demo-taxi-rules-check',
  firestore: {
    host: '127.0.0.1',
    port: 8088,
    rules: await readFile('../../firestore.rules', 'utf8')
  }
});

const config = priceSettings();
const base = (serviceType, suffix) => ({
  orderNumber: `TU-CREATE-${serviceType}-${suffix}`,
  serviceType,
  source: 'online',
  clientUid: 'create-test-client',
  fromAddress: 'Секисовка А',
  toAddress: 'Глубокое Б',
  stops: [],
  wishes: '',
  scheduledFor: '',
  direction: '',
  status: serviceType === 'auction' ? 'bidding' : 'searching',
  createdAt: serverTimestamp(),
  updatedAt: serverTimestamp()
});

function makeOrder(type, suffix = 'VALID') {
  if (type === 'taxi') {
    return {
      ...base(type, suffix),
      ...offerFields(4232, null, 'taxi', config, 'distance'),
      priceUpdatedAt: serverTimestamp(),
      routeDistanceMeters: 18400
    };
  }
  if (type === 'delivery') {
    return {
      ...base(type, suffix),
      serviceDetails: { store: 'Магазин', items: 'Продукты' },
      ...offerFields(2200, null, 'delivery', config, 'delivery_local'),
      priceUpdatedAt: serverTimestamp(),
      routeDistanceMeters: null
    };
  }
  if (type === 'auction') {
    return {
      ...base(type, suffix),
      proposedPrice: 3000,
      priceAmount: 3000,
      priceText: '3000 ₸',
      auctionRound: 1
    };
  }
  if (type === 'soberDriver') {
    return {
      ...base(type, suffix),
      serviceDetails: { carModel: 'Toyota Camry', transmission: 'automatic' },
      ...offerFields(5000, null, 'soberDriver', config, 'sober_route'),
      priceUpdatedAt: serverTimestamp(),
      routeDistanceMeters: 12000,
      soberFare: {
        schemaVersion: 1,
        base: 'Белоусовка',
        pickupAmount: 1000,
        returnAmount: 1000
      }
    };
  }
  if (type === 'cargo') {
    return {
      ...base(type, suffix),
      priceAmount: 6000,
      priceText: 'Предварительно: 6000 ₸',
      serviceDetails: { description: 'Перевозка груза' },
      cargoFare: {
        schemaVersion: 1,
        baseAmount: 6000,
        includedMinutes: 60,
        kmRate: 250,
        moversCount: 0,
        moverAmount: 0
      }
    };
  }
  if (type === 'assistance') {
    return {
      ...base(type, suffix),
      toAddress: 'Помощь: Подкачать колесо',
      serviceDetails: {
        assistanceType: 'Подкачать колесо',
        carModel: 'Тест',
        licencePlate: '123ABC',
        task: ''
      },
      calculatedPrice: null,
      customerOfferPrice: 1500,
      finalDisplayedPrice: 1500,
      priceAmount: 1500,
      priceText: '1500 ₸',
      pricingType: 'customer_offer_unavailable',
      calculationType: 'unavailable',
      customerIncreasedPrice: false,
      priceRevision: 0,
      priceUpdatedAt: serverTimestamp()
    };
  }
  throw new Error(`Unknown service type: ${type}`);
}

// Emulator v1.22.0 can label valid false predicates as generic `evaluation error` (firebase/firebase-tools#11283).
// Treat the request's permission-denied result as the security assertion; the workflow separately fails on explicit 1000-expression overflow.
async function expectPermissionDenied(name, operation) {
  let error;
  try {
    await operation();
  } catch (caught) {
    error = caught;
  }
  if (!error) throw new Error(`${name}: expected permission-denied, operation succeeded`);
  const message = String(error.message || error);
  if (/maximum of 1000 expressions to evaluate has been reached|Unable to evaluate the expression as the maximum of 1000/i.test(message)) {
    throw new Error(`${name}: Firestore Rules exceeded the 1000-expression budget: ${message}`);
  }
  if (/Null value error|Property .+ is undefined on object/i.test(message)) {
    throw new Error(`${name}: Rules accessed an invalid or missing value: ${message}`);
  }
  if (error.code !== 'permission-denied') {
    throw new Error(`${name}: expected permission-denied, received ${error.code}: ${message}`);
  }
  if (/evaluation\\s+error/i.test(message)) {
    console.log(`PASS ${name} (permission-denied; emulator emitted its known ambiguous evaluation diagnostic)`);
  } else {
    console.log(`PASS ${name}`);
  }
}

async function expectMissingRequiredFieldDenied(name, field, operation) {
  let error;
  try {
    await operation();
  } catch (caught) {
    error = caught;
  }
  if (!error) throw new Error(`${name}: missing required field was accepted`);
  const message = String(error.message || error);
  const explicitMissingField = message.includes(`Property ${field} is undefined on object`);
  const ambiguousEmulatorDenial = /evaluation\\s+error/i.test(message);
  if (error.code !== 'permission-denied' || (!explicitMissingField && !ambiguousEmulatorDenial)) {
    throw new Error(`${name}: expected denial caused by missing ${field}, received ${error.code}: ${message}`);
  }
  console.log(ambiguousEmulatorDenial
    ? `PASS ${name} (permission-denied; emulator diagnostic is ambiguous)`
    : `PASS ${name} (missing required field denied)`);
}

try {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async context => {
    const db = context.firestore();
    for (const setting of ['cargoBooking', 'assistanceBooking', 'soberDriverBooking']) {
      await setDoc(doc(db, 'settings', setting), { schemaVersion: 1 });
    }
  });

  const client = env.authenticatedContext('create-test-client').firestore();
  for (const type of ['taxi', 'delivery', 'auction', 'soberDriver', 'cargo', 'assistance']) {
    await assertSucceeds(setDoc(doc(client, 'orders', `create-${type}`), makeOrder(type)));
    console.log(`PASS CREATE_${type}`);
  }

  const zeroPrice = makeOrder('taxi', 'ZERO');
  zeroPrice.priceAmount = 0;
  await expectPermissionDenied('REJECT_ZERO_PRICE', () =>
    setDoc(doc(client, 'orders', 'create-zero-price'), zeroPrice)
  );

  const extraField = makeOrder('taxi', 'EXTRA');
  extraField.admin = true;
  await expectPermissionDenied('REJECT_EXTRA_FIELD', () =>
    setDoc(doc(client, 'orders', 'create-extra-field'), extraField)
  );

  const missingOfferField = makeOrder('soberDriver', 'MISSING_OFFER');
  delete missingOfferField.customerOfferPrice;
  await expectMissingRequiredFieldDenied('REJECT_MISSING_SOBER_CUSTOMER_OFFER_FIELD', 'customerOfferPrice', () =>
    setDoc(doc(client, 'orders', 'create-sober-missing-offer'), missingOfferField)
  );

  const missingCalculatedField = makeOrder('soberDriver', 'MISSING_CALCULATED');
  delete missingCalculatedField.calculatedPrice;
  await expectMissingRequiredFieldDenied('REJECT_MISSING_SOBER_CALCULATED_PRICE_FIELD', 'calculatedPrice', () =>
    setDoc(doc(client, 'orders', 'create-sober-missing-calculated'), missingCalculatedField)
  );

  const anonymous = env.unauthenticatedContext().firestore();
  await expectPermissionDenied('REJECT_UNAUTHENTICATED_CREATE', () =>
    setDoc(doc(anonymous, 'orders', 'create-unauthenticated'), makeOrder('taxi', 'ANON'))
  );

  console.log('ALL 11 ORDER-CREATE SERVICE-TYPE CHECKS PASSED');
} finally {
  await env.cleanup();
}
