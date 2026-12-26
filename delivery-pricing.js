import { normalizeCity } from './booking-core.js?v=90';
import { adjustmentText } from './pricing-adjustments.js?v=63';
import { taxiDistanceFare } from './taxi-pricing.js?v=83';

export function deliveryCityKey(city) {
  const value = normalizeCity(city).toLocaleLowerCase('ru-RU').replace(/^(?:село|с\.|деревня|д\.)\s+/u, '');
  const aliases = {progress:'прогресс',progres:'прогресс',chernogorka:'черногорка',
    maloubinka:'малоубинка','malaya ubinka':'малоубинка','малая убинка':'малоубинка'};
  return aliases[value] || value;
}
const hasCoordinates = point => Number.isFinite(point?.lat) && Math.abs(point.lat) <= 90
  && Number.isFinite(point?.lon) && Math.abs(point.lon) <= 180;
const validPoints = points => Array.isArray(points) && points.length >= 2 && points.length <= 5
  && points.every(point => typeof point.address === 'string' && point.address.trim().length >= 3
    && typeof point.city === 'string' && (point.city.trim() || hasCoordinates(point)));
export function deliveryPickupMode(point) {
  const address = point?.address?.trim() || '';
  if (!address) return 'missing';
  if (hasCoordinates(point)) return 'address';
  return /^(?:(?:из|в)\s+)?(?:(?:любой|любого|любом)\s+)?магазин(?:а|е)?$/iu.test(address)
    ? 'anyStore' : 'address';
}
export function randomMapCar(cars, random = Math.random) {
  const available = (Array.isArray(cars) ? cars : []).filter(hasCoordinates);
  if (!available.length) return null;
  const sample = random();
  if (!Number.isFinite(sample) || sample < 0 || sample >= 1) return null;
  const car = available[Math.floor(sample * available.length)];
  return { lat: car.lat, lon: car.lon };
}
export const isLocalDelivery = points => validPoints(points) && points.every(point => point.city.trim() && deliveryCityKey(point.city) === deliveryCityKey(points[0].city));

/** Uses the existing taxi/intercity route tariff and adds the fixed delivery fee once. */
export function deliveryRouteQuote(points, meters, taxiTariff, adjustment, {
  isIntercityRoute = null, publishedFare = null, deliveryFee = 1200
} = {}) {
  if (!validPoints(points) || !Number.isSafeInteger(deliveryFee) || deliveryFee < 0
      || !adjustment || !Number.isFinite(adjustment.multiplier) || adjustment.multiplier < 1) return null;
  const local = isIntercityRoute ? !isIntercityRoute(points) : isLocalDelivery(points);
  const number = value => value.toLocaleString('ru-RU', { maximumFractionDigits: 2 });

  if (Number.isFinite(meters) && meters > 0) {
    // A routed delivery uses the same unified 800 + 250 taxi distance fare
    // regardless of local/intercity classification. The settlement table is
    // reserved for the no-route fallback below.
    const firstKmPrice = taxiTariff?.FIRST_KM_PRICE ?? 800;
    const additionalKmPrice = taxiTariff?.PRICE_PER_ADDITIONAL_KM ?? 250;
    const routeBaseAmount = taxiDistanceFare(meters, 1, firstKmPrice, additionalKmPrice);
    const routeAmount = taxiDistanceFare(meters, adjustment.multiplier, firstKmPrice, additionalKmPrice);
    if (routeBaseAmount === null || routeAmount === null) return null;
    const baseAmount = routeBaseAmount + deliveryFee;
    const priceAmount = Math.ceil(baseAmount * adjustment.multiplier / 50) * 50;
    if (!Number.isSafeInteger(priceAmount) || priceAmount <= 0 || priceAmount > 10000000) return null;
    const distanceText = `≈ ${number(meters / 1000)} км по дороге`;
    const reason = adjustmentText(adjustment);
    return {
      priceAmount, priceMin: priceAmount, priceMax: priceAmount,
      amountText: `${priceAmount.toLocaleString('ru-RU')} ₸`,
      priceText: `${priceAmount.toLocaleString('ru-RU')} ₸ · ${reason}`,
      reason, local, distanceMeters: meters, baseAmount, routeAmount, deliveryFee,
      distanceText,
      calculation: `${distanceText}. Единый тариф маршрута: ${routeBaseAmount.toLocaleString('ru-RU')} ₸ + работа водителя ${deliveryFee.toLocaleString('ru-RU')} ₸ = ${baseAmount.toLocaleString('ru-RU')} ₸. Коэффициент ${adjustment.multiplier} применён ко всей сумме; итог округлён вверх до 50 ₸.`
    };
  }

  if (!local && typeof publishedFare === 'function') {
    const referenceFare = publishedFare(points);
    if (!referenceFare || !Number.isInteger(referenceFare.min) || referenceFare.min <= 0
        || !Number.isInteger(referenceFare.max) || referenceFare.max < referenceFare.min) return null;
    const routeMin = referenceFare.min;
    const routeMax = referenceFare.max;
    const priceMin = Math.ceil((routeMin + deliveryFee) * adjustment.multiplier / 50) * 50;
    const priceMax = Math.ceil((routeMax + deliveryFee) * adjustment.multiplier / 50) * 50;
    if (!Number.isSafeInteger(priceMax) || priceMax > 10000000) return null;
    const amountText = priceMin === priceMax
      ? `${priceMax.toLocaleString('ru-RU')} ₸`
      : `${priceMin.toLocaleString('ru-RU')}–${priceMax.toLocaleString('ru-RU')} ₸`;
    const reason = adjustmentText(adjustment);
    return {
      priceAmount: priceMax, priceMin, priceMax, amountText,
      priceText: `${amountText} · ${reason}`, reason, local: false,
      distanceMeters: null, baseAmount: routeMax + deliveryFee, routeAmount: routeMax, deliveryFee,
      distanceText: '',
      calculation: `Маршрут не построен. Использован справочник междугородних тарифов: ${referenceFare.routeLabel}. К стоимости маршрута добавлена работа водителя ${deliveryFee.toLocaleString('ru-RU')} ₸; коэффициент применён ко всей сумме.`,
      calculationType: 'published'
    };
  }
  return null;
}

// Keep route and tariff input snapshots separate from asynchronous geocoding.
export function createDeliveryPricing({ taxiTariff, tariff = taxiTariff, readInput, locate, routeDistance, onChange,
  readCars = () => [], locateCarCity = async () => null, random = Math.random,
  isIntercityRoute = null, publishedFare = null, deliveryFee = 1200,
  wait = () => new Promise(resolve => setTimeout(resolve, 350)), timeoutMs = 10000 }) {
  let state = 'incomplete', quote = null, key = '', revision = 0, pending = null, timeoutId = null;
  let selectedCar = null;
  const distances = new Map();
  function input() {
    const data = readInput();
    return {
      points: (data.points || []).map(point => ({ address: point.address?.trim() || '', city: point.city?.trim() || '',
        lat: hasCoordinates(point) ? point.lat : null, lon: hasCoordinates(point) ? point.lon : null })),
      adjustment: data.adjustment && { code: data.adjustment.code, label: data.adjustment.label, multiplier: data.adjustment.multiplier }
    };
  }
  function publish(nextState, nextQuote = null) {
    state = nextState; quote = nextQuote;
    onChange({ state, quote: quote && { ...quote } });
  }
  async function measure(points) {
    const routeKey = JSON.stringify(points);
    if (distances.has(routeKey)) return distances.get(routeKey);
    const retry = async operation => {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const value = await operation();
          if (value !== null && value !== undefined) return value;
        } catch { /* retry one transient geocoding/routing failure */ }
        if (attempt === 0) await new Promise(resolve => setTimeout(resolve, 250));
      }
      return null;
    };
    const request = (async () => {
      const coordinates = await Promise.all(points.map(point => hasCoordinates(point)
        ? {lat:point.lat,lon:point.lon}
        : retry(async () => {
          const result = await locate(point.address,point.city);
          return hasCoordinates(result) ? result : null;
        })));
      if (!coordinates.every(hasCoordinates)) return null;
      return retry(async () => {
        const meters = await routeDistance(coordinates);
        return Number.isFinite(meters) && meters > 0 ? meters : null;
      });
    })();
    distances.set(routeKey,request);
    if (distances.size > 30) distances.delete(distances.keys().next().value);
    const meters = await request;
    if (meters === null && distances.get(routeKey) === request) distances.delete(routeKey);
    return meters;
  }
  function update() {
    const data = input(), nextKey = JSON.stringify(data);
    if (nextKey === key && state !== 'unavailable') return pending || Promise.resolve();
    clearTimeout(timeoutId); timeoutId = null;
    key = nextKey;
    const requestId = ++revision;
    pending = null;
    const pickupMode = deliveryPickupMode(data.points[0]);
    const fromCar = pickupMode !== 'address';
    const preview = pickupMode === 'missing';
    if (!fromCar || !data.points.length) selectedCar = null;
    const routeReady = fromCar
      ? validPoints([{ address: 'Машина на карте', city: 'Модель' }, ...data.points.slice(1)])
      : validPoints(data.points);
    if (!routeReady) { publish('incomplete'); return Promise.resolve(); }
    if (!data.adjustment) {
      publish('pending');
      timeoutId = setTimeout(() => {
        if (revision !== requestId || state !== 'pending') return;
        revision += 1; pending = null; timeoutId = null; publish('unavailable');
      }, timeoutMs);
      return Promise.resolve();
    }
    publish('pending');
    timeoutId = setTimeout(() => {
      if (revision !== requestId || state !== 'pending') return;
      revision += 1; pending = null; timeoutId = null; publish('unavailable');
    }, timeoutMs);
    pending = (async () => {
      try {
        await wait();
        if (revision !== requestId) return;
        let points = data.points;
        if (fromCar) {
          try {
            if (!selectedCar) {
              const car = randomMapCar(readCars(),random);
              if (car) selectedCar = { ...car, city: null };
            }
            const car = selectedCar;
            const city = car && (car.city || await Promise.resolve().then(() => locateCarCity(car)).catch(() => null));
            if (revision !== requestId || JSON.stringify(input()) !== nextKey) return;
            if (!car) { publish('unavailable'); return; }
            car.city = typeof city === 'string' ? city : '';
            points = [{...car,address:'Онлайн-машина на карте (модель)'},...points.slice(1)];
          } catch {
            if (revision === requestId) publish('unavailable');
            return;
          }
        }
        const meters = await measure(points);
        if (revision !== requestId || JSON.stringify(input()) !== nextKey) return;
        let result = deliveryRouteQuote(points,meters,taxiTariff || tariff,data.adjustment,{isIntercityRoute,publishedFare,deliveryFee});
        if (fromCar) {
          result = result ? {...result,preview,anyStore:!preview,origin:points[0],distanceMeters:meters,
            calculation: meters !== null
              ? `${preview ? 'Предварительный расчёт' : 'Любой магазин — расчёт'} от случайной онлайн-машины на карте (движение смоделировано): ≈ ${(meters/1000).toLocaleString('ru-RU',{maximumFractionDigits:2})} км по дороге. Точка расчёта закреплена; это не назначение водителя. ${result.calculation}`
              : `${preview ? 'Предварительный расчёт' : 'Любой магазин — расчёт'} от случайной онлайн-машины на карте. Дорожный маршрут недоступен, поэтому применён существующий справочник межгородских тарифов. Точка расчёта закреплена; это не назначение водителя. ${result.calculation}`
          } : null;
        }
        publish(result ? (preview ? 'preview' : 'ready') : 'unavailable',result);
      } finally {
        if (revision === requestId) { clearTimeout(timeoutId); timeoutId = null; }
      }
    })();
    return pending;
  }
  return { update,
    getState: () => JSON.stringify(input()) === key ? state : 'pending',
    getEstimate: () => ['ready','preview'].includes(state) && JSON.stringify(input()) === key && quote ? { ...quote } : null,
    getQuote: () => state === 'ready' && JSON.stringify(input()) === key && quote ? { ...quote } : null
  };
}
