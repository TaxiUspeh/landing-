import { readFile } from 'node:fs/promises';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc, updateDoc, serverTimestamp } from 'firebase/firestore';
import { offerFields, priceSettings } from '../../customer-pricing.js';

const originalRules = await readFile('../../firestore.rules', 'utf8');

function replaceExactly(source, pattern, replacement, label) {
  const matches = [...source.matchAll(pattern)];
  if (matches.length !== 1) throw new Error(`${label}: expected one rules block, found ${matches.length}`);
  return source.replace(pattern, replacement);
}

const updateOffRules = replaceExactly(
  originalRules,
  /(match \/orders\/\{orderId\} \{[\s\S]*?      )allow update: if[\s\S]*?;\n      allow delete:/g,
  '$1allow update: if false;\n      allow delete:',
  'disable /orders update'
);
const createOffRules = replaceExactly(
  originalRules,
  /(match \/orders\/\{orderId\} \{[\s\S]*?      )allow create: if[\s\S]*?;\n      allow read:/g,
  '$1allow create: if false;\n      allow read:',
  'disable /orders create'
);

const baseOrder = () => ({
  orderNumber: 'TU-EXPRESSION-ISOLATION',
  serviceType: 'taxi',
  source: 'online',
  clientUid: 'isolation-client',
  fromAddress: 'Секисовка А',
  toAddress: 'Глубокое Б',
  stops: [],
  wishes: '',
  scheduledFor: '',
  direction: '',
  status: 'searching',
  createdAt: serverTimestamp(),
  updatedAt: serverTimestamp(),
  ...offerFields(4232, null, 'taxi', priceSettings(), 'distance'),
  priceUpdatedAt: serverTimestamp(),
  routeDistanceMeters: 18400
});

async function runProbe(name, rules, action) {
  const env = await initializeTestEnvironment({
    projectId: 'demo-taxi-rules-check',
    firestore: { host: '127.0.0.1', port: 8088, rules }
  });
  try {
    await env.clearFirestore();
    const outcome = await action(env);
    if (outcome === 'UNEXPECTED_SUCCESS') {
      throw new Error(`${name}: invalid request was unexpectedly accepted`);
    }
    if (outcome.startsWith('HARNESS_ERROR')) {
      throw new Error(`${name}: diagnostic harness failed: ${outcome}`);
    }
    if (outcome.startsWith('DENIED_NORMALLY:') && !outcome.endsWith('permission-denied')) {
      throw new Error(`${name}: expected permission-denied, received ${outcome}`);
    }
    if (outcome.startsWith('EVALUATION_ERROR:') && !/PERMISSION_DENIED/i.test(outcome)) {
      throw new Error(`${name}: expected permission-denied, received ${outcome}`);
    }
    if (!outcome.startsWith('DENIED_NORMALLY:') && !outcome.startsWith('EVALUATION_ERROR:')) {
      throw new Error(`${name}: unrecognized diagnostic outcome: ${outcome}`);
    }
    console.log(`ISOLATION_${name}: ${outcome}`);
  } catch (error) {
    console.log(`ISOLATION_${name}: HARNESS_ERROR ${String(error?.message || error)}`);
    throw error;
  } finally {
    await env.cleanup();
  }
}


const minimalCreateRules = replaceExactly(
  updateOffRules,
  /(match \/orders\/\{orderId\} \{[\s\S]*?      )allow create: if[\s\S]*?;\n      allow read:/g,
  "$1allow create: if request.resource.data.get('source', '') == 'online' && request.resource.data.get('priceAmount', 0) > 0;\n      allow read:",
  'minimize /orders create'
);
const minimalUpdateRules = replaceExactly(
  createOffRules,
  /(match \/orders\/\{orderId\} \{[\s\S]*?      )allow update: if[\s\S]*?;\n      allow delete:/g,
  "$1allow update: if signedIn() && resource.data.clientUid == request.auth.uid && request.resource.data.diff(resource.data).affectedKeys().hasOnly(['updatedAt']);\n      allow delete:",
  'minimize /orders update'
);


const standaloneRules = `rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /orders/{orderId} {
      allow create: if request.resource.data.get('source', '') == 'online'
        && request.resource.data.get('priceAmount', 0) > 0;
      allow update: if false;
    }
    match /{document=**} {
      allow read, write: if false;
    }
  }
}`;

const directFieldCreateRules = `rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /orders/{orderId} {
      allow create: if request.resource.data.priceAmount > 0;
      allow update: if false;
    }
    match /{document=**} {
      allow read, write: if false;
    }
  }
}`;
const directFieldUpdateRules = `rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /orders/{orderId} {
      allow create: if false;
      allow update: if request.resource.data.priceAmount == resource.data.priceAmount;
    }
    match /{document=**} {
      allow read, write: if false;
    }
  }
}`;

await runProbe('STANDALONE_DIRECT_FIELD_CREATE', directFieldCreateRules, async env => {
  const client = env.authenticatedContext('isolation-client').firestore();
  try {
    await setDoc(doc(client, 'orders/isolation-direct-create'), { source: 'online', priceAmount: 0 });
    return 'UNEXPECTED_SUCCESS';
  } catch (error) {
    const message = String(error?.message || error);
    return /evaluation\s+error|maximum of 1000|Unable to evaluate/i.test(message)
      ? `EVALUATION_ERROR: ${message}`
      : `DENIED_NORMALLY: ${error.code}`;
  }
});

await runProbe('STANDALONE_DIRECT_FIELD_UPDATE', directFieldUpdateRules, async env => {
  const path = 'orders/isolation-direct-update';
  await env.withSecurityRulesDisabled(async context => {
    await setDoc(doc(context.firestore(), path), { clientUid: 'isolation-client', priceAmount: 0 });
  });
  const client = env.authenticatedContext('isolation-client').firestore();
  try {
    await updateDoc(doc(client, path), { priceAmount: 1 });
    return 'UNEXPECTED_SUCCESS';
  } catch (error) {
    const message = String(error?.message || error);
    return /evaluation\s+error|maximum of 1000|Unable to evaluate/i.test(message)
      ? `EVALUATION_ERROR: ${message}`
      : `DENIED_NORMALLY: ${error.code}`;
  }
});

await runProbe('STANDALONE_DIRECT_FIELD_CREATE_FULL_ORDER', directFieldCreateRules, async env => {
  const client = env.authenticatedContext('isolation-client').firestore();
  const invalid = baseOrder();
  invalid.priceAmount = 0;
  try {
    await setDoc(doc(client, 'orders/isolation-direct-full-create'), invalid);
    return 'UNEXPECTED_SUCCESS';
  } catch (error) {
    const message = String(error?.message || error);
    return /evaluation\s+error|maximum of 1000|Unable to evaluate/i.test(message)
      ? `EVALUATION_ERROR: ${message}`
      : `DENIED_NORMALLY: ${error.code}`;
  }
});

await runProbe('STANDALONE_DIRECT_FIELD_UPDATE_FULL_ORDER', directFieldUpdateRules, async env => {
  const path = 'orders/isolation-direct-full-update';
  const seed = {
    ...baseOrder(),
    clientUid: 'isolation-client',
    createdAt: new Date(),
    updatedAt: new Date(),
    priceUpdatedAt: new Date()
  };
  await env.withSecurityRulesDisabled(async context => {
    await setDoc(doc(context.firestore(), path), seed);
  });
  const client = env.authenticatedContext('isolation-client').firestore();
  try {
    await updateDoc(doc(client, path), { priceAmount: 1, priceText: '1 ₸' });
    return 'UNEXPECTED_SUCCESS';
  } catch (error) {
    const message = String(error?.message || error);
    return /evaluation\s+error|maximum of 1000|Unable to evaluate/i.test(message)
      ? `EVALUATION_ERROR: ${message}`
      : `DENIED_NORMALLY: ${error.code}`;
  }
});

await runProbe('STANDALONE_MINIMAL_CREATE', standaloneRules, async env => {
  const client = env.authenticatedContext('isolation-client').firestore();
  const invalid = baseOrder();
  invalid.priceAmount = 0;
  try {
    await setDoc(doc(client, 'orders', 'isolation-standalone-create'), invalid);
    return 'UNEXPECTED_SUCCESS';
  } catch (error) {
    const message = String(error?.message || error);
    return /evaluation\s+error|maximum of 1000|Unable to evaluate/i.test(message)
      ? `EVALUATION_ERROR: ${message}`
      : `DENIED_NORMALLY: ${error.code}`;
  }
});

await runProbe('STANDALONE_MINIMAL_UPDATE', standaloneRules.replace(
  "allow create: if request.resource.data.get('source', '') == 'online'\n        && request.resource.data.get('priceAmount', 0) > 0;",
  "allow create: if false;"
).replace("allow update: if false;", "allow update: if request.resource.data.diff(resource.data).affectedKeys().hasOnly(['updatedAt']);"),
async env => {
  const orderRefPath = 'orders/isolation-standalone-update';
  await env.withSecurityRulesDisabled(async context => {
    await setDoc(doc(context.firestore(), orderRefPath), { clientUid: 'isolation-client', updatedAt: new Date() });
  });
  const client = env.authenticatedContext('isolation-client').firestore();
  try {
    await updateDoc(doc(client, orderRefPath), { priceAmount: 1 });
    return 'UNEXPECTED_SUCCESS';
  } catch (error) {
    const message = String(error?.message || error);
    return /evaluation\s+error|maximum of 1000|Unable to evaluate/i.test(message)
      ? `EVALUATION_ERROR: ${message}`
      : `DENIED_NORMALLY: ${error.code}`;
  }
});

await runProbe('MINIMAL_CREATE_DENIAL', minimalCreateRules, async env => {
  const client = env.authenticatedContext('isolation-client').firestore();
  const invalid = baseOrder();
  invalid.priceAmount = 0;
  try {
    await setDoc(doc(client, 'orders', 'isolation-minimal-create'), invalid);
    return 'UNEXPECTED_SUCCESS';
  } catch (error) {
    const message = String(error?.message || error);
    return /evaluation\s+error|maximum of 1000|Unable to evaluate/i.test(message)
      ? `EVALUATION_ERROR: ${message}`
      : `DENIED_NORMALLY: ${error.code}`;
  }
});

await runProbe('MINIMAL_UPDATE_DENIAL', minimalUpdateRules, async env => {
  const orderRefPath = 'orders/isolation-minimal-update';
  await env.withSecurityRulesDisabled(async context => {
    await setDoc(doc(context.firestore(), orderRefPath), {
      ...baseOrder(),
      clientUid: 'isolation-client',
      createdAt: new Date(),
      updatedAt: new Date()
    });
  });
  const client = env.authenticatedContext('isolation-client').firestore();
  try {
    await updateDoc(doc(client, orderRefPath), { priceAmount: 1, priceText: '1 ₸' });
    return 'UNEXPECTED_SUCCESS';
  } catch (error) {
    const message = String(error?.message || error);
    return /evaluation\s+error|maximum of 1000|Unable to evaluate/i.test(message)
      ? `EVALUATION_ERROR: ${message}`
      : `DENIED_NORMALLY: ${error.code}`;
  }
});

await runProbe('CREATE_WITH_UPDATE_DISABLED', updateOffRules, async env => {
  const client = env.authenticatedContext('isolation-client').firestore();
  const invalid = baseOrder();
  invalid.priceAmount = 0;
  try {
    await setDoc(doc(client, 'orders', 'isolation-zero-price'), invalid);
    return 'UNEXPECTED_SUCCESS';
  } catch (error) {
    const message = String(error?.message || error);
    return /evaluation\s+error|maximum of 1000|Unable to evaluate/i.test(message)
      ? `EVALUATION_ERROR: ${message}`
      : `DENIED_NORMALLY: ${error.code}`;
  }
});

await runProbe('UPDATE_WITH_CREATE_DISABLED', createOffRules, async env => {
  const orderRefPath = 'orders/isolation-existing-order';
  await env.withSecurityRulesDisabled(async context => {
    await setDoc(doc(context.firestore(), orderRefPath), {
      ...baseOrder(),
      clientUid: 'isolation-client',
      createdAt: new Date(),
      updatedAt: new Date()
    });
  });
  const client = env.authenticatedContext('isolation-client').firestore();
  try {
    await updateDoc(doc(client, orderRefPath), { priceAmount: 1, priceText: '1 ₸' });
    return 'UNEXPECTED_SUCCESS';
  } catch (error) {
    const message = String(error?.message || error);
    return /evaluation\s+error|maximum of 1000|Unable to evaluate/i.test(message)
      ? `EVALUATION_ERROR: ${message}`
      : `DENIED_NORMALLY: ${error.code}`;
  }
});
