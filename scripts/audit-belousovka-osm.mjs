import { BELOUSOVKA_ADDRESS_CATALOG } from "../data/belousovka-catalog.js";

const CENTER = { lat: 50.13003, lon: 82.51906 };
const RADIUS_METERS = 5500;
const endpoints = [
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
const query = `[out:json][timeout:90];
(
  nwr(around:${RADIUS_METERS},${CENTER.lat},${CENTER.lon})["name"~${JSON.stringify(namePattern)},i];
  nwr(around:${RADIUS_METERS},${CENTER.lat},${CENTER.lon})["name:ru"~${JSON.stringify(namePattern)},i];
);
out geom;
`;

async function request(endpoint) {
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded;charset=UTF-8" },
    body: new URLSearchParams({ data: query }),
    signal: AbortSignal.timeout(110_000)
  });
  if (!response.ok) throw new Error(`${endpoint}: HTTP ${response.status}`);
  return response.json();
}

let payload;
const errors = [];
for (const endpoint of endpoints) {
  try {
    payload = await request(endpoint);
    break;
  } catch (error) {
    errors.push(error.message);
  }
}

if (!payload) {
  console.error("Не удалось получить данные Overpass:", errors.join(" | "));
  process.exitCode = 1;
} else {
  const features = (payload.elements || []).map(element => {
    const tags = element.tags || {};
    const center = element.type === "node"
      ? { lat: element.lat, lon: element.lon }
      : element.center || null;
    return {
      osmType: element.type,
      osmId: element.id,
      name: tags.name || tags["name:ru"] || null,
      nameRu: tags["name:ru"] || null,
      category: tags.shop || tags.amenity || tags.tourism || tags.office || tags.building || null,
      address: {
        street: tags["addr:street"] || null,
        housenumber: tags["addr:housenumber"] || null
      },
      point: center,
      geometry: element.geometry || null,
      tags
    };
  });

  console.log(JSON.stringify({
    source: "OpenStreetMap via Overpass API",
    queryCenter: CENTER,
    radiusMeters: RADIUS_METERS,
    matchedNames: names.length,
    returnedElements: features.length,
    note: "Node coordinates are object points. Way/relation centers are only geometric centers, not confirmed entrances. Inspect geometry and tags before using any point for routing.",
    features
  }, null, 2));
}
