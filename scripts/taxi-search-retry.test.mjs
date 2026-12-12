import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TAXI_SEARCH_PAUSE_RETRY_DELAYS,
  taxiSearchPauseRetryDelay
} from '../taxi-search-retry.js';

test('transient Firestore and network errors use bounded increasing retry delays', () => {
  const delays = [0, 1, 2, 3, 4].map(attempt =>
    taxiSearchPauseRetryDelay({ code: 'unavailable' }, attempt)
  );
  assert.deepEqual(delays, [5000, 10000, 15000, 20000, 30000]);
  assert.deepEqual(delays, [...TAXI_SEARCH_PAUSE_RETRY_DELAYS]);
});

test('deadline and network failures are retryable, permission failures are not', () => {
  for (const code of ['deadline-exceeded', 'network-request-failed']) {
    assert.equal(taxiSearchPauseRetryDelay({ code }, 0), 5000);
  }
  for (const code of ['permission-denied', 'unauthenticated', 'invalid-argument', 'unknown', undefined]) {
    assert.equal(taxiSearchPauseRetryDelay({ code }, 0), null);
  }
});

test('retry policy stops after five attempts and rejects invalid attempt indexes', () => {
  for (const attempt of [-1, 5, 6, 1.5, NaN]) {
    assert.equal(taxiSearchPauseRetryDelay({ code: 'unavailable' }, attempt), null);
  }
  assert.equal(taxiSearchPauseRetryDelay(null, 0), null);
});
