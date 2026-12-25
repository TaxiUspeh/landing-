/**
 * Convert a selected Belousovka OSM house candidate into an endpoint only
 * after the customer confirms the map position.
 */
export function createBelousovkaHousePoint(selection, coordinates) {
  const lat = Number(coordinates?.lat);
  const lon = Number(coordinates?.lon);
  if (!selection?.street || !selection?.houseNumber || !selection?.id
    || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;

  return {
    address: `${selection.street}, ${selection.houseNumber}`,
    city: "Белоусовка",
    street: selection.street,
    house: selection.houseNumber,
    lat,
    lon,
    osmHouseObjectId: selection.id,
    osmCoordinateSource: selection.coordinateSource || "unknown",
    coordinateConfirmedByCustomer: true
  };
}
