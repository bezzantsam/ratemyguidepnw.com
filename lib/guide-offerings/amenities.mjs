// Stable IDs shared by captain trip editors, write validators, and public cards.
const option = (id, label) => Object.freeze({id, label});

export const tripAmenities = Object.freeze([
  option('drinking-water', 'Drinking water'),
  option('snacks', 'Snacks'),
  option('meals', 'Meals'),
  option('hot-drinks', 'Hot drinks'),
  option('loaner-coats', 'Loaner coats'),
  option('seasickness-wristbands', 'Seasickness wristbands'),
]);

const amenityIds = new Set(tripAmenities.map(item => item.id));
const amenityLabels = new Map(tripAmenities.map(item => [item.id, item.label]));

export function tripAmenityLabel(id) {
  return amenityLabels.get(id) ?? null;
}

export function validTripAmenities(ids) {
  return Array.isArray(ids) && ids.length <= amenityIds.size &&
    ids.every(id => typeof id === 'string' && amenityIds.has(id)) &&
    new Set(ids).size === ids.length;
}

/** Older payloads omit amenities; treat missing as an empty selection. */
export function normalizeTripAmenities(value) {
  if (value === undefined) return [];
  return validTripAmenities(value) ? value : null;
}
