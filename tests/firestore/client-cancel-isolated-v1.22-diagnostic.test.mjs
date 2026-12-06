import { readFile } from 'node:fs/promises';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc, updateDoc, serverTimestamp } from 'firebase/firestore';

const env = await initializeTestEnvironment({
  projectId: 'demo-taxi-rules-check',
  firestore: {
    host: '127.0.0.1',
    port: 8089,
    rules: await readFile(
      './firestore.orders-update-only-client-cancellation-request-v1.22-probe.rules',
      'utf8'
    )
  }
});

try {
  await env.clearFirestore();

  await env.withSecurityRulesDisabled(async ctx => {
    await setDoc(doc(ctx.firestore(), 'orders', 'isolated-client-cancel'), {
      clientUid: 'client-a',
      serviceType: 'taxi',
      status: 'accepted',
      assignedDriverUid: 'driver-a'
    });
  });

  console.log('SEEDED: назначенный заказ создан');

  await updateDoc(
    doc(
      env.authenticatedContext('client-a').firestore(),
      'orders',
      'isolated-client-cancel'
    ),
    {
      cancellationRequestStatus: 'pending',
      cancellationReason: 'plans_changed',
      cancellationRequestedBy: 'client',
      cancellationRequestedAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    }
  );

  console.log('PASS: CLIENT_CANCELLATION_REQUEST_ISOLATED');
} catch (error) {
  console.log('FAIL: CLIENT_CANCELLATION_REQUEST_ISOLATED');
  console.log('ERROR CODE:', error.code);
  console.log('ERROR MESSAGE:', error.message);
  throw error;
} finally {
  await env.cleanup();
}
