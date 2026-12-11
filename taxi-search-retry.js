const TRANSIENT_TAXI_SEARCH_PAUSE_ERRORS = new Set([
  'unavailable',
  'deadline-exceeded',
  'network-request-failed'
]);

export const TAXI_SEARCH_PAUSE_RETRY_DELAYS = Object.freeze([
  5000,
  10000,
  15000,
  20000,
  30000
]);

export function taxiSearchPauseRetryDelay(error, attemptIndex) {
  if (!TRANSIENT_TAXI_SEARCH_PAUSE_ERRORS.has(error?.code)
      || !Number.isInteger(attemptIndex)
      || attemptIndex < 0) return null;
  return TAXI_SEARCH_PAUSE_RETRY_DELAYS[attemptIndex] ?? null;
}
