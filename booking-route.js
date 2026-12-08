// Selected coordinates are independent of the address directory and kept in route order.
export function hasCoordinates(point) {
  return Number.isFinite(point?.lat) && Math.abs(point.lat) <= 90
    && Number.isFinite(point?.lon) && Math.abs(point.lon) <= 180;
}

export function coordinatePoint(point) {
  if (!hasCoordinates(point)) throw new Error('Некорректные координаты');
  return { address: `Точка на карте: ${point.lat.toFixed(5)}, ${point.lon.toFixed(5)}`,
    city: '', lat: point.lat, lon: point.lon };
}

export function addressCoordinates(address) {
  const match = String(address || '').match(/^(?:Магазин:\s*)?(?:Точка на карте:|\[КООРДИНАТЫ\]|\[ГЕО\])\s*(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/u);
  const point = match && { lat: Number(match[1]), lon: Number(match[2]) };
  return hasCoordinates(point) ? point : null;
}

export function routeCoordinates(points) {
  return points.map(point => hasCoordinates(point) ? { lat: point.lat, lon: point.lon } : null);
}

export function distanceBetweenCoordinates(pointA, pointB) {
  if (!hasCoordinates(pointA) || !hasCoordinates(pointB)) return Infinity;
  const radians = degrees => degrees * Math.PI / 180;
  const latitudeDelta = radians(pointB.lat - pointA.lat);
  const longitudeDelta = radians(pointB.lon - pointA.lon);
  const latitudeA = radians(pointA.lat);
  const latitudeB = radians(pointB.lat);
  const value = Math.sin(latitudeDelta / 2) ** 2 + Math.cos(latitudeA) * Math.cos(latitudeB) * Math.sin(longitudeDelta / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(value), Math.sqrt(Math.max(0, 1 - value)));
}

// OSRM cannot produce a useful route when consecutive waypoints are effectively identical.
export function hasDistinctRouteLegs(points, minimumDistanceMeters = 10) {
  if (!Array.isArray(points) || points.length < 2 || !points.every(hasCoordinates)) return false;
  return points.slice(1).every((point, index) => distanceBetweenCoordinates(points[index], point) >= minimumDistanceMeters);
}

export function navigationRoute(order, addresses) {
  const coordinates = Array.isArray(order.routeCoordinates) && order.routeCoordinates.length === addresses.length
    ? order.routeCoordinates : [];
  if (order.serviceType === 'assistance') {
    const point = hasCoordinates(order.routeCoordinates?.[0]) ? order.routeCoordinates[0] : addressCoordinates(order.fromAddress);
    return `~${point ? `${point.lat},${point.lon}` : order.fromAddress}`;
  }
  return addresses.map((address, index) => {
    const point = hasCoordinates(coordinates[index]) ? coordinates[index] : addressCoordinates(address);
    return point ? `${point.lat},${point.lon}` : address;
  }).join('~');
}

// A queued or stalled directory request must not hold up a map selection.
export async function within(promise, milliseconds, fallback = null) {
  let timer;
  try { return await Promise.race([promise, new Promise(resolve => { timer = setTimeout(() => resolve(fallback), milliseconds); })]); }
  catch { return fallback; }
  finally { clearTimeout(timer); }
}
