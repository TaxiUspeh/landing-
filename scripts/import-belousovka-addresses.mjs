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

export function buildBelousovkaAddressCatalog(data) {
  if (!Array.isArray(data?.elements)) throw new Error("В исходном Overpass JSON отсутствует массив elements.");
  const records = [];
  const rejected = { missingHouseNumber: 0, missingCoordinates: 0, outsideBounds: 0, otherCity: 0 };
  const seen = new Map();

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
    const record = {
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
    };

    const key = `${record.streetKey}| ${record.houseNumberKey}`;
    seen.set(key, (seen.get(key) ?? 0) + 1);
    records.push(record);
  }

  records.sort((a, b) =>
    a.streetKey.localeCompare(b.streetKey, "ru") ||
    a.houseNumberKey.localeCompare(b.houseNumberKey, "ru") ||
    a.id.localeCompare(b.id)
  );

  const duplicateAddressKeys = [...seen.entries()].filter(([, count]) => count > 1).map(([key, count]) => ({ key, count }));
  const stats = {
    sourceElements: data.elements.length,
    addressRecords: records.length,
    withStreet: records.filter(item => item.street).length,
    withoutStreet: records.filter(item => !item.street).length,
    buildingRecords: records.filter(item => item.building).length,
    geometryCenters: records.filter(item => item.coordinateSource === "geometry-center").length,
    nodeCoordinates: records.filter(item => item.coordinateSource === "node").length,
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
