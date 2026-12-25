import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { BELOUSOVKA_ADDRESS_CATALOG, findBelousovkaSuggestions, normalize } from "../data/belousovka-catalog.js";

test("Belousovka catalog contains deduplicated local streets, shops and places", () => {
  assert.equal(BELOUSOVKA_ADDRESS_CATALOG.filter(item => item.kind === "street").length, 75);
  assert.equal(BELOUSOVKA_ADDRESS_CATALOG.filter(item => item.kind === "shop").length, 45);
  assert.equal(BELOUSOVKA_ADDRESS_CATALOG.filter(item => item.kind === "place").length, 22);
  assert.ok(BELOUSOVKA_ADDRESS_CATALOG.every(item => item.city === "Белоусовка"));
});

test("street aliases deduplicate spelling and address prefixes", () => {
  assert.equal(findBelousovkaSuggestions("джам")[0].name, "Джамбула");
  assert.equal(findBelousovkaSuggestions("ул. горня")[0].name, "Горняцкая");
  assert.equal(findBelousovkaSuggestions("производственный пр-д")[0].name, "Производственный");
  assert.equal(findBelousovkaSuggestions("красноарм")[0].name, "Красноармейская");
  assert.equal(findBelousovkaSuggestions("Максима Горького")[0].name, "Горького");
  assert.equal(findBelousovkaSuggestions("Зелёный пер")[0].name, "Зелёный");
  assert.equal(findBelousovkaSuggestions("Рудная")[0].name, "Рудная");
});

test("shop aliases merge duplicate names and preserve branch hints", () => {
  assert.equal(findBelousovkaSuggestions("перекрест")[0].name, "Перекрёсток");
  assert.equal(findBelousovkaSuggestions("магазин 59")[0].name, "Магазин № 59");
  assert.equal(findBelousovkaSuggestions("на рублев")[0].name, "На Рублёвке");
  assert.equal(findBelousovkaSuggestions("фортпост")[0].name, "Форпост");
  assert.equal(findBelousovkaSuggestions("Огонек маг.Цент-ая")[0].name, "Огонёк");
  assert.equal(findBelousovkaSuggestions("Копейка маг Панфилова")[0].name, "Копейка");
  assert.ok(BELOUSOVKA_ADDRESS_CATALOG.some(item => item.kind === "shop" && item.name === "1000 мелочей"));
});

test("local institutions and objects are searchable; external settlements are not local objects", () => {
  assert.equal(findBelousovkaSuggestions("Казпоч")[0].kind, "place");
  assert.equal(findBelousovkaSuggestions("школа 1")[0].name, "Школа № 1");
  assert.equal(findBelousovkaSuggestions("Суши Бамбук кафе")[0].name, "Суши Бамбук");
  assert.deepEqual(findBelousovkaSuggestions("Усть-Камен"), []);
  assert.deepEqual(findBelousovkaSuggestions("Глубокое"), []);
});

test("canonical entries are unique within each category", () => {
  for (const kind of ["street", "shop", "place"]) {
    const names = BELOUSOVKA_ADDRESS_CATALOG.filter(item => item.kind === kind).map(item => item.name.toLocaleLowerCase("ru").replace(/ё/g, "е"));
    assert.equal(new Set(names).size, names.length, `duplicate canonical name in ${kind}`);
  }
});

test("catalog entries never invent coordinates", () => {
  for (const query of ["огонек", "больница", "Газовая"]) {
    const item = findBelousovkaSuggestions(query)[0];
    assert.ok(item);
    assert.equal("lat" in item, false);
    assert.equal("lon" in item, false);
  }
  assert.deepEqual(findBelousovkaSuggestions("x"), []);
});


test("normalization preserves full words and removes Kazakh street suffixes", () => {
  assert.equal(normalize("Перекрёсток"), "перекресток");
  assert.equal(normalize("Ульяновская"), "ульяновская");
  assert.equal(normalize("Магнит"), "магнит");
  assert.equal(normalize("Первомайская"), "первомайская");
  assert.equal(normalize("Жамбыл көшесі"), "жамбыл");
  assert.equal(findBelousovkaSuggestions("Жамбыл")[0].name, "Джамбула");
  assert.equal(findBelousovkaSuggestions("Жамбыл көшесі")[0].name, "Джамбула");
  assert.equal(findBelousovkaSuggestions("Казсервис")[0].name, "ЛПУ-2 ВКОФ Казсервис");
  assert.equal(findBelousovkaSuggestions("Юность")[0].name, "Юность кафе");
  assert.equal(findBelousovkaSuggestions("Ягодка")[0].name, "Ягодка детский сад");
});

test("street and shop display labels retain the correct object type", () => {
  assert.equal(findBelousovkaSuggestions("Производственный")[0].displayName, "пр-д Производственный");
  assert.equal(findBelousovkaSuggestions("Рудный")[0].displayName, "пер. Рудный");
  assert.equal(findBelousovkaSuggestions("магазин 59")[0].displayName, "Магазин № 59");
});

test("browser preview stays isolated from production services", () => {
  const page = readFileSync(new URL("../preview/belousovka-catalog.html", import.meta.url), "utf8");
  assert.match(page, /\.\.\/data\/belousovka-catalog\.js/);
  assert.equal(page.includes("<script src="), false);
  const moduleScript = page.split('<script type="module">')[1]?.split("</script>")[0] || "";
  assert.match(moduleScript, /from "\.\.\/data\/belousovka-catalog\.js/);
  assert.doesNotMatch(moduleScript, /firebase|firestore|taxi-api|photon|serviceWorker|navigator\.geolocation|fetch\s*\(/i);
  assert.match(page, /не отправляет заказы/i);
  assert.match(page, /координаты не подтверждены/i);
});
