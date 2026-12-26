import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { calculateCategoryFare, driverCanServeOrder, validVehicleProfile, formatCategoryFare } from '../vehicle-categories.js';
import { distanceFare, taxiDistanceFare, formatTaxiFare, publishedRouteFare } from '../taxi-pricing.js';
import { normalizeCity } from '../booking-core.js';
const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const from = (a, b) => html.slice(html.indexOf(a), html.indexOf(b, html.indexOf(a)));
const ratesSource = html.match(/const INTERCITY_RATES = (\[[\s\S]*?\]);/)?.[1];
assert.ok(ratesSource, 'INTERCITY_RATES must be available');
const intercityRates = vm.runInNewContext(ratesSource);
const routeTypeSource = from('        const TAXI_URBAN_AREA_NAMES = new Set(', '        function buildTaxiGeocodingQuery');
const pricingSource = from('        let taxiFareSnapshot = null;', '        const debouncedOSRM = debounce(')
  + from('        window.updateTaxiPrice = function()', '        const deliveryPricing = createDeliveryPricing(');
function harness(category = 'wagon') {
  const state = { category, fallback: { min: 800, max: 1000, routeLabel: 'Test' }, points: [{ address: 'Street A', city: 'Белоусовка' }, { address: 'Street B', city: 'Белоусовка' }], distance: 1000, textContent: '' };
  const window = { bookingScreen: { vehicleRequest: () => ({ vehicleCategory: state.category }) } };
  const context = vm.createContext({ window, console, setTimeout, clearTimeout, calculateCategoryFare, formatCategoryFare, distanceFare, taxiDistanceFare, formatTaxiFare, publishedRouteFare, INTERCITY_RATES: intercityRates, normalizeCity,
    document: { getElementById: id => id === 'taxiPriceEstimate' ? state : null },
    calculateTaxiDatabaseFallback: () => state.fallback, getTaxiRoutePoints: () => state.points, getTaxiRatePoints: () => state.points,
    setTaxiRouteHint: () => {}, debouncedOSRM: () => {}, countFilledAddresses: () => state.points.length,
    getCoordinates: async () => state.waitCoordinates ? state.waitCoordinates : ({ lat: 50, lon: 82 }), getRouteDistance: async () => { state.routeStarted?.(); return state.waitDistance || state.distance; },
    CONFIG: { TAXI: { FIRST_KM_PRICE: 800, PRICE_PER_ADDITIONAL_KM: 250, BASE_PRICE: 800, BASE_DISTANCE_KM: 2, PRICE_PER_KM: 120, INTERCITY_PRICE_PER_KM: 230, MANY_STOPS_MIN: 1200, MANY_STOPS_MAX: 1500, MIN_PRICE_RANGE_OFFSET: 200 } }
  });
  vm.runInContext(routeTypeSource + '\nlet taxiRouteCalculationId = 0; let priceMultiplier = 1; let isLuckyDiscount = false;\n' + pricingSource, context);
  return { state, update: () => window.updateTaxiPrice(), route: () => vm.runInContext('calculateTaxiPriceOSRM()', context), quote: () => window.getTaxiFareForOrder(), demand: value => vm.runInContext(`priceMultiplier = ${value}`, context) };
}
test('approved examples and consistent 50-tenge upward rounding', () => {
  for (const [base, sedan, wagon, minivan] of [[800, 800, 1000, 1200], [1000, 1000, 1200, 1500], [5000, 5000, 6000, 7500], [501, 550, 650, 800]]) {
    assert.equal(calculateCategoryFare(base, base, 'sedan').priceMax, sedan);
    assert.equal(calculateCategoryFare(base, base, 'wagon').priceMax, wagon);
    assert.equal(calculateCategoryFare(base, base, 'minivan').priceMax, minivan);
  }
  assert.equal(calculateCategoryFare(1.5, 10, 'wagon'), null);
  assert.equal(calculateCategoryFare(1000, 800, 'wagon'), null);
  assert.equal(calculateCategoryFare(800, 800, 'unknown'), null);
});
test('road-distance quote applies vehicle surcharge once and switching categories recalculates from the base', async () => {
  const h = harness(); h.update(); await h.route(); assert.equal(h.state.textContent, '1000 ₸');
  assert.equal(h.quote().priceMax, 1000); assert.equal(h.quote().basePriceMax, 800);
  h.state.category = 'minivan'; h.update(); await h.route(); assert.equal(h.state.textContent, '1200 ₸');
  h.state.category = 'sedan'; h.update(); await h.route(); assert.equal(h.quote().priceMax, 800);
  assert.equal(h.quote().basePriceMax, 800);
});
test('actual local route and intercity route apply category after the ordinary tariff', async () => {
  const h = harness(); h.state.fallback = null; h.update(); await h.route(); assert.equal(h.quote().priceMax, 1000); assert.equal(h.quote().basePriceMax, 800);
  h.state.category = 'minivan'; h.state.points[1].city = 'Усть-Каменогорск'; h.state.distance = 20000;
  h.update(); await h.route(); assert.equal(h.quote().basePriceMax, 5550); assert.equal(h.quote().priceMax, 8350);
});
test('districts of Ust-Kamenogorsk use the city tariff; routes between settlements use intercity tariff', async () => {
  const h = harness(); h.state.points[0].city = 'Кшт'; h.state.points[1].city = 'Усть-Каменогорск'; h.state.distance = 10000;
  h.update(); await h.route(); assert.equal(h.quote().basePriceMax, 3050);
  h.state.points[1].city = 'Глубокое'; h.update(); await h.route(); assert.equal(h.quote().basePriceMax, 3050);
});

test('multi-stop road distance and existing demand multiplier each apply once', async () => {
  const h = harness(); h.state.fallback = null; h.state.points.push({ address: 'Stop', city: 'Белоусовка' }); h.state.distance = 10000;
  h.update(); await h.route(); assert.equal(h.quote().basePriceMax, 3050); assert.equal(h.quote().priceMax, 3700);
  h.demand(1.5); h.update(); await h.route(); assert.equal(h.quote().basePriceMax, 4575); assert.equal(h.quote().priceMax, 5500);
});
test('late route response cannot restore the price of a previous category', async () => {
  const h = harness(); h.state.fallback = null; h.update(); let resolve;
  h.state.waitCoordinates = new Promise(done => { resolve = done; }); const pending = h.route();
  h.state.category = 'minivan'; h.update(); const expected = h.state.textContent;
  resolve({ lat: 50, lon: 82 }); await pending;
  assert.equal(h.state.textContent, expected); assert.equal(h.quote(), null); await h.route(); assert.equal(h.quote().vehicleCategory, 'minivan');
});
test('unknown intercity fare clears the previous premium quote', async () => {
  const h = harness(); h.update(); await h.route(); assert.ok(h.quote());
  h.state.fallback = null; h.state.points[1].city = 'Unknown'; h.update();
  assert.equal(h.quote(), null); assert.equal(h.state.textContent, 'Рассчитываем стоимость…');
});
test('profiles retain regular service and enforce real minivan capacity', () => {
  assert.ok(driverCanServeOrder({}, { serviceType: 'taxi' }));
  assert.equal(driverCanServeOrder({}, { serviceType: 'taxi', vehicleCategory: 'wagon' }), false);
  const driver = { serviceCategories: ['sedan', 'minivan'], passengerSeats: 6 };
  assert.ok(driverCanServeOrder(driver, { serviceType: 'taxi', vehicleCategory: 'sedan' }));
  assert.equal(driverCanServeOrder(driver, { serviceType: 'taxi', vehicleCategory: 'minivan', passengerCount: 7 }), false);
  assert.ok(driverCanServeOrder(driver, { serviceType: 'taxi', vehicleCategory: 'minivan', passengerCount: 6 }));
  assert.equal(validVehicleProfile(['sedan', 'minivan'], 4), false);
  assert.equal(validVehicleProfile(['sedan', 'sedan'], 4), false);
});

test('late routing response cannot overwrite a newer route quote', async () => {
  const h = harness(); h.state.fallback = null; h.update(); let resolveDistance, markStarted;
  const started = new Promise(resolve => { markStarted = resolve; });
  h.state.routeStarted = markStarted;
  h.state.waitDistance = new Promise(resolve => { resolveDistance = resolve; });
  const pending = h.route(); await started;
  h.state.category = 'minivan';
  h.state.fallback = { min: 5000, max: 5000, routeLabel: 'New route' };
  h.update();
  resolveDistance(1000); await pending;
  assert.equal(h.quote(), null);
  await h.route();
  assert.equal(h.quote().priceMax, 1200);
  assert.equal(h.quote().basePriceMax, 800);
});

test('all vehicle categories round final fare upward to the same 50-tenge step', () => {
  const fare = base => ({ sedan: calculateCategoryFare(base, base, 'sedan').priceMax,
    wagon: calculateCategoryFare(base, base, 'wagon').priceMax,
    minivan: calculateCategoryFare(base, base, 'minivan').priceMax });
  assert.deepEqual(fare(1675), { sedan: 1700, wagon: 2050, minivan: 2550 });
  assert.deepEqual(fare(2178), { sedan: 2200, wagon: 2650, minivan: 3300 });
});
