import { BELOUSOVKA_ADDRESS_CATALOG } from "../data/belousovka-catalog.js";

const CENTER = { lat: 50.13003, lon: 82.51906 };
const RADIUS_METERS = 5500;
const ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter"
];

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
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

async function request(endpoint) {
  const startedAt = Date.now();
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded;charset=UTF-8" },
    body: new URLSearchParams({ data: query }),
    signal: AbortSignal.timeout(135_000)
  });
  const elapsedMs = Date.now() - startedAt;
  if (!response.ok) throw new Error(`${endpoint}: HTTP ${response.status} after ${elapsedMs} ms`);
  const payload = await response.json();
  return { payload, elapsedMs, endpoint };
}

const errors = [];
let result = null;
for (const endpoint of ENDPOINTS) {
  try {
    result = await request(endpoint);
    break;
  } catch (error) {
    errors.push(error.message);
  }
}

if (!result) {
  console.error("Не удалось получить данные Overpass:", errors.join(" | "));
  process.exitCode = 1;
} else {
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
    source: "OpenStreetMap via Overpass API",
    retrievedAt: new Date().toISOString(),
    endpoint: result.endpoint,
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
    errorsFromEarlierEndpoints: errors,
    elements
  }, null, 2));
}
