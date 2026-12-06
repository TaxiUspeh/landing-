import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc } from 'firebase/firestore';
import { readFile } from 'node:fs/promises';

const env = await initializeTestEnvironment({
  projectId: 'demo-taxi-rules-scalar-int-guard',
  firestore: {
    host: '127.0.0.1',
    port: 8089,
    rules: await readFile('../../firestore.scalar-int-guard-probe.rules', 'utf8')
  }
});
try {
  await env.clearFirestore();
  const db = env.authenticatedContext('scalar-int-client').firestore();
  await setDoc(doc(db, 'orders', 'positive'), { priceAmount: 1 });
  console.log('PASS positive integer price accepted');
  let zeroError;
  try { await setDoc(doc(db, 'orders', 'zero'), { priceAmount: 0 }); }
  catch (error) { zeroError = error; }
  if (!zeroError) throw new Error('Zero price unexpectedly accepted');
  const message = String(zeroError.message || zeroError);
  if (/evaluation\\s+error|maximum.{0,40}1000|1000.{0,40}expressions/i.test(message)) {
    throw new Error('Zero price caused rules evaluation error: ' + message);
  }
  if (zeroError.code !== 'permission-denied') {
    throw new Error('Expected permission-denied, got ' + zeroError.code + ': ' + message);
  }
  console.log('PASS zero integer price denied normally');
  console.log('SCALAR_INT_GUARD_PROBE_PASSED');
} finally {
  await env.cleanup();
}
