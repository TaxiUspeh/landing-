import {
  initializeTestEnvironment,
  assertSucceeds
} from '@firebase/rules-unit-testing';
import { doc, setDoc } from 'firebase/firestore';
import { readFile } from 'node:fs/promises';

const env = await initializeTestEnvironment({
  projectId: 'demo-taxi-rules-minimal-price-only',
  firestore: {
    host: '127.0.0.1',
    port: 8089,
    rules: await readFile('../../firestore.minimal-price-guard-probe.rules', 'utf8')
  }
});

async function expectPermissionDeniedNormally(name, operation) {
  let error;
  try { await operation(); } catch (caught) { error = caught; }
  if (!error) throw new Error(`${name}: expected permission-denied, write succeeded`);
  const message = String(error.message || error);
  if (/evaluation\\s+error|maximum.{0,40}1000|1000.{0,40}expressions/i.test(message)) {
    throw new Error(`${name}: rules evaluation error: ${message}`);
  }
  if (error.code !== 'permission-denied') {
    throw new Error(`${name}: expected permission-denied, got ${error.code}: ${message}`);
  }
  console.log(`${name} PASSED`);
}

try {
  const db = env.authenticatedContext('price-only-client').firestore();
  await assertSucceeds(setDoc(doc(db, 'orders', 'positive-price'), { priceAmount: 1 }));
  await expectPermissionDeniedNormally('ZERO_PRICE_DENIED_NORMALLY', () =>
    setDoc(doc(db, 'orders', 'zero-price'), { priceAmount: 0 })
  );
  console.log('MINIMAL_PRICE_ONLY_POSITIVE_AND_ZERO_CHECKS_PASSED');
} finally {
  await env.cleanup();
}
