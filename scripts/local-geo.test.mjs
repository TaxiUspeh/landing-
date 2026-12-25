import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  BELOUSOVKA_LOCAL_GEO,
  findBelousovkaGeoSuggestions,
  findGeoAnchorsForCatalogEntry,
  isBelousovkaGeoCoordinate
} from "../data/local-geo.js";
import { BELOUSOVKA_ADDRESS_CATALOG } from "../data/belousovka-catalog.js";

const anchors = BELOUSOVKA_LOCAL_GEO.anchors;
const normalize = value => String(value).toLocaleLowerCase("ru").replace(/ё/g, "е").replace(/[^a-zа-яәіңғүұқөһ0-9]+/giu, " ").trim().replace(/\s+/g, " ");

test("OSM local geo layer contains the complete supplied anchor groups", () => {
  assert.equal(anchors.filter(item => item.type === "street").length, 85);
  assert.equal(anchors.filter(item => item.type === "stop").length, 1);
  assert.equal(anchors.filter(item => item.type === "place").length, 78);
  assert.equal(anchors.length, 164);
  assert.equal(BELOUSOVKA_LOCAL_GEO.source, "OpenStreetMap");
  assert.match(BELOUSOVKA_LOCAL_GEO.attribution, /OpenStreetMap contributors/);
  assert.equal(BELOUSOVKA_LOCAL_GEO.license, "ODbL 1.0");
});

test("every anchor preserves a finite coordinate inside the supplied extract bounds", () => {
  for (const anchor of anchors) {
    assert.ok(Number.isFinite(anchor.lat), anchor.name);
    assert.ok(Number.isFinite(anchor.lon), anchor.name);
    assert.ok(isBelousovkaGeoCoordinate(anchor.lat, anchor.lon), anchor.name);
    assert.deepEqual(anchor.aliases, []);
  }
  assert.deepEqual(
    [anchors.find(item => item.name === "Алтайская улица").lat, anchors.find(item => item.name === "Алтайская улица").lon],
    [50.13992, 82.50974]
  );
  assert.deepEqual(
    [anchors.find(item => item.name === "Тереховка").lat, anchors.find(item => item.name === "Тереховка").lon],
    [50.11945, 82.48141]
  );
});

test("streets and lanes retain their source wording without automatic typo correction", () => {
  const lanes = anchors.filter(item => item.type === "street" && item.roadKind === "lane");
  assert.deepEqual(lanes.map(item => item.name), [
    "Зелёный переулок",
    "Казахстанский переулок",
    "Новый переулок",
    "Рудный переулок",
    "Степной переулок",
    "Фабричный переулок"
  ]);
  assert.ok(anchors.some(item => item.name === "Советсткая улица"));
  assert.equal(anchors.some(item => item.name === "Советская улица"), false);
});

test("same-name duplicates are absent; nearby distinct POIs remain separate", () => {
  const keys = anchors.map(item => `${item.type}:${normalize(item.name)}`);
  assert.equal(new Set(keys).size, keys.length);
  const coordinateKeys = anchors.map(item => `${item.lat},${item.lon}`);
  assert.equal(new Set(coordinateKeys).size, coordinateKeys.length);
  assert.ok(anchors.some(item => item.name === "Врачебная амбулатория"));
  assert.ok(anchors.some(item => item.name === "Врачебная амбулатория №1"));
  assert.ok(anchors.some(item => item.name === "СПТУ"));
  assert.ok(anchors.some(item => item.name === "Управление"));
  assert.ok(anchors.some(item => item.name === "Учебный корпус"));
  const sptu = anchors.find(item => item.name === "СПТУ");
  const office = anchors.find(item => item.name === "Управление");
  assert.equal(sptu.lat, office.lat);
  assert.notEqual(sptu.lon, office.lon);
});

test("local search returns source anchors and catalog compatibility uses exact names only", () => {
  assert.equal(findBelousovkaGeoSuggestions("маяков")[0].name, "улица Маяковского");
  assert.equal(findBelousovkaGeoSuggestions("Чапаева көшесі")[0].name, "улица Чапаева");
  assert.equal(findBelousovkaGeoSuggestions("терех")[0].type, "stop");
  assert.equal(findBelousovkaGeoSuggestions("автостанция")[0].name, "Автостанция Белоусовка");
  assert.deepEqual(findBelousovkaGeoSuggestions("несуществующая улица"), []);
  const matches = BELOUSOVKA_ADDRESS_CATALOG.flatMap(findGeoAnchorsForCatalogEntry);
  assert.ok(matches.some(item => item.name === "улица Джамбула"));
  assert.ok(matches.some(item => item.name === "Юлия"));
  assert.ok(matches.every(item => anchors.includes(item)));
});

test("OSM categories remain source metadata and do not change anchor types", () => {
  const station = anchors.find(item => item.name === "Автостанция Белоусовка");
  const pharmacy = anchors.find(item => item.name === "Биосфера");
  assert.equal(station.type, "place");
  assert.equal(station.category, "amenity:bus_station");
  assert.equal(pharmacy.category, "amenity:pharmacy");
  assert.equal(anchors.find(item => item.name === "Тереховка").type, "stop");
});


test("coordinate review page is isolated from live services and uses only the local data module", () => {
  const page = readFileSync(new URL("../preview/belousovka-local-geo.html", import.meta.url), "utf8");
  assert.match(page, /\.\.\/data\/local-geo\.js/);
  const moduleScript = page.split('<script type="module">')[1]?.split("</script>")[0] || "";
  assert.doesNotMatch(moduleScript, /firebase|firestore|taxi-api|photon|serviceWorker|navigator\.geolocation|fetch\s*\(/i);
  assert.match(page, /не отправляет заказы/i);
  assert.match(page, /не гарантированные входы/i);
});


test("booking search exposes OSM anchors as geocoding hints, never as pickup coordinates", () => {
  const screen = readFileSync(new URL("../booking-screen.js", import.meta.url), "utf8");
  const index = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const worker = readFileSync(new URL("../service-worker.js", import.meta.url), "utf8");
  const housePoint = readFileSync(new URL("../data/belousovka-house-point.js", import.meta.url), "utf8");

  assert.match(screen, /findBelousovkaGeoSuggestions/);
  assert.match(screen, /localReverseGeocode/);
  assert.match(screen, /При локальном совпадении Photon не вызывается/);
  assert.match(screen, /findGeoAnchorsForCatalogEntry/);
  assert.match(screen, /selectedLocalGeoAnchor/);
  assert.match(screen, /selectedBelousovkaHouse/);
  assert.match(screen, /createBelousovkaHousePoint/);
  assert.match(housePoint, /coordinateConfirmedByCustomer/);
  assert.match(screen, /координата ориентира не является входом или точкой подачи/i);
  assert.match(screen, /setView\(\[item\.anchor\.lat, item\.anchor\.lon\], 17\)/);
  assert.match(screen, /const center = localAnchor[\s\S]*localAnchor\.lat[\s\S]*localAnchor\.lon/);
  assert.doesNotMatch(screen, /applyPoint\(item\.anchor\)/);
  assert.match(index, /booking-screen\.js\?v=113/);
  assert.match(worker, /taxi-uspeh-v142-local-belousovka-geocoding/);
  assert.match(worker, /booking-screen\.js\?v=113/);
  assert.match(worker, /data\/local-geo\.js\?v=1/);
  assert.match(worker, /data\/belousovka-house-point\.js\?v=1/);
  assert.match(worker, /belousovka-house-search/);
  assert.match(index, /Number\.isFinite\(point\.lat\)[\s\S]*getCoordinates\(point\.address, point\.city\)/);
});
