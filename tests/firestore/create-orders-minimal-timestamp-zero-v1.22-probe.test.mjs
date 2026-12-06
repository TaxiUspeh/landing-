import { readFile } from 'node:fs/promises';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc, serverTimestamp } from 'firebase/firestore';

const env = await initializeTestEnvironment({
  projectId: 'demo-taxi-rules-check',
  firestore: {
    host: '127.0.0.1',
    port: 8089,
    rules: await readFile(
      './firestore.orders-create-isolated-minimal.rules',
      'utf8'
    )
  }
});

try {
  await env.clearFirestore();

  const db = env.authenticatedContext('minimal-timestamp-client').firestore();

  const cases = [
    ['ZERO_WITH_TIMESTAMP', 0, serverTimestamp()],
    ['POSITIVE_WITH_TIMESTAMP', 1, serverTimestamp()],
    ['ZERO_WITHOUT_TIMESTAMP', 0, null]
  ];

  for (const [name, price, timestamp] of cases) {
    const data = { priceAmount: price };

    if (timestamp !== null) data.createdAt = timestamp;

    try {
      await setDoc(doc(db, 'orders', name), data);
      console.log(`${name}: WRITE_SUCCEEDED`);
    } catch (error) {
      console.log(`${name}: WRITE_FAILED`);
      console.log(`  code: ${error.code}`);
      console.log(`  message: ${error.message}`);
    }
  }
} finally {
  await env.cleanup();
}
