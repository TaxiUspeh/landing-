import { BELOUSOVKA_ADDRESS_HOUSES } from "./belousovka-address-houses.generated.js";

function normalizeStreet(value) {
  return String(value ?? "")
    .normalize("NFKC")
    .toLocaleLowerCase("ru")
    .replace(/ё/g, "е")
    .replace(/(?:^|\s)(?:улица|ул\.?|көше|көшесі)\s*/giu, " ")
    .replace(/[^a-zа-яәіңғүұқөһ0-9]+/giu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function normalizeHouse(value) {
  return String(value ?? "").normalize("NFKC").toLocaleLowerCase("ru").replace(/ё/g, "е").replace(/\s+/g, "");
}

function compactStreet(value) {
  return String(value ?? "").normalize("NFKC").toLocaleLowerCase("ru").replace(/ё/g, "е")
    .replace(/\s*(?:улица|ул\.?|көшесі|көше)(?=\s*\d*$)\s*/iu, "")
    .replace(/[^a-zа-яәіңғүұқөһ0-9]+/giu, "");
}

/** Split a known local street from a trailing house number, with or without separators. */
export function parseBelousovkaHouseQuery(query, catalog = BELOUSOVKA_ADDRESS_HOUSES) {
  const raw = String(query ?? "").trim();
  if (!raw) return null;
  const separated = raw.match(/(?:^|[\s,]+)(\d+[a-zа-яё]?(?:[/-]\d+[a-zа-яё]?)?)$/iu);
  if (separated) {
    const streetQuery = raw.slice(0, separated.index).replace(/[\s,]+$/u, "").trim();
    return streetQuery ? { streetQuery, houseNumber: separated[1], query: streetQuery + ", " + separated[1] } : null;
  }
  const compact = compactStreet(raw);
  if (!compact) return null;
  const streets = [...new Set((catalog.addressGroups || []).map(group => group.street))]
    .sort((a, b) => compactStreet(b).length - compactStreet(a).length);
  for (const street of streets) {
    const prefix = compactStreet(street);
    if (prefix.length < 2 || !compact.startsWith(prefix)) continue;
    const suffix = compact.slice(prefix.length);
    if (!/^\d+[a-zа-яё]?(?:[/-]\d+[a-zа-яё]?)?$/iu.test(suffix)) continue;
    return { streetQuery: street, houseNumber: suffix, query: street + ", " + suffix };
  }
  return null;
}

/**
 * Find Belousovka house-address groups from a street + house query.
 * Returns every OSM candidate; duplicate address groups are never collapsed.
 * Coordinates are descriptive building/address locations, not confirmed pickup points.
 */
export function findBelousovkaHouseSuggestions(query, catalog = BELOUSOVKA_ADDRESS_HOUSES, limit = 12) {
  const parsed = parseBelousovkaHouseQuery(query, catalog);
  if (!parsed) return [];

  const typedHouse = normalizeHouse(parsed.houseNumber);
  const typedStreet = normalizeStreet(parsed.streetQuery);
  if (typedStreet.length < 2 || !typedHouse) return [];

  const groups = catalog.addressGroups.filter(group => {
    const street = normalizeStreet(group.street);
    const house = normalizeHouse(group.houseNumber);
    return street.startsWith(typedStreet) && house.startsWith(typedHouse);
  });

  return groups.slice(0, Math.max(0, limit)).map(group => {
    const candidates = group.candidateIds.map(id => {
      const record = catalog.records.find(item => item.id === id);
      return record ? {
        id: record.id,
        lat: record.lat,
        lon: record.lon,
        coordinateSource: record.coordinateSource,
        building: record.building,
        buildingLevels: record.buildingLevels
      } : null;
    }).filter(Boolean);
    // Several OSM records can describe organizations or address points in one
    // building. Keep every source record, but use one building coordinate for
    // routing and never ask the customer to choose between duplicate records.
    const primaryCandidate = candidates.find(item => item.building)
      || candidates.find(item => item.coordinateSource === "geometry-center")
      || candidates[0]
      || null;
    return {
      key: group.key,
      street: group.street,
      houseNumber: group.houseNumber,
      candidateCount: group.candidateCount,
      requiresLocationChoice: false,
      primaryCandidate,
      candidates
    };
  });
}

/** Return the nearest address record for rough local reverse geocoding. */
export function findNearestBelousovkaHouse(lat, lon, maxDistanceMeters = 650, catalog = BELOUSOVKA_ADDRESS_HOUSES) {
  const latitude = Number(lat), longitude = Number(lon);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  const meters = record => {
    const rad = Math.PI / 180;
    const dLat = (record.lat - latitude) * rad;
    const dLon = (record.lon - longitude) * rad;
    const x = dLon * Math.cos((record.lat + latitude) * rad / 2);
    return 6371000 * Math.hypot(dLat, x);
  };
  let nearest = null, nearestDistance = Infinity;
  for (const record of catalog.records) {
    if (!record.street || !Number.isFinite(record.lat) || !Number.isFinite(record.lon)) continue;
    const distance = meters(record);
    if (distance < nearestDistance) { nearest = record; nearestDistance = distance; }
  }
  return nearest && nearestDistance <= maxDistanceMeters
    ? { street: nearest.street, houseNumber: nearest.houseNumber, id: nearest.id, distanceMeters: Math.round(nearestDistance) }
    : null;
}

export function isBelousovkaHouseQuery(query) {
  return findBelousovkaHouseSuggestions(query, BELOUSOVKA_ADDRESS_HOUSES, 1).length > 0;
}
