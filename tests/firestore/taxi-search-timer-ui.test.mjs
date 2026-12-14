import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';

const source = await readFile('../../client-orders.js', 'utf8');
const start = source.indexOf('function renderTaxiSearchState(order, view) {');
const end = source.indexOf('\nfunction showOrderPanel(order)', start);
assert.notEqual(start, -1, 'taxi search renderer must exist');
assert.notEqual(end, -1, 'taxi search renderer boundary must exist');
const rendererSource = source.slice(start, end);

let now = 1_000_000;
class FakeDate extends Date {
  static now() { return now; }
}
const dom = new JSDOM('<!doctype html><div id="status"></div>');
const status = dom.window.document.getElementById('status');

const harness = new Function('document', 'Date', 'rendererSource', `
  return (() => {
    let activeOrderId = 'taxi-order-1';
    let taxiSearchPausePendingOrderId = '';
    let taxiSearchTimerOrderId = '';
    let taxiSearchTimer = null;
    let intervalCallback = null;
    let intervalDelay = null;
    let intervalId = 0;
    const pauseCalls = [];
    const continueCalls = [];
    const TAXI_SEARCH_WINDOW_MS = 5 * 60 * 1000;

    function clearInterval(id) {
      if (id === taxiSearchTimer) {
        intervalCallback = null;
        intervalDelay = null;
      }
    }
    function setInterval(callback, delay) {
      intervalCallback = callback;
      intervalDelay = delay;
      taxiSearchTimer = ++intervalId;
      return taxiSearchTimer;
    }
    function clearTaxiSearchTimer() {
      if (taxiSearchTimer) clearInterval(taxiSearchTimer);
      taxiSearchTimer = null;
      taxiSearchTimerOrderId = '';
    }
    function timestampMillis(value) {
      if (typeof value?.toMillis === 'function') return value.toMillis();
      if (value instanceof Date) return value.getTime();
      return Number.isFinite(Number(value)) ? Number(value) : 0;
    }
    function formatSearchCountdown(milliseconds) {
      const seconds = Math.max(0, Math.ceil(milliseconds / 1000));
      return String(Math.floor(seconds / 60)).padStart(2, '0') + ':' +
        String(seconds % 60).padStart(2, '0');
    }
    function pauseTaxiSearch(orderId) { pauseCalls.push(orderId); }
    function continueTaxiSearch(button) { continueCalls.push(button); }
    ${rendererSource}
    return {
      renderTaxiSearchState,
      pauseCalls,
      continueCalls,
      get intervalCallback() { return intervalCallback; },
      get intervalDelay() { return intervalDelay; },
      get taxiSearchTimerOrderId() { return taxiSearchTimerOrderId; }
    };
  })();
`)(dom.window.document, FakeDate, rendererSource);

const view = { orderStatus: status };
const startedAt = now;
harness.renderTaxiSearchState({
  serviceType: 'taxi',
  status: 'searching',
  searchPeriodStartedAt: { toMillis: () => startedAt }
}, view);

assert.equal(status.querySelector('[data-taxi-search-state]') !== null, true);
assert.equal(status.querySelector('[aria-label="Оставшееся время поиска"]').textContent, '05:00');
assert.ok(status.querySelector('[aria-label="Оставшееся время поиска"]').className.includes('text-lg'));
assert.ok(!status.querySelector('[aria-label="Оставшееся время поиска"]').className.includes('text-2xl'));
assert.equal(harness.intervalDelay, 1000, 'countdown ticks once per second');

now += 1000;
harness.intervalCallback();
assert.equal(status.querySelector('[aria-label="Оставшееся время поиска"]').textContent, '04:59');

now = startedAt + 5 * 60 * 1000;
harness.intervalCallback();
assert.equal(status.querySelector('[aria-label="Оставшееся время поиска"]').textContent, '00:00');
assert.deepEqual(harness.pauseCalls, ['taxi-order-1'], 'expiry requests a pause for the active taxi order');

harness.renderTaxiSearchState({ serviceType: 'taxi', status: 'search_paused' }, view);
assert.equal(status.querySelector('p')?.textContent, 'Продолжить поиск?');
const resumeButton = [...status.querySelectorAll('button')].find(button => button.textContent === 'Продолжить поиск');
assert.ok(resumeButton, 'paused order exposes the resume button');
assert.ok(resumeButton.className.includes('py-2.5'), 'resume button uses compact vertical padding');
resumeButton.click();
assert.equal(harness.continueCalls.length, 1, 'resume button invokes the continuation handler');
assert.equal(harness.continueCalls[0], resumeButton);

now += 1000;
harness.renderTaxiSearchState({
  serviceType: 'taxi',
  status: 'searching',
  searchPeriodStartedAt: { toMillis: () => now }
}, view);
assert.equal(status.querySelector('[aria-label="Оставшееся время поиска"]').textContent, '05:00',
  'a resumed search starts a fresh five-minute window');

console.log('PASS: taxi search countdown renders 05:00, ticks to expiry, pauses, exposes resume and restarts at 05:00');
