import {
  initializeTestEnvironment
} from '@firebase/rules-unit-testing';
import { doc, setDoc, serverTimestamp } from 'firebase/firestore';
import { readFile } from 'node:fs/promises';
import { offerFields, priceSettings } from '../../customer-pricing.js';

const env = await initializeTestEnvironment({
  projectId: 'demo-taxi-rules-price-field-bisect',
  firestore: {
    host: '127.0.0.1',
    port: 8089,
    rules: await readFile('../../firestore.minimal-price-guard-probe.rules', 'utf8')
  }
});

async function expectNormalDenial(name, operation) {
  let error;
  try { await operation(); } catch (caught) { error = caught; }
  if (!error) throw new Error(`${name}: expected permission-denied, write succeeded`);
  const message = String(error.message || error);
  if (/evaluation\\s+error|maximum.{0,40}1000|1000.{0,40}expressions/i.test(message)) {
    throw new Error(`${name}: evaluator error: ${message}`);
  }
  if (error.code !== 'permission-denied') {
    throw new Error(`${name}: expected permission-denied, got ${error.code}: ${message}`);
  }
  console.log(`${name}_PASSED`);
}

try {
  const db = env.authenticatedContext('price-field-bisect-client').firestore();
  const base = {
    orderNumber: 'TU-BISECT',
    serviceType: 'taxi',
    source: 'online',
    clientUid: 'price-field-bisect-client',
    fromAddress: 'Секисовка А',
    toAddress: 'Глубокое Б',
    stops: [],
    wishes: '',
    scheduledFor: '',
    direction: '',
    status: 'searching'
  };
  const config = priceSettings();
  const offer = offerFields(4232, null, 'taxi', config, 'distance');
  const cases = [
    ['BASIC_FIELDS_NO_TIMESTAMPS', { ...base, priceAmount: 0 }],
    ['BASIC_FIELDS_WITH_TIMESTAMPS', { ...base, priceAmount: 0, createdAt: serverTimestamp(), updatedAt: serverTimestamp() }],
    ['OFFER_FIELDS_NO_TIMESTAMPS', { ...base, ...offer, priceAmount: 0 }],
    ['OFFER_FIELDS_WITH_TIMESTAMPS', { ...base, ...offer, priceAmount: 0, createdAt: serverTimestamp(), updatedAt: serverTimestamp() }],
    ['FULL_TAXI_FIELDS', { ...base, ...offer, priceAmount: 0, createdAt: serverTimestamp(), updatedAt: serverTimestamp(), priceUpdatedAt: serverTimestamp(), routeDistanceMeters: 18400 }]
  ];
  for (let i = 0; i < cases.length; i++) {
    const [name, data] = cases[i];
    await expectNormalDenial(name, () => setDoc(doc(db, 'orders', `case-${i}`), data));
  }
  console.log('PRICE_FIELD_BISECTION_PASSED');
} finally {
  await env.cleanup();
}
