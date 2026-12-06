import { readFile } from 'node:fs/promises';
import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails
} from '@firebase/rules-unit-testing';
import {
  doc,
  setDoc,
  serverTimestamp,
  Timestamp
} from 'firebase/firestore';
import { offerFields, priceSettings } from '../../customer-pricing.js';

const projectId = 'demo-taxi-rules-check';
const env = await initializeTestEnvironment({
  projectId,
  firestore: {
    host: '127.0.0.1',
    port: 8089,
    rules: await readFile(
      './firestore.orders-create-no-admin-no-order-update-probe.rules',
      'utf8'
    )
  }
});

// Каждый прогон начинается с чистой базы локального эмулятора.
await env.clearFirestore();

const config = priceSettings();

function base(serviceType, suffix) {
  return {
    orderNumber: `TU-EXP-${serviceType}-${suffix}`,
    serviceType,
    source: 'online',
    clientUid: 'experiment-client',
    fromAddress: 'Секисовка А',
    toAddress: 'Глубокое Б',
    stops: [],
    wishes: '',
    scheduledFor: '',
    direction: '',
    status: serviceType === 'auction' ? 'bidding' : 'searching',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  };
}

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
      serviceDetails: {
        store: 'Магазин',
        items: 'Продукты'
      },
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
      serviceDetails: {
        carModel: 'Toyota Camry',
        transmission: 'automatic'
      },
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
      serviceDetails: {
        description: 'Перевозка груза'
      },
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
      stops: [],
      scheduledFor: '',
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

const results = [];

async function check(name, operation, expected = 'success') {
  try {
    if (expected === 'success') {
      await assertSucceeds(operation());
    } else {
      let error = null;
      try {
        await operation();
      } catch (caught) {
        error = caught;
      }

      if (!error) {
        throw new Error('Expected permission-denied, but operation succeeded');
      }

      const message = String(error.message || error);

      if (/evaluation\s+error|maximum.{0,40}1000|1000.{0,40}expressions/i.test(message)) {
        throw new Error(
          'Rules evaluation failure, not a normal denial: ' + message
        );
      }

      if (error.code !== 'permission-denied') {
        throw new Error(
          'Expected permission-denied, received ' + error.code + ': ' + message
        );
      }
    }
    results.push({ name, ok: true, expected });
    console.log(`PASS ${name}`);
  } catch (error) {
    results.push({ name, ok: false, expected, error });
    console.error(`FAIL ${name}`);
    console.error(error.code || '', error.message || error);
  }
}

try {
  // Настройки, которые обязательны для специализированных create-ветвей.
  await env.withSecurityRulesDisabled(async context => {
    const db = context.firestore();
    for (const setting of [
      'cargoBooking',
      'assistanceBooking',
      'soberDriverBooking'
    ]) {
      await setDoc(doc(db, 'settings', setting), { schemaVersion: 1 });
    }
  });

  const db = env.authenticatedContext('experiment-client').firestore();

  // Положительные проверки всех шести клиентских типов.
  for (const type of [
    'taxi',
    'delivery',
    'auction',
    'soberDriver',
    'cargo',
    'assistance'
  ]) {
    const order = makeOrder(type);
    await check(`CREATE_${type}`, () =>
      setDoc(doc(db, 'orders', `experiment-${type}`), order)
    );
  }

  // Нулевая цена должна отклоняться обычным permission-denied.
  const zeroPriceOrder = makeOrder('taxi', 'ZERO-PRICE');
  for (const key of ['createdAt', 'updatedAt', 'priceUpdatedAt']) {
    if (zeroPriceOrder[key] !== undefined) zeroPriceOrder[key] = Timestamp.now();
  }
  zeroPriceOrder.priceAmount = 0;

  await check('REJECT_ZERO_PRICE', () =>
    setDoc(doc(db, 'orders', 'experiment-zero-price'), zeroPriceOrder),
    'failure'
  );

  // Отрицательная проверка: лишнее поле не должно пройти строгую схему.
  const invalidOrder = makeOrder('taxi', 'EXTRA-FIELD');
  for (const key of ['createdAt', 'updatedAt', 'priceUpdatedAt']) {
    if (invalidOrder[key] !== undefined) invalidOrder[key] = Timestamp.now();
  }
  invalidOrder.admin = true;

  await check('REJECT_EXTRA_FIELD', () =>
    setDoc(doc(db, 'orders', 'experiment-extra-field'), invalidOrder),
  'failure');

  // Отрицательная проверка: анонимный запрос без авторизации.
  const anonymousDb = env.unauthenticatedContext().firestore();
  const unauthOrder = makeOrder('taxi', 'UNAUTH');
  for (const key of ['createdAt', 'updatedAt', 'priceUpdatedAt']) {
    if (unauthOrder[key] !== undefined) unauthOrder[key] = Timestamp.now();
  }
  await check('REJECT_UNAUTHENTICATED_CREATE', () =>
    setDoc(
      doc(anonymousDb, 'orders', 'experiment-unauthenticated'),
      unauthOrder
    ),
    'failure'
  );

} finally {
  await env.cleanup();
}

const failed = results.filter(result => !result.ok);
console.log('\n=== EXPERIMENT CREATE TEST SUMMARY ===');
console.log(`Passed: ${results.length - failed.length}/${results.length}`);
console.log(`Failed: ${failed.length}`);

if (failed.length) process.exitCode = 1;
