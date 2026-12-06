import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc, serverTimestamp, Timestamp } from 'firebase/firestore';
import { readFile } from 'node:fs/promises';

const env = await initializeTestEnvironment({
  projectId: 'demo-taxi-rules-timestamp-bisect',
  firestore: {
    host: '127.0.0.1',
    port: 8089,
    rules: await readFile('../../firestore.minimal-price-guard-probe.rules', 'utf8')
  }
});

async function expectNormalDenial(name, data, db, index) {
  let error;
  try { await setDoc(doc(db, 'orders', `timestamp-${index}`), data); }
  catch (caught) { error = caught; }
  if (!error) throw new Error(`${name}: expected permission-denied, write succeeded`);
  const message = String(error.message || error);
  if (/evaluation\s+error|maximum.{0,40}1000|1000.{0,40}expressions/i.test(message)) {
    throw new Error(`${name}: evaluator error: ${message}`);
  }
  if (error.code !== 'permission-denied') {
    throw new Error(`${name}: expected permission-denied, got ${error.code}: ${message}`);
  }
  console.log(`${name}_PASSED`);
}

try {
  const db = env.authenticatedContext('timestamp-bisect-client').firestore();
  const cases = [
    ['CREATED_AT_SERVER_TIMESTAMP', { priceAmount: 0, createdAt: serverTimestamp() }],
    ['UPDATED_AT_SERVER_TIMESTAMP', { priceAmount: 0, updatedAt: serverTimestamp() }],
    ['PRICE_UPDATED_AT_SERVER_TIMESTAMP', { priceAmount: 0, priceUpdatedAt: serverTimestamp() }],
    ['CREATED_UPDATED_SERVER_TIMESTAMP', { priceAmount: 0, createdAt: serverTimestamp(), updatedAt: serverTimestamp() }],
    ['CREATED_AT_LITERAL_TIMESTAMP', { priceAmount: 0, createdAt: Timestamp.now() }],
    ['UPDATED_AT_LITERAL_TIMESTAMP', { priceAmount: 0, updatedAt: Timestamp.now() }],
    ['ALL_LITERAL_TIMESTAMPS', { priceAmount: 0, createdAt: Timestamp.now(), updatedAt: Timestamp.now(), priceUpdatedAt: Timestamp.now() }]
  ];
  for (let i = 0; i < cases.length; i++) {
    const [name, data] = cases[i];
    await expectNormalDenial(name, data, db, i);
  }
  console.log('TIMESTAMP_FIELD_BISECTION_PASSED');
} finally {
  await env.cleanup();
}
