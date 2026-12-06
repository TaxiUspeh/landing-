import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc, serverTimestamp, Timestamp } from 'firebase/firestore';
import { readFile } from 'node:fs/promises';

const env = await initializeTestEnvironment({
  projectId: 'demo-taxi-rules-timestamp-price-guard',
  firestore: {
    host: '127.0.0.1',
    port: 8089,
    rules: await readFile('../../firestore.scalar-int-guard-probe.rules', 'utf8')
  }
});
try {
  await env.clearFirestore();
  const db = env.authenticatedContext('timestamp-price-client').firestore();
  await setDoc(doc(db, 'orders', 'literal-positive'), { priceAmount: 1, createdAt: Timestamp.now() });
  console.log('PASS positive price with literal timestamp');
  await setDoc(doc(db, 'orders', 'server-positive'), { priceAmount: 1, createdAt: serverTimestamp() });
  console.log('PASS positive price with server timestamp');
  let literalZeroError;
  try {
    await setDoc(doc(db, 'orders', 'literal-zero'), { priceAmount: 0, createdAt: Timestamp.now() });
  } catch (caught) { literalZeroError = caught; }
  if (!literalZeroError || literalZeroError.code !== 'permission-denied'
    || /evaluation\\s+error|maximum.{0,40}1000|1000.{0,40}expressions/i.test(String(literalZeroError?.message || literalZeroError))) {
    throw new Error('Zero price with literal timestamp did not receive normal permission-denied: ' + String(literalZeroError?.message || literalZeroError || 'write succeeded'));
  }
  console.log('PASS zero price with literal timestamp denied normally');
  let error;
  try {
    await setDoc(doc(db, 'orders', 'server-zero'), { priceAmount: 0, createdAt: serverTimestamp() });
  } catch (caught) { error = caught; }
  if (!error) throw new Error('Zero price with server timestamp unexpectedly succeeded');
  const message = String(error.message || error);
  if (/evaluation\s+error|maximum.{0,40}1000|1000.{0,40}expressions/i.test(message)) {
    throw new Error('Zero price with server timestamp caused evaluator error: ' + message);
  }
  if (error.code !== 'permission-denied') throw new Error('Expected permission-denied, got ' + error.code + ': ' + message);
  console.log('PASS zero price with server timestamp denied normally');
  console.log('TIMESTAMP_PRICE_GUARD_PROBE_PASSED');
} finally {
  await env.cleanup();
}
