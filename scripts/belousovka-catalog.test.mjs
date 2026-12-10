import test from "node:test";
import assert from "node:assert/strict";
import { BELOUSOVKA_ADDRESS_CATALOG, findBelousovkaSuggestions } from "../data/belousovka-catalog.js";

test("Belousovka local catalog contains the supplied 50 streets and 19 shops", () => {
  assert.equal(BELOUSOVKA_ADDRESS_CATALOG.filter(item => item.kind === "street").length, 50);
  assert.equal(BELOUSOVKA_ADDRESS_CATALOG.filter(item => item.kind === "shop").length, 19);
  assert.ok(BELOUSOVKA_ADDRESS_CATALOG.every(item => item.city === "Белоусовка"));
});

test("street suggestions normalize common Russian address prefixes and spelling", () => {
  assert.equal(findBelousovkaSuggestions("джам")[0].name, "Джамбула");
  assert.equal(findBelousovkaSuggestions("ул. горня")[0].name, "Горняцкая");
  assert.equal(findBelousovkaSuggestions("производственный пр-д")[0].name, "Производственный");
  assert.equal(findBelousovkaSuggestions("красноарм")[0].name, "Красноармейская");
});

test("shop suggestions support supplied spelling variants", () => {
  assert.equal(findBelousovkaSuggestions("перекрест")[0].name, "Перекрёсток");
  assert.equal(findBelousovkaSuggestions("магазин 59")[0].name, "Магазин № 59");
  assert.equal(findBelousovkaSuggestions("на рублев")[0].name, "На Рублёвке");
  assert.equal(findBelousovkaSuggestions("фортпост")[0].name, "Форпост");
});

test("catalog suggestions are names only and never invent coordinates", () => {
  const results = findBelousovkaSuggestions("огонек");
  assert.equal(results[0].kind, "shop");
  assert.equal("lat" in results[0], false);
  assert.equal("lon" in results[0], false);
  assert.deepEqual(findBelousovkaSuggestions("x"), []);
});
