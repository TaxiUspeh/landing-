import test from 'node:test';
import assert from 'node:assert/strict';
import { BOOKING_SERVICES, photonPoint, parseHouseDetails, mergeHouseDetails, normalizeCity, resolveManualAddress, selectManualAddress, serviceWishes, createGeocoder, addressWithCity } from '../booking-core.js';

const feature = (city = 'Белоусовка', street = 'Юбилейная улица') => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [82.533, 50.132] }, properties: { city, street, housenumber: '8', countrycode: 'KZ' } });

test('origin keeps the settlement, street and house separate; settlements cannot silently become streets', () => {
  const point = photonPoint(feature());
  assert.equal(point.city, 'Белоусовка'); assert.equal(point.address, 'Юбилейная улица, 8');
  assert.equal(point.street, 'Юбилейная улица'); assert.equal(point.house, '8');
  assert.equal(photonPoint({ geometry: { coordinates: [82, 50] }, properties: { osm_key: 'place', name: 'Белоусовка' } }).isSettlement, true);
  assert.equal(photonPoint({ geometry: { coordinates: ['82', 50] } }), null);
  assert.equal(photonPoint({ geometry: { coordinates: [82, 190] } }), null);
});

test('same street in different cities remains distinguishable', () => {
  const first = photonPoint(feature('Белоусовка', 'Гоголя'));
  const second = photonPoint(feature('Усть-Каменогорск', 'Гоголя'));
  assert.notEqual(addressWithCity(first), addressWithCity(second));
  assert.equal(normalizeCity('Өскемен'), 'Усть-Каменогорск');
  assert.equal(normalizeCity('посёлок Белоусовка'), 'Белоусовка');
  assert.equal(normalizeCity('Уварово'), 'Уварово');
});

test('combined house and entrance are sent to the existing separate fields', () => {
  assert.deepEqual(parseHouseDetails('Дом 8А, подъезд 2'), { house: '8А', entrance: '2' });
  assert.deepEqual(parseHouseDetails('8/1'), { house: '8/1', entrance: '' });
  assert.deepEqual(parseHouseDetails('подъезд 3'), { house: '', entrance: '3' });
});

test('car category is an explicit wish; changing the service does not carry the former category', () => {
  const wagon = BOOKING_SERVICES.find(service => service.id === 'wagon');
  const minivan = BOOKING_SERVICES.find(service => service.id === 'minivan');
  assert.equal(serviceWishes('С багажом', wagon), 'Нужен универсал. С багажом');
  assert.equal(serviceWishes('С багажом', minivan), 'Нужен минивэн. С багажом');
  assert.equal(serviceWishes('С багажом', BOOKING_SERVICES[0]), 'С багажом');
  assert.equal(BOOKING_SERVICES.length, 10);
});

test('concurrent identical lookups are deduplicated and cities are included in cache keys', async () => {
  const urls = [];
  const geocoder = createGeocoder({ interval: 0, fetcher: async url => { urls.push(url); return { ok: true, json: async () => ({ features: [feature()] }) }; } });
  const [a, b] = await Promise.all([geocoder.search('Гоголя, Белоусовка'), geocoder.search('Гоголя, Белоусовка')]);
  assert.deepEqual(a, b); assert.equal(urls.length, 1);
  await geocoder.search('Гоголя, Усть-Каменогорск'); assert.equal(urls.length, 3);
  await geocoder.reverse(50.132, 82.533);
  assert.equal(new URL(urls[3]).searchParams.get('lat'), '50.132');
});

test('Russian and Kazakh street aliases resolve to canonical Photon street names', async () => {
  const urls = [];

  const geocoder = createGeocoder({
    interval: 0,
    fetcher: async url => {
      const parsed = new URL(url);
      urls.push(parsed);

      const isBelousovka = parsed.searchParams.get('city') === 'Белоусовка';
      const targetStreet = isBelousovka ? 'Жамбыл көшесі' : 'Гоголь көшесі';
      const targetCity = isBelousovka ? 'Белоусовка' : 'Өскемен';
      const otherStreet = isBelousovka ? 'Степная көшесі' : 'Қайсенов көшесі';

      return {
        ok: true,
        json: async () => ({
          features: [
            {
              geometry: { coordinates: [82.5138525, 50.1437984] },
              properties: { city: targetCity, street: targetStreet, countrycode: 'KZ' }
            },
            {
              geometry: { coordinates: [82.5435732, 50.1289114] },
              properties: { city: targetCity, street: otherStreet, countrycode: 'KZ' }
            }
          ]
        })
      };
    }
  });

  const belousovka = await geocoder.search('Дж', undefined, 'Белоусовка');

  assert.equal(urls[0].searchParams.get('street'), 'Жамбыл көшесі');
  assert.equal(belousovka.length, 1);
  assert.equal(belousovka[0].street, 'Жамбыл көшесі');

  const oskemen = await geocoder.search('Гоголя', undefined, 'Өскемен');

  assert.ok(urls.slice(1).every(url => url.searchParams.get('street') === 'Гоголь көшесі'));
  assert.equal(oskemen.length, 1);
  assert.equal(oskemen[0].street, 'Гоголь көшесі');
});

test('temporary geocoder failures can be retried and do not poison the request queue', async () => {
  let attempts = 0;
  const geocoder = createGeocoder({ interval: 0, fetcher: async () => ({ ok: ++attempts > 1, json: async () => ({ features: [feature()] }) }) });
  await assert.rejects(geocoder.search('Юбилейная, Белоусовка'));
  assert.equal((await geocoder.search('Юбилейная, Белоусовка')).length, 1);
  assert.equal(attempts, 2);
});

test('settlement and city-only results retain a readable address without duplicating the city', () => {
  const place = photonPoint({ geometry:{coordinates:[82,50]}, properties:{osm_key:'place',name:'Belousovka'} });
  assert.equal(addressWithCity(place),'Belousovka');
  const cityOnly = photonPoint({ geometry:{coordinates:[82,50]}, properties:{city:'Белоусовка'} });
  assert.equal(cityOnly.address,'Белоусовка');assert.equal(addressWithCity(cityOnly),'Белоусовка');
  assert.equal(addressWithCity({address:'Жукова',city:'Белоусовка'}),'Жукова, Белоусовка');
});

test('queued requests do not consume their network timeout before they start', async () => {
  const started = [];
  const geocoder = createGeocoder({
    interval: 45,
    timeout: 30,
    fetcher: async () => {
      started.push(Date.now());
      if (started.length === 1) await new Promise(resolve => setTimeout(resolve, 10));
      return { ok: true, json: async () => ({ features: [feature()] }) };
    }
  });

  const [first, second] = await Promise.all([
    geocoder.search('first'),
    geocoder.search('second')
  ]);

  assert.equal(first.length, 1);
  assert.equal(second.length, 1, 'second request gets its full network timeout after queue wait');
  assert.equal(started.length, 2);
  assert.ok(started[1] - started[0] >= 40, 'second request waited for the shared rate-limit interval');
});

test('a stalled active request times out, is evicted and can be retried', async () => {
  let fail = true, calls = 0;
  const geocoder = createGeocoder({
    interval: 0,
    timeout: 30,
    fetcher: async () => {
      calls++;
      if (fail) return new Promise(() => {});
      return { ok: true, json: async () => ({ features: [feature()] }) };
    }
  });

  await assert.rejects(geocoder.search('retry-me'), /timed out/);
  fail = false;
  assert.equal((await geocoder.search('retry-me')).length, 1, 'expired cached promise is replaced');
  assert.equal(calls, 2);
});


test('house updates preserve entrance on the same street', () => {
  assert.equal(mergeHouseDetails('8, подъезд 2', '', true), '8, подъезд 2');
  assert.equal(mergeHouseDetails('8, подъезд 2', '10', true), '10, подъезд 2');
  assert.equal(mergeHouseDetails('подъезд 3', '10', true), '10, подъезд 3');
});

test('house details do not carry over to another street', () => {
  assert.equal(mergeHouseDetails('8, подъезд 2', '', false), '');
  assert.equal(mergeHouseDetails('8, подъезд 2', '10', false), '10');
});


test('manual address recognizes an exact known settlement and separates it from the selected city', () => {
  const cities = ['Белоусовка', 'Усть-Каменогорск', 'Глубокое', 'Прапорщиково'];
  const exact = resolveManualAddress('Глубокое', 'Белоусовка', cities);
  assert.deepEqual(exact, {
    status: 'matched', address: 'Глубокое', city: 'Глубокое',
    selectedCity: 'Белоусовка', requiresConfirmation: true
  });
  const suffix = resolveManualAddress('Киевская, Усть-Каменогорск', 'Белоусовка', cities);
  assert.equal(suffix.status, 'matched');
  assert.equal(suffix.address, 'Киевская');
  assert.equal(suffix.city, 'Усть-Каменогорск');
  assert.equal(suffix.requiresConfirmation, true);
  const prefix = resolveManualAddress('Өскемен, Киевская', 'Усть-Каменогорск', cities);
  assert.equal(prefix.address, 'Киевская');
  assert.equal(prefix.city, 'Усть-Каменогорск');
  assert.equal(prefix.requiresConfirmation, false);
});

test('manual address refuses to guess when multiple known settlements are entered', () => {
  const result = resolveManualAddress('Глубокое, Белоусовка', 'Белоусовка', ['Белоусовка', 'Глубокое']);
  assert.equal(result.status, 'ambiguous');
  assert.deepEqual(result.cities, ['Глубокое', 'Белоусовка']);
});

test('manual street names remain unchanged when they do not exactly match a known settlement', () => {
  const result = resolveManualAddress('Киевская', 'Усть-Каменогорск', ['Белоусовка', 'Усть-Каменогорск', 'Глубокое']);
  assert.deepEqual(result, { status: 'unchanged', address: 'Киевская', city: 'Усть-Каменогорск' });
});

test('manual address selection never keeps a rejected settlement mismatch', () => {
  const cities = ['Белоусовка', 'Усть-Каменогорск', 'Глубокое'];
  const mismatch = resolveManualAddress('Усть-Каменогорск', 'Белоусовка', cities);
  assert.equal(selectManualAddress(mismatch, false), null);
  assert.deepEqual(selectManualAddress(mismatch, true), { address: 'Усть-Каменогорск', city: 'Усть-Каменогорск' });
  const sameCity = resolveManualAddress('Өскемен', 'Усть-Каменогорск', cities);
  assert.deepEqual(selectManualAddress(sameCity, true), { address: 'Усть-Каменогорск', city: 'Усть-Каменогорск' });
  const street = resolveManualAddress('Киевская', 'Усть-Каменогорск', cities);
  assert.deepEqual(selectManualAddress(street, true), { address: 'Киевская', city: 'Усть-Каменогорск' });
  const ambiguous = resolveManualAddress('Глубокое, Белоусовка', 'Белоусовка', cities);
  assert.equal(selectManualAddress(ambiguous, true), null);
});
