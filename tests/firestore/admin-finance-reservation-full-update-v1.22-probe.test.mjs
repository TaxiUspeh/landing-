import { readFile } from 'node:fs/promises';
import {
  initializeTestEnvironment,
  assertSucceeds
} from '@firebase/rules-unit-testing';
import {
  doc,
  setDoc,
  writeBatch,
  serverTimestamp
} from 'firebase/firestore';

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
  await env.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();

    await setDoc(doc(db, 'admins', 'admin'), {
      active: true
    });

    await setDoc(doc(db, 'drivers', 'd-a'), {
      driverNumber: 1,
      name: 'Driver',
      phone: '',
      car: '',
      color: '',
      authUid: 'driver-a',
      status: 'active',
      balance: -100,
      commissionRate: 20,
      debtMode: 'unlimited',
      debtLimit: 0,
      passengerEnabled: true,
      passengerStatus: 'active',
      passengerSeats: 4
    });

    await setDoc(doc(db, 'driverAccounts', 'driver-a'), {
      driverId: 'd-a',
      active: true
    });

    await setDoc(doc(db, 'driverStates', 'driver-a'), {
      driverId: 'd-a',
      status: 'available',
      activeOrderId: '',
      lastSeen: serverTimestamp(),
      updatedAt: serverTimestamp()
    });

    await setDoc(doc(db, 'orders', 'order-a'), {
      orderNumber: 'TU-ADMIN-RESERVATION-PROBE',
      serviceType: 'taxi',
      source: 'online',
      clientUid: 'client',
      fromAddress: 'A',
      toAddress: 'B',
      stops: [],
      wishes: '',
      scheduledFor: '',
      direction: '',
      priceText: '5000 ₸',
      priceAmount: 5000,
      status: 'searching',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
  });

  console.log('TEST: admin atomic driver reservation');

  const db = env.authenticatedContext('admin').firestore();
  const batch = writeBatch(db);

  batch.update(doc(db, 'orders', 'order-a'), {
    status: 'accepted',
    assignedDriverUid: 'driver-a',
    assignedDriverId: 'd-a',
    driverName: 'Driver',
    driverPhone: '',
    driverCar: '',
    driverColor: '',
    acceptedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    commissionTerms: {
      rate: 20,
      baseAmount: 5000,
      amount: 1000
    }
  });

  batch.update(doc(db, 'driverStates', 'driver-a'), {
    status: 'busy',
    activeOrderId: 'order-a',
    updatedAt: serverTimestamp()
  });

  await assertSucceeds(batch.commit());

  console.log('PASS: admin reservation and driver state update succeeded');
} catch (error) {
  console.error('FAIL:', error.code || '', error.message || error);
  process.exitCode = 1;
} finally {
  await env.cleanup();
}
