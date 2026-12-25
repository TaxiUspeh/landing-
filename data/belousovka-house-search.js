/**
 * Build a confirmed endpoint from a selected OSM house candidate and the map
 * center explicitly confirmed by the customer. The OSM coordinate is only a
 * starting hint; the returned lat/lon are the customer-confirmed coordinates.
 */
export function createBelousovkaHousePoint(selection, coordinates) {
  const lat = Number(coordinates?.lat);
  const lon = Number(coordinates?.lon);
  if (!selection?.street || !selection?.houseNumber || !selection?.id
    || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;

  return {
    address: `${selection.street}, ${selection.houseNumber}`,
    city: "Белоусовка",
    street: selection.street,
    house: selection.houseNumber,
    lat,
    lon,
    osmHouseObjectId: selection.id,
    osmCoordinateSource: selection.coordinateSource || "unknown",
    coordinateConfirmedByCustomer: true
  };
}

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

/**
 * Find Belousovka house-address groups from a street + house query.
 * Returns every OSM candidate; duplicate address groups are never collapsed.
 * Coordinates are descriptive building/address locations, not confirmed pickup points.
 */
export function findBelousovkaHouseSuggestions(query, catalog = BELOUSOVKA_ADDRESS_HOUSES, limit = 12) {
  const raw = String(query ?? "").trim();
  if (!raw) return [];
  const match = raw.match(/(?:^|[\s,]+)(\d+[a-zа-яё]?(?:[/-]\d+[a-zа-яё]?)?)$/iu);
  if (!match) return [];

  const typedHouse = normalizeHouse(match[1]);
  const typedStreet = normalizeStreet(raw.slice(0, match.index).replace(/[\s,]+$/u, ""));
  if (typedStreet.length < 2 || !typedHouse) return [];

  const groups = catalog.addressGroups.filter(group => {
    const street = normalizeStreet(group.street);
    const house = normalizeHouse(group.houseNumber);
    return street.startsWith(typedStreet) && house.startsWith(typedHouse);
  });

  return groups.slice(0, Math.max(0, limit)).map(group => ({
    key: group.key,
    street: group.street,
    houseNumber: group.houseNumber,
    candidateCount: group.candidateCount,
    requiresLocationChoice: group.requiresLocationChoice,
    candidates: group.candidateIds.map(id => {
      const record = catalog.records.find(item => item.id === id);
      return record ? {
        id: record.id,
        lat: record.lat,
        lon: record.lon,
        coordinateSource: record.coordinateSource,
        building: record.building,
        buildingLevels: record.buildingLevels
      } : null;
    }).filter(Boolean)
  }));
}

export function isBelousovkaHouseQuery(query) {
  return findBelousovkaHouseSuggestions(query, BELOUSOVKA_ADDRESS_HOUSES, 1).length > 0;
}
