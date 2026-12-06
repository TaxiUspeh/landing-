import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, setDoc, getDoc, runTransaction, serverTimestamp } from 'firebase/firestore';

const env = await initializeTestEnvironment({
  projectId: 'demo-taxi-rules-check',
  firestore: {
    host: '127.0.0.1',
    port: 8089,
    rules: await readFile('firestore.orders-update-only-admin-cancellation-v1.22-probe.rules', 'utf8')
  }
});

const admin = env.authenticatedContext('admin').firestore();
const stranger = env.authenticatedContext('stranger').firestore();
const ref = (db, collection, id) => doc(db, collection, id);

async function seed(status = 'accepted', withDriver = true, requestStatus = '') {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();
    await setDoc(ref(db, 'admins', 'admin'), { active: true });
    await setDoc(ref(db, 'orders', 'order'), {
      status,
      assignedDriverUid: withDriver ? 'driver' : '',
      ...(requestStatus ? { cancellationRequestStatus: requestStatus } : {}),
      clientUid: 'client',
      serviceType: 'taxi',
      source: 'online',
      createdAt: new Date(),
      updatedAt: new Date()
    });
    if (withDriver) {
      await setDoc(ref(db, 'driverStates', 'driver'), {
        driverId: 'D1',
        status: 'busy',
        activeOrderId: 'order',
        lastSeen: new Date(),
        updatedAt: new Date()
      });
    }
  });
}

async function dispatcherCancel(db = admin, releaseState = true, extra = false) {
  return runTransaction(db, async tx => {
    const orderRef = ref(db, 'orders', 'order');
    const order = await tx.get(orderRef);
    const uid = order.data().assignedDriverUid;
    const stateRef = uid ? ref(db, 'driverStates', uid) : null;
    const state = stateRef ? await tx.get(stateRef) : null;

    tx.update(orderRef, {
      status: 'cancelled',
      cancelledBy: 'dispatcher',
      cancelledAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      ...(extra ? { wishes: 'unauthorized change' } : {})
    });

    if (releaseState && state?.exists()
        && state.data().status === 'busy'
        && state.data().activeOrderId === 'order') {
      tx.update(stateRef, {
        status: 'available',
        activeOrderId: '',
        updatedAt: serverTimestamp()
      });
    }
  });
}

async function resolveClientCancel(db = admin, decision = 'free', releaseState = true, extra = false) {
  return runTransaction(db, async tx => {
    const orderRef = ref(db, 'orders', 'order');
    const order = await tx.get(orderRef);
    const uid = order.data().assignedDriverUid;
    const stateRef = uid ? ref(db, 'driverStates', uid) : null;
    const state = stateRef ? await tx.get(stateRef) : null;
    const falseCall = decision === 'false_call_fee';

    tx.update(orderRef, {
      status: 'cancelled',
      cancelledBy: 'client',
      cancelledAt: serverTimestamp(),
      cancellationRequestStatus: falseCall ? 'approved_false_call' : 'approved_free',
      cancellationDecision: decision,
      cancellationFeeAmount: falseCall ? 500 : 0,
      cancellationReviewedAt: serverTimestamp(),
      cancellationReviewedBy: 'admin',
      updatedAt: serverTimestamp(),
      ...(extra ? { wishes: 'unauthorized change' } : {})
    });

    if (releaseState && state?.exists()
        && state.data().status === 'busy'
        && state.data().activeOrderId === 'order') {
      tx.update(stateRef, {
        status: 'available',
        activeOrderId: '',
        lastSeen: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
    }
  });
}

let passed = 0;
async function test(name, setup, operation) {
  await setup();
  await operation();
  passed++;
  console.log('PASS:', name);
}

try {
  await test(
    'dispatcher cancellation atomically releases the assigned busy driver',
    () => seed('accepted'),
    async () => {
      await assertSucceeds(dispatcherCancel());
      const order = (await getDoc(ref(admin, 'orders', 'order'))).data();
      const state = (await getDoc(ref(admin, 'driverStates', 'driver'))).data();
      assert.equal(order.status, 'cancelled');
      assert.equal(order.cancelledBy, 'dispatcher');
      assert.equal(state.status, 'available');
      assert.equal(state.activeOrderId, '');
    }
  );

  await test(
    'dispatcher cannot cancel while leaving this order assigned as busy',
    () => seed('accepted'),
    async () => assertFails(dispatcherCancel(admin, false))
  );

  await test(
    'dispatcher cancellation rejects unrelated order-field changes',
    () => seed('accepted'),
    async () => assertFails(dispatcherCancel(admin, true, true))
  );

  await test(
    'dispatcher can cancel an order without an assigned driver',
    () => seed('searching', false),
    async () => {
      await assertSucceeds(dispatcherCancel());
      assert.equal((await getDoc(ref(admin, 'orders', 'order'))).data().status, 'cancelled');
    }
  );

  await test(
    'dispatcher does not release a driver busy with another order',
    async () => {
      await seed('accepted');
      await env.withSecurityRulesDisabled(ctx =>
        setDoc(ref(ctx.firestore(), 'driverStates', 'driver'), {
          driverId: 'D1',
          status: 'busy',
          activeOrderId: 'another-order',
          lastSeen: new Date(),
          updatedAt: new Date()
        })
      );
    },
    async () => {
      await assertSucceeds(dispatcherCancel(admin, false));
      const state = (await getDoc(ref(admin, 'driverStates', 'driver'))).data();
      assert.equal(state.status, 'busy');
      assert.equal(state.activeOrderId, 'another-order');
    }
  );

  await test(
    'client cancellation approved free releases driver and records zero fee',
    () => seed('accepted', true, 'pending'),
    async () => {
      await assertSucceeds(resolveClientCancel());
      const order = (await getDoc(ref(admin, 'orders', 'order'))).data();
      const state = (await getDoc(ref(admin, 'driverStates', 'driver'))).data();
      assert.equal(order.cancellationRequestStatus, 'approved_free');
      assert.equal(order.cancellationFeeAmount, 0);
      assert.equal(state.status, 'available');
      assert.equal(state.activeOrderId, '');
    }
  );

  await test(
    'false-call decision records exactly 500 tenge and releases driver',
    () => seed('in_trip', true, 'pending'),
    async () => {
      await assertSucceeds(resolveClientCancel(admin, 'false_call_fee'));
      const order = (await getDoc(ref(admin, 'orders', 'order'))).data();
      assert.equal(order.cancellationRequestStatus, 'approved_false_call');
      assert.equal(order.cancellationFeeAmount, 500);
    }
  );

  await test(
    'client cancellation decision cannot leave the assigned driver busy',
    () => seed('accepted', true, 'pending'),
    async () => assertFails(resolveClientCancel(admin, 'free', false))
  );

  await test(
    'client cancellation rejects unrelated order-field changes',
    () => seed('accepted', true, 'pending'),
    async () => assertFails(resolveClientCancel(admin, 'free', true, true))
  );

  await test(
    'client cancellation cannot be resolved without a pending request',
    () => seed('accepted', true, 'none'),
    async () => assertFails(resolveClientCancel())
  );

  await test(
    'client cancellation cannot resolve a non-active order',
    () => seed('searching', true, 'pending'),
    async () => assertFails(resolveClientCancel())
  );

  await test(
    'non-admin cannot perform dispatcher cancellation',
    () => seed('accepted'),
    async () => assertFails(dispatcherCancel(stranger))
  );

  console.log(`\n${passed} cancellation rules tests passed.`);
} finally {
  await env.cleanup();
}
