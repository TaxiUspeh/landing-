import test from "node:test";
import assert from "node:assert/strict";
import { findBelousovkaHouseSuggestions } from "../data/belousovka-house-search.js";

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
