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

const results = [];
async function recordDeny(write, label) {
  let error;
  try { await write(); } catch (caught) { error = caught; }
  if (!error) {
    results.push({ label, outcome: 'UNEXPECTED_ALLOW' });
    console.log('FAIL ' + label + ': write unexpectedly succeeded');
    return;
  }
  const message = String(error.message || error);
  if (/evaluation\s+error|maximum.{0,40}1000|1000.{0,40}expressions/i.test(message)) {
    results.push({ label, outcome: 'EVALUATOR_ERROR', message });
    console.log('EVALUATOR_ERROR ' + label + ': ' + message);
    return;
  }
  if (error.code !== 'permission-denied') {
    results.push({ label, outcome: 'UNEXPECTED_ERROR', message });
    console.log('FAIL ' + label + ': expected permission-denied, got ' + error.code + ': ' + message);
    return;
  }
  results.push({ label, outcome: 'SDK_PERMISSION_DENIED' });
  console.log('SDK_PERMISSION_DENIED ' + label + ': inspect emulator debug log for evaluator diagnostics');
}

try {
  await env.clearFirestore();
  const db = env.authenticatedContext('timestamp-price-client').firestore();
  const unauth = env.unauthenticatedContext().firestore();

  await setDoc(doc(db, 'priceOrders', 'positive-server'), {
    priceAmount: 1, createdAt: serverTimestamp()
  });
  console.log('PASS positive price with server timestamp');

  await recordDeny(
    () => setDoc(doc(db, 'priceOrders', 'zero-no-time'), { priceAmount: 0 }),
    'zero price without timestamp'
  );
  await recordDeny(
    () => setDoc(doc(db, 'priceOrders', 'zero-literal-time'), {
      priceAmount: 0, createdAt: Timestamp.now()
    }),
    'zero price with literal timestamp'
  );
  await recordDeny(
    () => setDoc(doc(db, 'priceOrders', 'zero-server-created'), {
      priceAmount: 0, createdAt: serverTimestamp()
    }),
    'zero price with serverTimestamp in createdAt'
  );
  await recordDeny(
    () => setDoc(doc(db, 'priceOrders', 'zero-server-updated'), {
      priceAmount: 0, updatedAt: serverTimestamp()
    }),
    'zero price with serverTimestamp in updatedAt'
  );
  await recordDeny(
    () => setDoc(doc(db, 'flagOrders', 'false-server'), {
      allowed: false, createdAt: serverTimestamp()
    }),
    'false boolean predicate with serverTimestamp'
  );
  await recordDeny(
    () => setDoc(doc(db, 'alwaysDeniedOrders', 'server'), {
      createdAt: serverTimestamp()
    }),
    'unconditional deny with serverTimestamp'
  );
  await recordDeny(
    () => setDoc(doc(unauth, 'authOrders', 'server'), {
      priceAmount: 1, createdAt: serverTimestamp()
    }),
    'authentication predicate deny with serverTimestamp'
  );

  const failures = results.filter(x => ['UNEXPECTED_ALLOW', 'UNEXPECTED_ERROR'].includes(x.outcome));
  console.log('TIMESTAMP_PRICE_GUARD_RESULTS ' + JSON.stringify(results));
  if (failures.length) throw new Error(failures.length + ' denied-write probe(s) had an unexpected result');
  console.log('TIMESTAMP_PRICE_GUARD_PROBE_COMPLETED');
} finally {
  await env.cleanup();
}
