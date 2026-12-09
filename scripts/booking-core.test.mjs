import test from 'node:test';
import assert from 'node:assert/strict';
import { BOOKING_SERVICES, photonPoint, parseHouseDetails, mergeHouseDetails, normalizeCity, serviceWishes, createGeocoder, addressWithCity } from '../booking-core.js';

const feature = (city = 'Белоусовка', street = 'Юбилейная улица') => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [82.533, 50.132] }, properties: { city, street, housenumber: '8', countrycode: 'KZ' } });

test('origin keeps the settlement, street and house separate; settlements cannot silently become streets', () => {
  const point = photonPoint(feature());
  assert.equal(point.city, 'Белоусовка'); assert.equal(point.address, 'Юбилейная улица, 8');
  assert.equal(point.street, 'Юбилейная улица'); assert.equal(point.house, '8');
  assert.equal(photonPoint({ geometry: { coordinates: [82, 50] }, properties: { osm_key: 'place', name: 'Белоусовка' } }).isSettlement, true);
  assert.equal(photonPoint({ geometry: { coordinates: ['82', 50] } }), null);
  assert.equal(photonPoint({ geometry: { coordinates: [82, 190] } }), null);
});

test('Photon limit=1 shop and building features retain street and house details', () => {
  const shop = photonPoint({
    geometry: { type: 'Point', coordinates: [82.5347364, 50.1356742] },
    properties: {
      osm_key: 'shop', osm_value: 'convenience', type: 'house',
      name: 'Луч', street: 'Пролетарская көшесі', city: 'Belousovka',
      countrycode: 'KZ'
    }
  });
  const school = photonPoint({
    geometry: { type: 'Point', coordinates: [82.5395875, 50.134926] },
    properties: {
      osm_key: 'building', osm_value: 'school', type: 'house',
      housenumber: '20', name: 'Школа ГРП',
      street: 'Горький көшесі', city: 'Belousovka',
      countrycode: 'KZ'
    }
  });

  assert.equal(shop.address, 'Пролетарская көшесі');
  assert.equal(shop.city, 'Белоусовка');
  assert.equal(school.address, 'Горький көшесі, 20');
  assert.equal(school.house, '20');
  assert.equal(school.city, 'Белоусовка');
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

test('transient Photon 502 is retried once and returns the address', async () => {
  let attempts = 0;
  const geocoder = createGeocoder({
    interval: 0,
    fetcher: async () => {
      attempts++;
      if (attempts === 1) return { ok: false, status: 502 };
      return { ok: true, json: async () => ({ features: [feature()] }) };
    }
  });

  const results = await geocoder.search('Юбилейная, Белоусовка');
  assert.equal(results.length, 1);
  assert.equal(results[0].address, 'Юбилейная улица, 8');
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
  assert.equal(calls, 3, 'the first call makes one bounded retry before the next call succeeds');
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

test('Photon reverse fixtures for the two reported Belousovka points preserve street names from POI/building features', async () => {
  const fixtures = [
    {
      lat: 50.13558,
      lon: 82.53429,
      feature: {
        type: 'Feature',
        properties: {
          osm_key: 'shop', osm_value: 'convenience', type: 'house',
          name: 'Луч', street: 'Пролетарская көшесі', city: 'Belousovka',
          country: 'Kazakhstan', countrycode: 'KZ'
        },
        geometry: { type: 'Point', coordinates: [82.5347364, 50.1356742] }
      },
      expectedStreet: 'Пролетарская көшесі'
    },
    {
      lat: 50.13473,
      lon: 82.53966,
      feature: {
        type: 'Feature',
        properties: {
          osm_key: 'building', osm_value: 'school', type: 'house',
          housenumber: '20', name: 'Школа ГРП', street: 'Горький көшесі',
          city: 'Belousovka', country: 'Kazakhstan', countrycode: 'KZ'
        },
        geometry: { type: 'Point', coordinates: [82.5395875, 50.134926] }
      },
      expectedStreet: 'Горький көшесі'
    }
  ];

  for (const fixture of fixtures) {
    let requestedUrl;
    const geocoder = createGeocoder({
      interval: 0,
      fetcher: async url => {
        requestedUrl = new URL(url);
        return { ok: true, json: async () => ({ features: [fixture.feature] }) };
      }
    });

    const [point] = await geocoder.reverse(fixture.lat, fixture.lon);
    assert.equal(requestedUrl.pathname, '/reverse');
    assert.equal(requestedUrl.searchParams.get('lat'), String(fixture.lat));
    assert.equal(requestedUrl.searchParams.get('lon'), String(fixture.lon));
    assert.equal(requestedUrl.searchParams.get('limit'), '1');
    assert.equal(point.street, fixture.expectedStreet);
    assert.equal(point.address, fixture.expectedStreet + (fixture.feature.properties.housenumber ? ', 20' : ''));
    assert.equal(point.city, 'Белоусовка');
  }
});

