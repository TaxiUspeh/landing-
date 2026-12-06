import { readFile } from 'node:fs/promises';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import * as sdk from 'firebase/firestore';

const { doc, setDoc, updateDoc, serverTimestamp } = sdk;
const runId = `${Date.now()}-${process.pid}`;
const orderId = `direct-price-probe-${runId}`;

const env = await initializeTestEnvironment({
  projectId: 'demo-taxi-rules-check',
  firestore: {
    host: '127.0.0.1',
    port: 8089,
    rules: await readFile(
      'firestore.orders-update-minimal-client-predicate-v1.22-probe.rules',
      'utf8'
    )
  }
});

try {
  const client = env.authenticatedContext('client').firestore();

  await env.withSecurityRulesDisabled(async ctx => {
    await setDoc(doc(ctx.firestore(), 'orders', orderId), {
      orderNumber: 'TU-DIRECT-PRICE-PROBE',
      serviceType: 'taxi',
      source: 'online',
      clientUid: 'client',
      fromAddress: 'Секисовка А',
      toAddress: 'Глубокое Б',
      stops: [],
      wishes: '',
      scheduledFor: '',
      direction: '',
      status: 'searching',
      calculatedPrice: 4232,
      customerOfferPrice: null,
      finalDisplayedPrice: 4232,
      priceAmount: 4232,
      priceText: '4232 ₸',
      pricingType: 'calculated',
      calculationType: 'distance',
      customerIncreasedPrice: false,
      priceRevision: 0,
      routeDistanceMeters: 18400,
      priceUpdatedAt: serverTimestamp(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
  });

  console.log('TEST: positive minimal client cancellation UPDATE');

  try {
    await updateDoc(doc(client, 'orders', orderId), {
      status: 'cancelled'
    });
    console.log('PASS: minimal client UPDATE was allowed');
  } catch (error) {
    console.log('FAIL: minimal client UPDATE was rejected');
    console.log('ERROR CODE:', error.code || '');
    console.log('ERROR MESSAGE:', error.message || error);
    process.exitCode = 1;
  }

} finally {
  await env.cleanup();
}
