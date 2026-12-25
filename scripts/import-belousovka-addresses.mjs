#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const BOUNDS = Object.freeze({ south: 50.101, west: 82.467, north: 50.150, east: 82.568 });
const normalize = value => String(value ?? "")
  .normalize("NFC")
  .toLocaleLowerCase("ru")
  .replace(/ё/g, "е")
  .replace(/[^a-zа-яәіңғүұқөһ0-9]+/giu, " ")
  .trim()
  .replace(/\s+/g, " ");

function coordinatesFor(element) {
  if (Number.isFinite(element.lat) && Number.isFinite(element.lon)) {
    return { lat: element.lat, lon: element.lon, coordinateSource: "node" };
  }
  if (Number.isFinite(element.center?.lat) && Number.isFinite(element.center?.lon)) {
    return { lat: element.center.lat, lon: element.center.lon, coordinateSource: "geometry-center" };
  }
  return null;
}

function distanceMeters(a, b) {
  const radians = value => value * Math.PI / 180;
  const lat1 = radians(a.lat);
  const lat2 = radians(b.lat);
  const dLat = lat2 - lat1;
  const dLon = radians(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

function groupAddressRecords(records) {
  const groups = new Map();
  for (const record of records) {
    if (!record.streetKey || !record.houseNumberKey) continue;
    const key = `${record.streetKey}|${record.houseNumberKey}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(record);
  }

  return [...groups.entries()].map(([key, candidates]) => {
    const distances = [];
    for (let i = 0; i < candidates.length; i++) {
      for (let j = i + 1; j < candidates.length; j++) {
        distances.push(distanceMeters(candidates[i], candidates[j]));
      }
    }
    return {
      key,
      street: candidates[0].street,
      streetKey: candidates[0].streetKey,
      houseNumber: candidates[0].houseNumber,
      houseNumberKey: candidates[0].houseNumberKey,
      candidateCount: candidates.length,
      maxCandidateDistanceMeters: distances.length ? Math.round(Math.max(...distances) * 10) / 10 : 0,
      requiresLocationChoice: candidates.length > 1,
      candidateIds: candidates.map(candidate => candidate.id)
    };
  }).sort((a, b) =>
    a.streetKey.localeCompare(b.streetKey, "ru") ||
    a.houseNumberKey.localeCompare(b.houseNumberKey, "ru")
  );
}

export function buildBelousovkaAddressCatalog(data) {
  if (!Array.isArray(data?.elements)) throw new Error("В исходном Overpass JSON отсутствует массив elements.");
  const records = [];
  const rejected = { missingHouseNumber: 0, missingCoordinates: 0, outsideBounds: 0, otherCity: 0 };

  for (const element of data.elements) {
    const tags = element.tags ?? {};
    const houseNumber = String(tags["addr:housenumber"] ?? "").trim();
    if (!houseNumber) { rejected.missingHouseNumber++; continue; }

    const city = String(tags["addr:city"] ?? "").trim();
    if (city && normalize(city) !== normalize("Белоусовка")) { rejected.otherCity++; continue; }

    const point = coordinatesFor(element);
    if (!point) { rejected.missingCoordinates++; continue; }
    if (point.lat < BOUNDS.south || point.lat > BOUNDS.north || point.lon < BOUNDS.west || point.lon > BOUNDS.east) {
      rejected.outsideBounds++;
      continue;
    }

    const street = String(tags["addr:street"] ?? "").trim();
    records.push({
      id: `${element.type}/${element.id}`,
      osmType: element.type,
      osmId: element.id,
      street,
      streetKey: normalize(street),
      houseNumber,
      houseNumberKey: normalize(houseNumber),
      city: city || null,
      postcode: String(tags["addr:postcode"] ?? "").trim() || null,
      lat: point.lat,
      lon: point.lon,
      coordinateSource: point.coordinateSource,
      building: String(tags.building ?? "").trim() || null,
      buildingLevels: String(tags["building:levels"] ?? "").trim() || null
    });
  }

  records.sort((a, b) =>
    a.streetKey.localeCompare(b.streetKey, "ru") ||
    a.houseNumberKey.localeCompare(b.houseNumberKey, "ru") ||
    a.id.localeCompare(b.id)
  );

  const addressGroups = groupAddressRecords(records);
  const duplicateAddressKeys = addressGroups
    .filter(group => group.candidateCount > 1)
    .map(group => ({ key: group.key, count: group.candidateCount }));
  const stats = {
    sourceElements: data.elements.length,
    addressRecords: records.length,
    withStreet: records.filter(item => item.street).length,
    withoutStreet: records.filter(item => !item.street).length,
    buildingRecords: records.filter(item => item.building).length,
    geometryCenters: records.filter(item => item.coordinateSource === "geometry-center").length,
    nodeCoordinates: records.filter(item => item.coordinateSource === "node").length,
    uniqueAddressKeys: addressGroups.length,
    duplicateAddressKeys: duplicateAddressKeys.length,
    rejected
  };

  return {
    source: "OpenStreetMap",
    attribution: "© OpenStreetMap contributors",
    license: "ODbL 1.0",
    sourceTimestamp: data.osm3s?.timestamp_osm_base ?? null,
    bounds: BOUNDS,
    stats,
    addressGroups,
    duplicateAddressKeys,
    records
  };
}

function main() {
  const input = process.argv[2];
  const output = process.argv[3];
  if (!input || !output) {
    console.error("Использование: node scripts/import-belousovka-addresses.mjs <overpass.json> <output.js>");
    process.exitCode = 2;
    return;
  }
  const source = JSON.parse(readFileSync(resolve(input), "utf8"));
  const catalog = buildBelousovkaAddressCatalog(source);
  const content = `// Generated from an Overpass OSM address extract. Do not edit by hand.\n// Attribution: ${catalog.attribution}; License: ${catalog.license}.\nexport const BELOUSOVKA_ADDRESS_HOUSES = Object.freeze(${JSON.stringify(catalog)});\n`;
  writeFileSync(resolve(output), content, "utf8");
  console.log(JSON.stringify(catalog.stats, null, 2));
  console.log(`Каталог записан: ${resolve(output)}`);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname)) main();
