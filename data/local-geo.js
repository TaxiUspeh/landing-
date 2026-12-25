// Локальные координатные якоря Белоусовки из пользовательской выгрузки OpenStreetMap.
// Координаты сохранены без смещения и без попытки трактовать их как входы в здания.
// Русские/казахские альтернативы не добавлены: в переданном наборе отдельных вариантов нет.

const SOURCE = "OpenStreetMap";
const ATTRIBUTION = "© OpenStreetMap contributors";
const LICENSE = "ODbL 1.0";
const BOUNDS = Object.freeze({
  south: 50.101,
  west: 82.467,
  north: 50.150,
  east: 82.568
});

// Формат строк: название|широта|долгота|тип геометрического объекта.
// roadKind отмечает переулки, не превращая их в отдельный тип поиска.
const STREET_ROWS = `
Алтайская улица|50.13992|82.50974
Базарная улица|50.12509|82.52436
Берёзовая улица|50.14339|82.52747
Верхняя улица|50.14105|82.52212
Вишнёвая улица|50.14299|82.52701
Восточная улица|50.1432|82.53274
Гвардейская улица|50.12816|82.53147
Горная улица|50.14409|82.51911
Горняцкая улица|50.14468|82.51705
Грушевая улица|50.14292|82.53201
Заводская улица|50.1318|82.51069
Зелёная улица|50.14321|82.5357
Зелёный переулок|50.12722|82.5187
Казахстанский переулок|50.13555|82.52785
Крайняя улица|50.12391|82.54413
Красноармейская улица|50.11824|82.52883
Лирическая улица|50.14131|82.52983
Луговая улица|50.12897|82.5171
Малиновая улица|50.14257|82.52661
Мельничная улица|50.11974|82.47723
Молодёжная улица|50.14585|82.52061
Набережная улица|50.14126|82.54345
Нижняя улица|50.14161|82.53078
Новый переулок|50.12026|82.4941
Облепиховая улица|50.14402|82.52774
Почтовая улица|50.12746|82.52591
Пролетарская улица|50.13369|82.53194
Промышленная улица|50.13098|82.51979
Прямая улица|50.14197|82.53477
Рабочая улица|50.13519|82.53123
Родниковая улица|50.12737|82.51412
Рудная улица|50.13221|82.52487
Рудный переулок|50.13122|82.52772
Рябиновая улица|50.14432|82.52794
Садовая улица|50.13526|82.52541
Сиреневая улица|50.14484|82.52826
Советсткая улица|50.12185|82.54531
Солнечная улица|50.14564|82.52504
Средняя улица|50.14466|82.53293
Степная улица|50.13019|82.54395
Степной переулок|50.12784|82.54455
Театральная улица|50.12655|82.51686
Трактовая улица|50.12295|82.52515
улица Абая|50.11882|82.53104
улица Будённого|50.13442|82.5246
улица Ворошилова|50.12744|82.53848
улица Гоголя|50.134|82.52635
улица Горького|50.13512|82.54007
улица Джамбула|50.14174|82.51296
улица Достоевского|50.133|82.53594
улица Еремкина|50.14272|82.5247
улица Жукова|50.13665|82.52958
улица Калинина|50.13645|82.52583
улица Карла Маркса|50.11863|82.49751
улица Кирова|50.13002|82.5395
улица Крылова|50.12043|82.54056
улица Куйбышева|50.13591|82.52361
улица Кутузова|50.12974|82.53765
улица Ларионова|50.14038|82.52627
улица Ленина|50.12314|82.51353
улица Лермонтова|50.13198|82.53434
улица ЛПУ|50.11429|82.55153
улица Маяковского|50.1368|82.52256
улица Медведева|50.11692|82.52594
улица Мира|50.12902|82.51611
улица Павлова|50.12124|82.5139
улица Панфилова|50.12275|82.52871
улица Попова|50.1388|82.50762
улица Пушкина|50.13964|82.51698
улица Свердлова|50.1397|82.51077
улица Свободы|50.14231|82.5412
улица СПТУ-20|50.12695|82.54559
улица Суворова|50.12436|82.52169
улица Терликпаева|50.14458|82.52409
улица Тохтарова|50.12096|82.48701
улица Фрунзе|50.12354|82.50813
улица Чапаева|50.138|82.5209
Фабричная улица|50.13273|82.51596
Фабричный переулок|50.13198|82.51805
Цветочная улица|50.1443|82.53243
Центральная улица|50.13288|82.5321
Шахтостроительная улица|50.14298|82.52288
Школьная улица|50.12638|82.52432
Юбилейная улица|50.138|82.5308
Ясеневая улица|50.14365|82.53523
`.trim();

const STOP_ROWS = `
Тереховка|50.11945|82.48141
`.trim();

// Формат строк: название|исходная категория OSM|широта|долгота.
const PLACE_ROWS = `
1000 мелочей|shop:hardware|50.13739|82.52877
59|shop:convenience|50.12583|82.50651
Автостанция Белоусовка|amenity:bus_station|50.13668|82.53043
Азия|shop:convenience|50.13761|82.52838
Аленка|shop:mall|50.13798|82.53009
Алтай|shop:convenience|50.13913|82.5093
Асем|shop:convenience|50.13239|82.53186
Афродита|shop:convenience|50.13777|82.53124
Бамбук|amenity:cafe|50.13247|82.51514
Белоусовская основная школа|amenity:school|50.13485|82.53973
Белоусовская пожарная часть|amenity:fire_station|50.1317|82.52151
Белоусовское отделение полиции|amenity:police|50.12724|82.52187
Биосфера|amenity:pharmacy|50.13749|82.52866
Быстро|amenity:cafe|50.12776|82.54854
Валюша|shop:convenience|50.13772|82.52849
Версаль|amenity:cafe|50.14149|82.51589
Весна|shop:clothes|50.13805|82.52805
Вкусмаркет|shop:convenience|50.13798|82.52906
Врачебная амбулатория|amenity:social_facility|50.12874|82.51999
Врачебная амбулатория №1|amenity:hospital|50.13754|82.53257
Газпромсервис|amenity:fuel|50.12651|82.54821
Гермес|shop:supermarket|50.13598|82.53298
Глубоковский аграрный колледж|amenity:college|50.12889|82.54821
Горняк|amenity:cafe|50.13915|82.52539
Гурьяныч|shop:convenience|50.13132|82.53075
Ертан|building:kindergarten|50.1392|82.52434
Зарница|amenity:cafe|50.13542|82.51837
Зефир|shop:supermarket|50.12456|82.51948
Казпочта|amenity:post_office|50.12749|82.52397
Копейка|shop:convenience|50.12085|82.52738
Леонид|shop:convenience|50.13765|82.52847
Лилия|shop:convenience|50.13915|82.53093
Луч|shop:convenience|50.13567|82.53474
Меркурий|shop:hardware|50.1361|82.53058
Мечта|shop:convenience|50.12939|82.53165
На рублевке|shop:convenience|50.12943|82.54385
Огонек|shop:convenience|50.13618|82.53492
Оптика|shop:convenience|50.13925|82.52579
Палатка|shop:convenience|50.13445|82.51741
Париматч|shop:supermarket|50.12715|82.52252
Парк Металлург|leisure:park|50.12639|82.51965
Перекрёсток|shop:convenience|50.13759|82.52135
Престиж|shop:clothes|50.13853|82.53017
Провинция|shop:convenience|50.13879|82.54351
Продуктофф|shop:convenience|50.13561|82.53129
Ритуал|amenity:funeral_hall|50.12444|82.53554
Ромашка|shop:houseware|50.13557|82.53134
Ручеёк|amenity:kindergarten|50.12584|82.52281
Самал|shop:convenience|50.13687|82.53084
Сауна|leisure:sauna|50.13796|82.53318
Светлячок|shop:convenience|50.13895|82.52612
Свято-Серафимовский храм|amenity:place_of_worship|50.12561|82.52218
Спортзал детско-юношеской спортивной школы|leisure:sports_hall|50.13125|82.52204
СПТУ|building:college|50.12861|82.54821
Стимул|shop:convenience|50.12427|82.53612
Техноспутник|shop:hifi|50.13602|82.53069
Тишина|shop:convenience|50.1421|82.51799
У Баура|shop:car_repair|50.12843|82.53454
Управление|building:college|50.12861|82.5468
Учебный корпус|amenity:college|50.12909|82.54899
Феникс|shop:convenience|50.13588|82.53089
Форпост|shop:convenience|50.12637|82.54229
Фреш|shop:convenience|50.13825|82.52956
Хвостушки|shop:pet|50.13865|82.52997
Центр лайф|shop:supermarket|50.128|82.52482
Шашлычный двор|amenity:cafe|50.127|82.54804
Шиномонтаж на Калинина|shop:car_repair|50.13612|82.52687
Школа №1|building:school|50.12355|82.51824
Школа №2|amenity:school|50.13973|82.53376
Шыгыс|shop:convenience|50.14416|82.52062
Эдельвейс|shop:convenience|50.14278|82.51516
Юбилейный|shop:convenience|50.13884|82.53056
Юлия|shop:convenience|50.13704|82.52928
Юность|amenity:cafe|50.13396|82.5199
Ягодка|amenity:kindergarten|50.13853|82.53538
Art Service|shop:car_repair|50.13656|82.53157
№13|amenity:pharmacy|50.13828|82.52884
Wildberries|shop:outpost|50.13405|82.52318
`.trim();

function parseRows(rows, type) {
  return rows.split("\n").map((line, index) => {
    const [name, categoryOrLat, latOrLon, maybeLon] = line.split("|");
    const hasCategory = type === "place";
    const category = hasCategory ? categoryOrLat : undefined;
    const lat = Number(hasCategory ? latOrLon : categoryOrLat);
    const lon = Number(hasCategory ? maybeLon : latOrLon);
    const roadKind = type === "street" && /переулок$/iu.test(name) ? "lane" : undefined;
    return Object.freeze({
      id: `${type}-${String(index + 1).padStart(3, "0")}`,
      name,
      type,
      ...(category ? { category } : {}),
      ...(roadKind ? { roadKind } : {}),
      lat,
      lon,
      aliases: Object.freeze([])
    });
  });
}

export const BELOUSOVKA_LOCAL_GEO = Object.freeze({
  version: 1,
  source: SOURCE,
  attribution: ATTRIBUTION,
  license: LICENSE,
  bounds: BOUNDS,
  anchors: Object.freeze([
    ...parseRows(STREET_ROWS, "street"),
    ...parseRows(STOP_ROWS, "stop"),
    ...parseRows(PLACE_ROWS, "place")
  ])
});

function normalizeLocalGeoName(value) {
  return String(value || "")
    .normalize("NFKC")
    .toLocaleLowerCase("ru")
    .replace(/ё/g, "е")
    .replace(/(?:^|\s)(?:улица|ул\.?|переулок|пер\.?|көше|көшесі)\s*/giu, " ")
    .replace(/[^a-zа-яәіңғүұқөһ0-9]+/giu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

// Локальные подсказки работают только по переданным названиям.
// Алиасы из каталога приложения не выдаются за варианты из OSM.
export function findBelousovkaGeoSuggestions(query, limit = 8) {
  const key = normalizeLocalGeoName(query);
  if (key.length < 2) return [];
  return BELOUSOVKA_LOCAL_GEO.anchors
    .filter(anchor => {
      const candidate = normalizeLocalGeoName(anchor.name);
      return candidate.startsWith(key) || anchor.aliases.some(alias => normalizeLocalGeoName(alias).startsWith(key));
    })
    .slice(0, Math.max(0, limit));
}

// Совместимость с существующим текстовым каталогом: сопоставление только
// по точному нормализованному названию/алиасу, без географических догадок.
export function findGeoAnchorsForCatalogEntry(entry) {
  const catalogNames = [entry?.name, ...(Array.isArray(entry?.aliases) ? entry.aliases : [])]
    .map(normalizeLocalGeoName)
    .filter(Boolean);
  if (!catalogNames.length) return [];
  return BELOUSOVKA_LOCAL_GEO.anchors.filter(anchor => {
    const sourceNames = [anchor.name, ...anchor.aliases].map(normalizeLocalGeoName);
    return sourceNames.some(name => catalogNames.includes(name));
  });
}

export function isBelousovkaGeoCoordinate(lat, lon) {
  return Number.isFinite(lat) && Number.isFinite(lon)
    && lat >= BOUNDS.south && lat <= BOUNDS.north
    && lon >= BOUNDS.west && lon <= BOUNDS.east;
}
