import test from "node:test";
import assert from "node:assert/strict";
import { findBelousovkaHouseSuggestions, findNearestBelousovkaHouse, parseBelousovkaHouseQuery } from "../data/belousovka-house-search.js";
import { createBelousovkaHousePoint } from "../data/belousovka-house-point.js";

test("parses Belousovka house numbers with or without spaces and punctuation", () => {
  for (const input of ["Юбилейная12", "Юбилейная улица12", "Юбилейная көшесі12", "Юбилейная 12", "Юбилейная,12", "Юбилейная, 12"]) {
    const parsed = parseBelousovkaHouseQuery(input);
    assert.equal(parsed?.houseNumber, "12", input);
    assert.equal(findBelousovkaHouseSuggestions(input).length, 1, input);
    assert.equal(findBelousovkaHouseSuggestions(input)[0].houseNumber, "12", input);
  }
  assert.equal(parseBelousovkaHouseQuery("Юбилейная"), null, "street-only input is not treated as a house");
  assert.equal(parseBelousovkaHouseQuery("Юбилейная12")?.query, "Юбилейная көшесі, 12");
});

test("finds a house by Russian street spelling without the OSM Kazakh suffix", () => {
  const results = findBelousovkaHouseSuggestions("Центральная, 15");
  assert.equal(results.length, 1);
  assert.equal(results[0].candidateCount, 2);
  assert.deepEqual(results[0].candidates.map(item => item.id), ["way/630983876", "way/635471681"]);
});

test("preserves all six OSM objects for Yubileynaya 12", () => {
  const results = findBelousovkaHouseSuggestions("Юбилейная улица 12");
  assert.equal(results.length, 1);
  assert.equal(results[0].candidateCount, 6);
  assert.equal(results[0].candidates.length, 6);
  assert.equal(results[0].primaryCandidate.building, "apartments");
  assert.equal(results[0].primaryCandidate.coordinateSource, "geometry-center");
  assert.deepEqual(
    [results[0].primaryCandidate.lat, results[0].primaryCandidate.lon],
    [50.1358496, 82.5310669],
    "one building coordinate is selected for routing while all six OSM records remain in the catalog"
  );
});

test("supports partial house number input without choosing a candidate", () => {
  const results = findBelousovkaHouseSuggestions("Центральная 1");
  assert.ok(results.some(item => item.houseNumber === "15"));
  assert.ok(results.some(item => item.houseNumber === "17"));
  assert.ok(results.some(item => item.houseNumber === "19"));
  assert.ok(results.every(item => item.candidates.length === item.candidateCount));
});

test("returns no house suggestions for a street-only query", () => {
  assert.deepEqual(findBelousovkaHouseSuggestions("Центральная"), []);
});

test("finds Promyshlennaya house 5 after the street suggestion is refined with a number", () => {
  const results = findBelousovkaHouseSuggestions("Промышленная улица, 5");
  assert.equal(results.length, 1);
  assert.equal(results[0].street, "Промышленная көшесі");
  assert.equal(results[0].houseNumber, "5");
  assert.ok(results[0].candidates.some(item => item.id === "way/631863642"));
});

test("creates a route endpoint only from a customer-confirmed map point and preserves the house label", () => {
  const point = createBelousovkaHousePoint({
    street: "Юбилейная көшесі",
    houseNumber: "12",
    id: "way/635000001",
    coordinateSource: "geometry-center"
  }, { lat: 50.1305, lon: 82.5195 });

  assert.equal(point.address, "Юбилейная көшесі, 12");
  assert.equal(point.city, "Белоусовка");
  assert.equal(point.street, "Юбилейная көшесі");
  assert.equal(point.house, "12");
  assert.deepEqual([point.lat, point.lon], [50.1305, 82.5195]);
  assert.equal(point.osmHouseObjectId, "way/635000001");
  assert.equal(point.osmCoordinateSource, "geometry-center");
  assert.equal(point.coordinateConfirmedByCustomer, true);
});

test("does not create a house endpoint without a valid selected object or confirmed coordinates", () => {
  assert.equal(createBelousovkaHousePoint(null, { lat: 50.1, lon: 82.5 }), null);
  assert.equal(createBelousovkaHousePoint({
    street: "Юбилейная", houseNumber: "12", id: "way/1"
  }, { lat: NaN, lon: 82.5 }), null);
});


test("finds the nearest local street address for reverse geocoding", () => {
  const record = { lat: 50.13288, lon: 82.5321, street: "Центральная көшесі", houseNumber: "15", id: "fixture-local" };
  const catalog = { records: [record] };
  const nearest = findNearestBelousovkaHouse(record.lat, record.lon, 650, catalog);
  assert.equal(nearest.id, record.id);
  assert.equal(nearest.street, record.street);
  assert.equal(nearest.distanceMeters, 0);
});
