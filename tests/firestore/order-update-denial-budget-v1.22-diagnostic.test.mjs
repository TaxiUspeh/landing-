import { readFile } from 'node:fs/promises';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc, updateDoc, serverTimestamp } from 'firebase/firestore';
import { offerFields, priceSettings } from '../../customer-pricing.js';

const env = await initializeTestEnvironment({
  projectId: 'demo-taxi-rules-check',
  firestore: {
    host: '127.0.0.1',
    port: 8088,
    rules: await readFile('../../firestore.rules', 'utf8')
  }
});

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

try {
  await env.clearFirestore();
  const client = env.authenticatedContext('update-test-client').firestore();
  const order = {
    orderNumber: 'TU-UPDATE-BUDGET',
    serviceType: 'taxi',
    source: 'online',
    clientUid: 'update-test-client',
    fromAddress: 'Секисовка А',
    toAddress: 'Точка на карте: 50.12345, 82.54321',
    stops: ['Трасса у поворота'],
    wishes: '',
    scheduledFor: '',
    direction: '',
    status: 'searching',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...offerFields(null, 1701, 'taxi', priceSettings()),
    priceUpdatedAt: serverTimestamp(),
    routeCoordinates: [null, { lat: 50.13, lon: 82.6 }, { lat: 50.12345, lon: 82.54321 }],
    routeDistanceMeters: null
  };
  const orderRef = doc(client, 'orders', 'update-budget-order');
  await setDoc(orderRef, order);

  await expectPermissionDenied('REJECT_INVALID_ROUTE_COORDINATES', () =>
    updateDoc(orderRef, { routeCoordinates: [null, null, null] })
  );
  await expectPermissionDenied('REJECT_DIRECT_CLIENT_PRICE_CHANGE', () =>
    updateDoc(orderRef, { priceAmount: 1, priceText: '1 ₸' })
  );
  await expectPermissionDenied('REJECT_DIRECT_CLIENT_ACCEPTANCE', () =>
    updateDoc(orderRef, { status: 'accepted', assignedDriverUid: 'forged-driver' })
  );

  console.log('ALL 3 ORDER-UPDATE DENIAL BUDGET CHECKS PASSED');
} finally {
  await env.cleanup();
}
