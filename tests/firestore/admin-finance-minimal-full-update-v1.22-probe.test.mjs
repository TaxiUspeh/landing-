import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { initializeTestEnvironment, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, setDoc, updateDoc, serverTimestamp } from 'firebase/firestore';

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

    await setDoc(doc(db, 'admins', 'admin'), { active: true });

    await setDoc(doc(db, 'orders', 'order-a'), {
      orderNumber: 'TU-ADMIN-PROBE',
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

  console.log('TEST: minimal admin finance UPDATE');
  await assertSucceeds(
    updateDoc(
      doc(env.authenticatedContext('admin').firestore(), 'orders', 'order-a'),
      { wishes: 'ADMIN_UPDATE_PROBE' }
    )
  );

  console.log('PASS: minimal admin finance UPDATE succeeded');
} catch (error) {
  console.error('FAIL:', error.code || '', error.message || error);
  process.exitCode = 1;
} finally {
  await env.cleanup();
}
