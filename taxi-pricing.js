import { normalizeCity } from './booking-core.js?v=78';

// Published rates are additive route components. Each non-hub settlement
// listed along the route contributes its own От—До range, in either direction.
// Consecutive points inside the same settlement count once; unknown settlements
// invalidate the whole fallback rather than producing a misleading partial fare.
export function publishedRouteFare(points, rates, hub = 'Белоусовка') {
  if (!Array.isArray(points) || points.length < 2 || !Array.isArray(rates)) return null;
  let min = 0, max = 0, legs = 0, previousCity = null;
  for (const point of points) {
    const city = normalizeCity(point?.city);
    if (!city) return null;
    if (city === previousCity) continue;
    previousCity = city;
    if (city === normalizeCity(hub)) continue;
    const rate = rates.find(item => normalizeCity(item.name) === city
      || (Array.isArray(item.keys) && item.keys.some(key => normalizeCity(key) === city)));
    if (!rate || !Number.isInteger(rate.min) || rate.min <= 0
        || !Number.isInteger(rate.max) || rate.max < rate.min) return null;
    min += rate.min;
    max += rate.max;
    legs++;
  }
  return legs ? {
    min, max, usesSeveralBaseRates: legs > 1,
    routeLabel: points.map(point => normalizeCity(point.city)).join(' → ')
  } : null;
}

export function distanceFare(meters, tariff, multiplier, intercity, fixedFee = 0) {
  if (!Number.isFinite(meters) || meters <= 0 || !Number.isFinite(multiplier) || multiplier <= 0
      || !Number.isFinite(fixedFee) || fixedFee < 0
      || !Number.isFinite(tariff?.BASE_PRICE) || tariff.BASE_PRICE <= 0
      || !Number.isFinite(tariff?.BASE_DISTANCE_KM) || tariff.BASE_DISTANCE_KM < 0
      || !Number.isFinite(tariff?.PRICE_PER_KM) || tariff.PRICE_PER_KM <= 0
      || !Number.isFinite(tariff?.INTERCITY_PRICE_PER_KM) || tariff.INTERCITY_PRICE_PER_KM <= 0) return null;
  const km = meters / 1000;
  const routeBase = intercity
    ? Math.max(tariff.BASE_PRICE, km * tariff.INTERCITY_PRICE_PER_KM)
    : tariff.BASE_PRICE + Math.max(0, km - tariff.BASE_DISTANCE_KM) * tariff.PRICE_PER_KM;
  const amount = Math.round((routeBase + fixedFee) * multiplier);
  return Number.isSafeInteger(amount) && amount > 0 && amount <= 10000000 ? amount : null;
}

export function formatTaxiFare(fare) {
  return fare.priceMin === fare.priceMax ? `${fare.priceMax} ₸` : `${fare.priceMin}–${fare.priceMax} ₸`;
}


// Taxi «Успех»: first kilometre is 800 ₸, each following kilometre is 250 ₸.
// Kept separate from distanceFare because delivery and sober-driver calculations
// intentionally retain their existing tariffs.
export function taxiDistanceFare(meters, multiplier = 1, firstKmPrice = 800, additionalKmPrice = 250) {
  if (!Number.isFinite(meters) || meters <= 0 || !Number.isFinite(multiplier) || multiplier <= 0
      || !Number.isFinite(firstKmPrice) || firstKmPrice <= 0
      || !Number.isFinite(additionalKmPrice) || additionalKmPrice <= 0) return null;
  const km = meters / 1000;
  const routeBase = firstKmPrice + Math.max(0, km - 1) * additionalKmPrice;
  const amount = Math.round(routeBase * multiplier);
  return Number.isSafeInteger(amount) && amount > 0 && amount <= 10000000 ? amount : null;
}
