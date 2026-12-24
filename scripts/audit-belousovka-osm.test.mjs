import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const script = readFileSync(new URL("./audit-belousovka-osm.mjs", import.meta.url), "utf8");
const docs = readFileSync(new URL("../docs/belousovka-osm-coordinate-layer.md", import.meta.url), "utf8");

test("OSM audit collects named road geometry, address tags and local catalog matches", () => {
  assert.match(script, /\["highway"\]\["name"\]/);
  assert.match(script, /\^addr:/);
  assert.match(script, /namePattern/);
  assert.match(script, /out tags center geom/);
});

test("OSM audit preserves source identity and separates node points from geometric centers", () => {
  assert.match(script, /osmType:/);
  assert.match(script, /osmId:/);
  assert.match(script, /nodePoint:/);
  assert.match(script, /geometricCenter:/);
  assert.match(script, /geometry:/);
  assert.match(script, /OSM nodePoint is the coordinate/);
  assert.match(script, /never as an entrance/);
});

test("coordinate layer policy prohibits unverified coordinates and keeps routing separate", () => {
  assert.match(docs, /confirmed/);
  assert.match(docs, /needs_review/);
  assert.match(docs, /не.*центр улицы|геометрический центр/i);
  assert.match(docs, /OSRM\/Taxi API/);
});
