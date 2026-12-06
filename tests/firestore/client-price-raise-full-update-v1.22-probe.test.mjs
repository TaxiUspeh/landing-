import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails
} from '@firebase/rules-unit-testing';
import * as sdk from 'firebase/firestore';
import {
  offerFields,
  priceSettings,
  increaseOrderPrice
} from '../../customer-pricing.js';

const { doc, setDoc, getDoc, updateDoc, serverTimestamp } = sdk;

const env = await initializeTestEnvironment({
  projectId: 'demo-taxi-rules-check',
  firestore: {
    host: '127.0.0.1',
    port: 8089,
    rules: await readFile(
      'firestore.orders-update-detail-admin-finance-admin-cargo-v1.22-probe.rules',
      'utf8'
    )
  }
});

try {
  const config = priceSettings();
  const client = env.authenticatedContext('client').firestore();

  const runId = `${Date.now()}-${process.pid}`;

  await env.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();

    await setDoc(doc(db, 'settings', 'customerPricing'), config);

    await setDoc(doc(db, 'orders', `order-price-raise-${runId}`), {
      orderNumber: 'TU-PRICE-RAISE-PROBE',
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
      ...offerFields(4232, null, 'taxi', config, 'distance'),
      routeDistanceMeters: 18400,
      priceUpdatedAt: serverTimestamp(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
  });

  console.log('TEST: client atomic price raise with all UPDATE branches');


  const operation = {
    orderId: `order-price-raise-${runId}`,
    uid: 'client',
    amount: 5000,
    operationId: `increase-full-update-${runId}`
  };

  await assertSucceeds(
    increaseOrderPrice(client, sdk, operation)
  );

  const orderRef = doc(client, 'orders', operation.orderId);
  const changeRef = doc(
    client,
    'orders',
    operation.orderId,
    'priceChanges',
    operation.operationId
  );

  const orderAfterFirst = (await getDoc(orderRef)).data();
  const change = (await getDoc(changeRef)).data();

  assert.equal(orderAfterFirst.priceAmount, 5000);
  assert.equal(orderAfterFirst.calculatedPrice, 4232);
  assert.equal(orderAfterFirst.priceRevision, 1);
  assert.equal(orderAfterFirst.previousPrice, 4232);
  assert.equal(orderAfterFirst.lastPriceOperationId, operation.operationId);
  assert.equal(change.clientUid, 'client');
  assert.equal(change.oldPrice, 4232);
  assert.equal(change.newPrice, 5000);
  assert.equal(change.revision, 1);

  console.log('PASS: atomic price raise and audit record');

  await assertSucceeds(
    increaseOrderPrice(client, sdk, operation)
  );

  const orderAfterRetry = (await getDoc(orderRef)).data();
  assert.equal(orderAfterRetry.priceAmount, 5000);
  assert.equal(orderAfterRetry.priceRevision, 1);

  console.log('PASS: repeated operation does not raise price twice');

  await assertFails(
    updateDoc(orderRef, {
      priceAmount: 5500,
      priceText: '5500 ₸'
    })
  );

  console.log('PASS: direct client price modification rejected');

  await assertFails(
    updateDoc(changeRef, {
      newPrice: 100
    })
  );

  console.log('PASS: price audit modification rejected');
} catch (error) {
  console.error('FAIL:', error.code || '', error.message || error);
  process.exitCode = 1;
} finally {
  await env.cleanup();
}
