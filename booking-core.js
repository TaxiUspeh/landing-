import { STREET_ALIASES_KZ } from './data/street-aliases-kz.js';

export const BOOKING_SERVICES = [
  { id: 'taxi', label: 'Легковой', icon: 'taxi', form: 'taxi', online: true },
  { id: 'auction', label: 'Аукцион', icon: 'gavel', form: 'auction', online: true },
  { id: 'intercity', label: 'Межгород', icon: 'route', form: 'taxi', online: true },
  { id: 'delivery', label: 'Доставка', icon: 'box-open', form: 'delivery', online: true },
  { id: 'wagon', label: 'Универсал', icon: 'car-side', form: 'taxi', online: true, wish: 'Нужен универсал' },
  { id: 'minivan', label: 'Минивэн', icon: 'shuttle-van', form: 'taxi', online: true, wish: 'Нужен минивэн' },
  { id: 'cargo', label: 'Грузовой', icon: 'truck', form: 'cargo', online: true },
  { id: 'soberDriver', label: 'Трезвый водитель', icon: 'key', form: 'soberDriver', online: true },
  { id: 'assistance', label: 'Помощь на дороге', icon: 'tools', form: 'assistance', online: true },
  { id: 'preorder', label: 'Предварительный заказ', icon: 'calendar-alt', form: 'taxi', online: true }
];

const cityKey = value => String(value || '')
  .normalize('NFKC')
  .toLocaleLowerCase('ru')
  .replace(/ё/g, 'е')
  .replace(/[^a-zа-яәіңғүұқөһö0-9]+/giu, '');

export function normalizeCity(city = '') {
  const value = String(city).trim();
  const key = cityKey(value.replace(/^(пос[её]лок|п\.|город|г\.)\s+/iu, ''));

  const aliases = {
    'белоусовка': 'Белоусовка',
    'белoусовка': 'Белоусовка',
    'belousovka': 'Белоусовка',
    'belousovkavillage': 'Белоусовка',

    'өскемен': 'Усть-Каменогорск',
    'öskemen': 'Усть-Каменогорск',
    'оскемен': 'Усть-Каменогорск',
    'oskemen': 'Усть-Каменогорск',
    'oskemenq': 'Усть-Каменогорск',
    'ustkamenogorsk': 'Усть-Каменогорск',
    'усткаменогорск': 'Усть-Каменогорск',
    'устъкаменогорск': 'Усть-Каменогорск',
    'усткамен': 'Усть-Каменогорск',
    'устькамен': 'Усть-Каменогорск',
    'устькаменогор': 'Усть-Каменогорск',
    'каменогорск': 'Усть-Каменогорск',

    'семей': 'Семей',
    'семипалатинск': 'Семей',
    'semey': 'Семей',
    'semipalatinsk': 'Семей',

    'белокаменка': 'Белокаменка',
    'belokamenka': 'Белокаменка',
    'глубокое': 'Глубокое',
    'glubokoe': 'Глубокое',
    'glubokoye': 'Глубокое',
    'секисовка': 'Секисовка',
    'sekisovka': 'Секисовка',
    'уварово': 'Уварово',
    'uvarovo': 'Уварово',
    'прапорщиково': 'Прапорщиково',
    'praporshchikovo': 'Прапорщиково',
    'риддер': 'Риддер',
    'ridder': 'Риддер'
  };

  return aliases[key] || value;
}

function geocoderQueryVariants(query) {
  const original = String(query || '').trim();
  if (!original) return [];

  const variants = [original];
  const parts = original.split(',').map(part => part.trim());

  if (parts.length > 1) {
    const hasCountry = /^(казахстан|қазақстан)$/iu.test(parts[parts.length - 1]);
    const cityIndex = hasCountry ? parts.length - 2 : parts.length - 1;
    const cityValue = parts[cityIndex];
    const canonicalCity = normalizeCity(cityValue);

    if (canonicalCity !== cityValue) {
      const canonicalParts = [...parts];
      canonicalParts[cityIndex] = canonicalCity;
      variants.push(canonicalParts.join(', '));
    }

    if (canonicalCity === 'Усть-Каменогорск') {
      const kazakhParts = [...parts];
      kazakhParts[cityIndex] = 'Өскемен';
      if (hasCountry) {
        kazakhParts[kazakhParts.length - 1] = 'Қазақстан';
      } else {
        kazakhParts.push('Қазақстан');
      }
      variants.push(kazakhParts.join(', '));
    }
  } else {
    const canonical = normalizeCity(original);
    if (canonical !== original) variants.push(canonical);
  }

  return [...new Set(variants)];
}

export function photonPoint(feature) {
  const p = feature?.properties || {};
  const coordinates = feature?.geometry?.coordinates;
  if (!Array.isArray(coordinates) || coordinates.length < 2 || !coordinates.every(Number.isFinite)) return null;
  const [lon, lat] = coordinates;
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  const rawCity = String(p.city || p.town || p.village || p.locality || '').trim();
  const settlementName = p.osm_key === 'place' ? String(p.name || '').trim() : '';
  const city = normalizeCity(rawCity || settlementName);
  const displayCity = rawCity || settlementName || city;
  // A feature name is a street only when OSM identifies it as a road.
  // Names of schools, shops and other POIs must not become street names.
  const street = p.street || (p.osm_key === 'highway' ? p.name : '') || '';
  if (!street && !city) return null;
  const isSettlement = !p.housenumber && (!street || (p.osm_key === 'place' && !p.street));
  return { city, address: [street, p.housenumber].filter(Boolean).join(', ') || displayCity, street, house: p.housenumber || '', lat, lon, country: p.countrycode || '', isSettlement, context: [p.district, p.state].filter(Boolean).join(', ') };
}

export function parseHouseDetails(value = '') {
  const parts = value.trim().split(/\s*,?\s*(?:подъезд|под[ьъ]езд|под\.|п-д)\s*/iu);
  return { house: parts[0].replace(/^(?:дом|д\.)\s*/iu, '').replace(/[,\s]+$/u, ''), entrance: parts.slice(1).join(' ').trim() };
}

// Обновляет дом, сохраняя подъезд при повторном выборе той же улицы.
export function mergeHouseDetails(currentDetails = '', nextHouse = '', sameStreet = false) {
  const current = parseHouseDetails(String(currentDetails || ''));
  const house = String(nextHouse || '').trim();

  if (!sameStreet) return house;

  return [
    house || current.house,
    current.entrance ? `подъезд ${current.entrance}` : ''
  ].filter(Boolean).join(', ');
}

export function completeAddress(point, details = '') {
  return [point.address, details].filter(Boolean).join(', ');
}

export function addressWithCity(point, details = '') {
  const address = completeAddress(point, details);
  if (normalizeCity(address).toLowerCase() === normalizeCity(point.city || '').toLowerCase()) return address;
  return address ? [address, point.city].filter(Boolean).join(', ') : '';
}

export function serviceWishes(note, service) {
  return [service.wish, note.trim()].filter(Boolean).join('. ').slice(0, 500);
}

// Only geography is sent to Photon; passenger contacts, entrance and notes stay out of requests.
// Requests are serialized, deduplicated and kept in memory for this page session.
function normalizeStreetAliasKey(value) {
  return String(value || '')
    .normalize('NFKC')
    .toLocaleLowerCase('ru')
    .replace(/ё/g, 'е')
    .replace(/(?:^|\s)(?:улица|ул\.?|көше|көшесі|проспект|пр-т|переулок|пер\.?)(?=\s|$)/giu, ' ')
    .replace(/\d+[а-яa-z]?/giu, ' ')
    .replace(/[^a-zа-яәіңғүұқөһ]+/giu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function resolveStreetAlias(query, selectedCity) {
  const firstPart = String(query || '').split(',')[0].trim();
  const normalized = normalizeStreetAliasKey(firstPart);
  if (!normalized || !selectedCity) return null;

  const selectedKey = cityKey(normalizeCity(selectedCity));

  for (const entry of STREET_ALIASES_KZ) {
    if (cityKey(normalizeCity(entry.city)) !== selectedKey) continue;

    const matched = entry.aliases.some(alias => {
      const key = normalizeStreetAliasKey(alias);
      return key && (
        key === normalized ||
        key.startsWith(normalized) ||
        normalized.startsWith(key)
      );
    });

    if (matched) return entry;
  }

  return null;
}

export function createGeocoder({ fetcher = globalThis.fetch, baseUrl = 'https://photon.komoot.io', interval = 1100, timeout = 8000 } = {}) {
  const cache = new Map();
  let tail = Promise.resolve();
  let lastRequest = 0;

  function request(path, params, { timeoutMs = timeout, cacheTtlMs = 5 * 60 * 1000, signal } = {}) {
    const searchParams = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (Array.isArray(value)) {
        for (const item of value) searchParams.append(key, String(item));
      } else {
        searchParams.set(key, String(value));
      }
    }
    const url = `${baseUrl}${path}?${searchParams}`;
    const cached = cache.get(url);
    if (cached && cached.expiresAt === Infinity && cached.signal?.aborted) cache.delete(url);
    else if (cached && (cached.expiresAt === Infinity || cached.expiresAt > Date.now())) return cached.promise;
    else if (cached) cache.delete(url);

    const controller = new AbortController();
    let timer;

    const work = tail.catch(() => {}).then(async () => {
      if (signal?.aborted) throw new Error('Address lookup cancelled before queue');
      const delay = interval - (Date.now() - lastRequest);
      if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay));
      if (signal?.aborted) throw new Error('Address lookup cancelled in queue');
      if (controller.signal.aborted) throw new Error('Address lookup expired in queue');

      lastRequest = Date.now();
      // Start the network deadline only after the request reaches the front
      // of the rate-limited queue. Queue waiting is not server response time.
      const expiration = new Promise((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error('Address lookup timed out'));
        }, timeoutMs);
      });
      const response = await Promise.race([
        fetcher(url, { signal: controller.signal }),
        expiration
      ]);
      if (!response.ok) throw new Error('Address service unavailable');

      const body = await response.json();
      return (body.features || []).map(photonPoint).filter(Boolean);
    });

    const promise = work.then(points => {
      // Keep successful results briefly, but never pin an empty response for the
      // whole page session: Photon may recover on the next attempt.
      if (points.length) {
        cache.set(url, { promise: Promise.resolve(points), expiresAt: Date.now() + cacheTtlMs });
      } else {
        cache.delete(url);
      }
      return points;
    }).catch(error => {
      cache.delete(url);
      throw error;
    }).finally(() => clearTimeout(timer));

    cache.set(url, { promise, expiresAt: Infinity, signal });
    tail = promise;
    if (cache.size > 120) cache.delete(cache.keys().next().value);
    return promise;
  }

  return {
    search: async (query, center = { lat: 50.132, lon: 82.533 }, selectedCity = '', { signal } = {}) => {
      let batches;
      let alias = null;

      if (selectedCity) {
        const canonicalCity = normalizeCity(selectedCity);
        alias = resolveStreetAlias(query, canonicalCity);

        const streetQuery = alias
          ? alias.canonical
          : String(query || '').trim();

        const cityVariants = canonicalCity === 'Усть-Каменогорск'
          ? ['Өскемен', 'Усть-Каменогорск']
          : [canonicalCity];

        batches = await Promise.all([...new Set(cityVariants)].map(city =>
          request('/structured', {
            city,
            street: streetQuery,
            countrycode: 'KZ',
            limit: '8'
          }, { signal })
        ));
      } else {
        const variants = geocoderQueryVariants(query);
        batches = await Promise.all(variants.map(q => request('/api/', {
          q,
          limit: '8',
          lat: String(center.lat),
          lon: String(center.lon)
        }, { signal })));
      }

      const seen = new Set();
      const merged = [];

      for (const rawPoint of batches.flat()) {
        // Structured Photon results are already scoped to this locality.
        // Preserve that locality when Photon omits the redundant city field.
        const point = selectedCity && !rawPoint.city
          ? { ...rawPoint, city: normalizeCity(selectedCity) }
          : rawPoint;

        // Для известного альтернативного названия оставляем только
        // реальные совпадения по названию улицы, а не соседние улицы.
        if (alias) {
          const allowedNames = [alias.canonical, ...alias.aliases]
            .map(normalizeStreetAliasKey)
            .filter(Boolean);

          if (!allowedNames.includes(normalizeStreetAliasKey(point.street))) {
            continue;
          }
        }

        const key = `${point.lat.toFixed(6)},${point.lon.toFixed(6)}`;
        if (!seen.has(key)) {
          seen.add(key);
          merged.push(point);
        }
      }

      return merged.slice(0, 16);
    },

    reverse: async (lat, lon) => {
      const params = {
        lat: String(lat),
        lon: String(lon),
        // Keep several candidates: the closest object may be a POI or settlement.
        limit: '5',
        lang: 'ru'
      };
      // The UI gives reverse lookup 15 seconds. Three sequential Photon attempts
      // (general, street, locality/city) must fit inside that budget with queue gaps.
      const reverseTimeout = Math.min(timeout, 4000);
      const reverseCacheTtl = 60 * 1000;
      let points = [];
      let primaryFailed = false;
      try {
        points = await request('/reverse', params, {
          timeoutMs: reverseTimeout,
          cacheTtlMs: reverseCacheTtl
        });
      } catch {
        primaryFailed = true;
      }

      // Try the street layer when the general response has no street or failed.
      if (primaryFailed || !points.some(point => point.street)) {
        try {
          const streetPoints = await request('/reverse', { ...params, layer: 'street' }, {
            timeoutMs: reverseTimeout,
            cacheTtlMs: reverseCacheTtl
          });
          const knownCity = points.find(point => point.city)?.city || '';
          points = [...points, ...streetPoints.map(point =>
            point.city || !knownCity ? point : { ...point, city: knownCity }
          )];
        } catch {
          // Keep any general candidates already received; coordinates remain authoritative.
        }
      }

      // Photon may return a road without its parent settlement. Resolve the
      // locality separately, then attach only the verified settlement name.
      if (!points.some(point => point.city)) {
        try {
          const localityPoints = await request('/reverse', {
            ...params,
            layer: ['city', 'locality']
          }, {
            timeoutMs: reverseTimeout,
            cacheTtlMs: reverseCacheTtl
          });
          const knownCity = localityPoints.find(point => point.city)?.city || '';
          points = [
            ...points.map(point => point.city || !knownCity ? point : { ...point, city: knownCity }),
            ...localityPoints
          ];
        } catch {
          // Address candidates remain usable even if locality lookup is unavailable.
        }
      }

      const unique = new Map();
      for (const point of points) {
        const key = `${point.street || point.address}| ${point.house}| ${point.city}`;
        if (!unique.has(key)) unique.set(key, point);
      }
      const score = point => (point.street ? 100 : 0)
        + (point.house ? 20 : 0)
        + (point.city ? 10 : 0)
        - (point.isSettlement ? 30 : 0);
      const ranked = [...unique.values()].sort((a, b) => score(b) - score(a));
      return ranked;
    }
  };
}
