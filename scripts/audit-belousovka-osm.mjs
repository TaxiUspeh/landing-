import { BELOUSOVKA_ADDRESS_CATALOG } from "../data/belousovka-catalog.js";

const CENTER = { lat: 50.13003, lon: 82.51906 };
const RADIUS_METERS = 5500;
// One endpoint and one sequential request: do not distribute load across public instances.
const ENDPOINT = "https://overpass-api.de/api/interpreter";
const USER_AGENT = "TaxiUspeh-OSM-Audit/1.1 (+https://github.com/TaxiUspeh/landing-)";

const REGEX_SPECIAL = new Set("\\^$.*+?()[]{}|".split(""));

  return [...String(value)].map(char => REGEX_SPECIAL.has(char) ? `\\${char}` : char).join("");
  return [...String(value)].map(char => REGEX_SPECIAL.has(char) ? `\\\\${char}` : char).join("");
}

const names = [...new Set(
  BELOUSOVKA_ADDRESS_CATALOG.flatMap(item => [item.name, ...item.aliases])
    .map(value => String(value || "").trim())
    .filter(value => value.length >= 2)
)];
const namePattern = `^(?:${names.map(escapeRegex).join("|")})$`;

// Three complementary datasets:
// 1. named OSM roads (street geometry, not address points);
// 2. OSM objects with address tags;
// 3. named catalog objects (shops, institutions, landmarks).
const query = `[out:json][timeout:120];
(
  way(around:${RADIUS_METERS},${CENTER.lat},${CENTER.lon})["highway"]["name"];
  nwr(around:${RADIUS_METERS},${CENTER.lat},${CENTER.lon})[~"^addr:"~"."];
  nwr(around:${RADIUS_METERS},${CENTER.lat},${CENTER.lon})["name"~${JSON.stringify(namePattern)},i];
  nwr(around:${RADIUS_METERS},${CENTER.lat},${CENTER.lon})["name:ru"~${JSON.stringify(namePattern)},i];
);
out tags center geom;
`;

function emitError(error, status = null, retryAfter = null) {
  console.log(JSON.stringify({
    ok: false,
    source: "OpenStreetMap via Overpass API",
    endpoint: ENDPOINT,
    status,
    retryAfter,
    error: String(error),
    guidance: status === 429 || status === 406
      ? "Не повторяйте запрос немедленно. Выдержите не менее 30 секунд; при повторном отказе остановитесь и не переключайтесь между серверами для обхода ограничения."
      : "Проверьте сообщение сервера и повторите только после устранения причины."
  }, null, 2));
  process.exitCode = 1;
}

async function request() {
  const startedAt = Date.now();
  const response = await fetch(ENDPOINT, {
    method: "POST",
    headers: {
      "User-Agent": USER_AGENT,
      "Accept": "application/json",
      "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8"
    },
    body: new URLSearchParams({ data: query }),
    signal: AbortSignal.timeout(135_000)
  });
  const elapsedMs = Date.now() - startedAt;
  const body = await response.text();

  if (!response.ok) {
    const detail = body.replace(/\\s+/g, " ").slice(0, 500);
    const error = `HTTP ${response.status} after ${elapsedMs} ms${detail ? `: ${detail}` : ""}`;
    emitError(error, response.status, response.headers.get("retry-after"));
    return null;
  }

  let payload;
  try {
    payload = JSON.parse(body);
  } catch {
    emitError(`Сервер вернул не JSON после ${elapsedMs} ms: ${body.slice(0, 500)}`);
    return null;
  }
  return { payload, elapsedMs };
}

const result = await request();
if (result) {
  const unique = new Map();
  for (const element of result.payload.elements || []) {
    unique.set(`${element.type}/${element.id}`, element);
  }
  const elements = [...unique.values()].map(element => {
    const tags = element.tags || {};
    const isNode = element.type === "node";
    return {
      osmType: element.type,
      osmId: element.id,
      name: tags.name || tags["name:ru"] || null,
      nameRu: tags["name:ru"] || null,
      tags,
      // Only an OSM node's own coordinates are treated as a point.
      // A way/relation center is retained as metadata, never as an entrance.
      nodePoint: isNode ? { lat: element.lat, lon: element.lon } : null,
      geometricCenter: !isNode && element.center
        ? { lat: element.center.lat, lon: element.center.lon }
        : null,
      geometry: element.geometry || null
    };
  });

  console.log(JSON.stringify({
    ok: true,
    source: "OpenStreetMap via Overpass API",
    retrievedAt: new Date().toISOString(),
    endpoint: ENDPOINT,
    requestDurationMs: result.elapsedMs,
    queryCenter: CENTER,
    radiusMeters: RADIUS_METERS,
    catalogNamesQueried: names.length,
    returnedElements: elements.length,
    counts: {
      nodes: elements.filter(item => item.osmType === "node").length,
      ways: elements.filter(item => item.osmType === "way").length,
      relations: elements.filter(item => item.osmType === "relation").length,
      namedRoads: elements.filter(item => item.tags.highway && item.tags.name).length,
      addressTagged: elements.filter(item => Object.keys(item.tags).some(key => key.startsWith("addr:"))).length
    },
    safety: [
      "OSM nodePoint is the coordinate of that mapped node, not automatically a customer entrance.",
      "geometricCenter is descriptive metadata only; never use it as a road or shop routing point.",
      "Road ways must retain their full geometry; do not replace a road with its center.",
      "Every imported feature requires OSM ID, tag review, locality verification and duplicate review."
    ],
    elements
  }, null, 2));
}
