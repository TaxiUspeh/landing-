import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { initializeTestEnvironment, assertSucceeds } from '@firebase/rules-unit-testing';
import {
  doc, setDoc, writeBatch, serverTimestamp, Timestamp
} from 'firebase/firestore';

const rulesFile = 'firestore.orders-update-detail-admin-finance-metered-only-v1.22-probe.rules';

const env = await initializeTestEnvironment({
  projectId: 'demo-taxi-rules-check',
  firestore: {
    host: '127.0.0.1',
    port: 8089,
    rules: await readFile(rulesFile, 'utf8')
  }
});

try {
  await env.clearFirestore();

  await env.withSecurityRulesDisabled(async ctx => {
    const d = ctx.firestore();
    const batch = writeBatch(d);

    batch.set(doc(d, 'driverAccounts', 'driver-a'), {
      driverId: 'd-a',
      active: true
    });

    batch.set(doc(d, 'drivers', 'd-a'), {
      authUid: 'driver-a',
      driverNumber: 1,
      name: 'Driver',
      phone: '+77000000000',
      car: 'Test car',
      color: 'White',
      status: 'active',
      balance: -100,
      commissionRate: 20,
      debtMode: 'limited',
      debtLimit: 1000
    });

    batch.set(doc(d, 'driverStates', 'driver-a'), {
      driverId: 'd-a',
      status: 'available',
      activeOrderId: '',
      lastSeen: Timestamp.now(),
      updatedAt: Timestamp.now()
    });

    batch.set(doc(d, 'orders', 'order-a'), {
      orderNumber: 'TU-DRIVER-TEST',
      serviceType: 'taxi',
      source: 'online',
      clientUid: 'client-a',
      fromAddress: 'A',
      toAddress: 'B',
      stops: [],
      wishes: '',
      scheduledFor: '',
      direction: '',
      priceText: '5000 ₸',
      priceAmount: 5000,
      status: 'searching',
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now()
    });

    await batch.commit();
  });

  const d = env.authenticatedContext('driver-a').firestore();
  const batch = writeBatch(d);

  batch.update(doc(d, 'orders', 'order-a'), {
    status: 'accepted',
    assignedDriverUid: 'driver-a',
    assignedDriverId: 'd-a',
    driverName: 'Driver',
    driverPhone: '+77000000000',
    driverCar: 'Test car',
    driverColor: 'White',
    acceptedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    commissionTerms: {
      rate: 20,
      baseAmount: 5000,
      amount: 1000
    }
  });

  batch.update(doc(d, 'driverStates', 'driver-a'), {
    status: 'busy',
    activeOrderId: 'order-a',
    lastSeen: serverTimestamp(),
    updatedAt: serverTimestamp()
  });

  console.log('TEST: direct driver acceptance UPDATE');
  await assertSucceeds(batch.commit());
  console.log('PASS: driver acceptance UPDATE succeeded');
} catch (error) {
  console.error('FAIL:', error.code || '', error.message || error);
  process.exitCode = 1;
} finally {
  await env.cleanup();
}
