import test from "node:test";
import assert from "node:assert/strict";
import { buildBelousovkaAddressCatalog } from "../scripts/import-belousovka-addresses.mjs";

const fixture = {
  osm3s: { timestamp_osm_base: "2026-12-23T04:44:35Z" },
  elements: [
    { type: "way", id: 635471473, center: { lat: 50.119875, lon: 82.4890309 }, tags: {
      "addr:city": "Белоусовка", "addr:country": "KZ", "addr:housenumber": "119",
      "addr:postcode": "070503", "addr:street": "Тоқтаров көшесі", building: "yes", "building:levels": "1"
    }},
    { type: "way", id: 635471476, center: { lat: 50.1197989, lon: 82.4886654 }, tags: {
      "addr:city": "Белоусовка", "addr:housenumber": "119а", "addr:street": "Тоқтаров көшесі", building: "yes"
    }},
    { type: "node", id: 10, lat: 50.12, lon: 82.49, tags: {
      "addr:housenumber": "7", "addr:street": "Промышленная көшесі"
    }},
    { type: "way", id: 11, center: { lat: 50.12, lon: 82.49 }, tags: {
      "addr:city": "Павлодар", "addr:housenumber": "4", "addr:street": "Ленина"
    }},
    { type: "way", id: 12, center: { lat: 50.2, lon: 82.49 }, tags: {
      "addr:housenumber": "8", "addr:street": "Ленина"
    }},
    { type: "way", id: 13, tags: { "addr:housenumber": "9", "addr:street": "Ленина" }}
  ]
};

test("imports OSM address records and preserves house identity and geometry-center semantics", () => {
  const catalog = buildBelousovkaAddressCatalog(fixture);
  assert.equal(catalog.stats.sourceElements, 6);
  assert.equal(catalog.stats.addressRecords, 3);
  assert.equal(catalog.stats.withStreet, 3);
  assert.equal(catalog.stats.geometryCenters, 2);
  assert.equal(catalog.stats.nodeCoordinates, 1);
  assert.equal(catalog.stats.uniqueAddressKeys, 3);
  assert.equal(catalog.stats.rejected.otherCity, 1);
  assert.equal(catalog.stats.rejected.outsideBounds, 1);
  assert.equal(catalog.stats.rejected.missingCoordinates, 1);
  const house119 = catalog.records.find(item => item.osmId === 635471473);
  const house119a = catalog.records.find(item => item.osmId === 635471476);
  assert.equal(house119.houseNumber, "119");
  assert.equal(house119a.houseNumber, "119а");
  assert.equal(house119.coordinateSource, "geometry-center");
  assert.equal(house119.streetKey, "тоқтаров көшесі");
  assert.equal(house119.lat, 50.119875);
  assert.equal(catalog.attribution, "© OpenStreetMap contributors");
  assert.equal(catalog.license, "ODbL 1.0");
});

test("groups duplicate address labels but retains all candidate buildings and measures spread", () => {
  const data = structuredClone(fixture);
  data.elements.push({
    type: "way", id: 14, center: { lat: 50.121, lon: 82.491 },
    tags: { "addr:housenumber": "119", "addr:street": "Тоқтаров көшесі", building: "yes" }
  });
  const catalog = buildBelousovkaAddressCatalog(data);
  const group = catalog.addressGroups.find(item => item.key === "тоқтаров көшесі|119");
  assert.equal(catalog.stats.duplicateAddressKeys, 1);
  assert.equal(group.candidateCount, 2);
  assert.deepEqual(group.candidateIds, ["way/635471473", "way/14"]);
  assert.equal(group.requiresLocationChoice, true);
  assert.ok(group.maxCandidateDistanceMeters > 100);
  assert.equal(catalog.records.filter(item => item.houseNumber === "119").length, 2);
});

test("does not create searchable address groups for records without a street", () => {
  const data = structuredClone(fixture);
  data.elements.push({
    type: "node", id: 15, lat: 50.121, lon: 82.491,
    tags: { "addr:housenumber": "6" }
  });
  const catalog = buildBelousovkaAddressCatalog(data);
  assert.equal(catalog.records.some(item => item.osmId === 15), true);
  assert.equal(catalog.addressGroups.some(item => item.houseNumber === "6"), false);
});
