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
      'firestore.orders-update-only-client-cancellation-request-v1.22-probe.rules',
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

  console.log('TEST: direct price modification without clientRaisesOwnPrice branch');

  let rejected = false;

  try {
    await updateDoc(doc(client, 'orders', orderId), {
      priceAmount: 5500,
      priceText: '5500 ₸'
    });
  } catch (error) {
    rejected = true;
    console.log('REJECTION CODE:', error.code || '');
    console.log('REJECTION MESSAGE:', error.message || error);

    if ((error.message || '').includes('maximum of 1000 expressions')) {
      console.log('RESULT: MAXIMUM 1000 STILL REPRODUCED');
      process.exitCode = 2;
    } else if (error.code === 'permission-denied') {
      console.log('PASS: direct modification rejected without expression limit');
    } else {
      console.log('RESULT: unexpected error; requires inspection');
      process.exitCode = 3;
    }
  }

  if (!rejected) {
    console.log('FAIL: direct modification unexpectedly succeeded');
    process.exitCode = 1;
  }
} finally {
  await env.cleanup();
}
