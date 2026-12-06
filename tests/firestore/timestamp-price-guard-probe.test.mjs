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

async function expectNormalDeny(write, label) {
  let error;
  try { await write(); } catch (caught) { error = caught; }
  if (!error) throw new Error(label + ': write unexpectedly succeeded');
  const message = String(error.message || error);
  if (/evaluation\s+error|maximum.{0,40}1000|1000.{0,40}expressions/i.test(message)) {
    throw new Error(label + ': evaluator error instead of normal deny: ' + message);
  }
  if (error.code !== 'permission-denied') {
    throw new Error(label + ': expected permission-denied, got ' + error.code + ': ' + message);
  }
  console.log('PASS ' + label);
}

try {
  await env.clearFirestore();
  const db = env.authenticatedContext('timestamp-price-client').firestore();
  const unauth = env.unauthenticatedContext().firestore();

  await setDoc(doc(db, 'priceOrders', 'positive-server'), {
    priceAmount: 1, createdAt: serverTimestamp()
  });
  console.log('PASS positive price with server timestamp');

  await expectNormalDeny(
    () => setDoc(doc(db, 'priceOrders', 'zero-no-time'), { priceAmount: 0 }),
    'zero price without timestamp'
  );
  await expectNormalDeny(
    () => setDoc(doc(db, 'priceOrders', 'zero-literal-time'), {
      priceAmount: 0, createdAt: Timestamp.now()
    }),
    'zero price with literal timestamp'
  );
  await expectNormalDeny(
    () => setDoc(doc(db, 'priceOrders', 'zero-server-created'), {
      priceAmount: 0, createdAt: serverTimestamp()
    }),
    'zero price with serverTimestamp in createdAt'
  );
  await expectNormalDeny(
    () => setDoc(doc(db, 'priceOrders', 'zero-server-updated'), {
      priceAmount: 0, updatedAt: serverTimestamp()
    }),
    'zero price with serverTimestamp in updatedAt'
  );
  await expectNormalDeny(
    () => setDoc(doc(db, 'flagOrders', 'false-server'), {
      allowed: false, createdAt: serverTimestamp()
    }),
    'false boolean predicate with serverTimestamp'
  );
  await expectNormalDeny(
    () => setDoc(doc(db, 'alwaysDeniedOrders', 'server'), {
      createdAt: serverTimestamp()
    }),
    'unconditional deny with serverTimestamp'
  );
  await expectNormalDeny(
    () => setDoc(doc(unauth, 'authOrders', 'server'), {
      priceAmount: 1, createdAt: serverTimestamp()
    }),
    'authentication predicate deny with serverTimestamp'
  );

  console.log('TIMESTAMP_PRICE_GUARD_PROBE_PASSED');
} finally {
  await env.cleanup();
}
