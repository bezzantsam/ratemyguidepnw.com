import catalog from './equipment.json' with { type: 'json' };

export { saltwaterPorts, riverDeparturePorts, tripDeparturePorts, canonicalDepartureName, oregonDepartureTown, oregonTownDepartures } from './ports.mjs';
export const equipmentCatalog = catalog;

function normalizedName(value) {
  return typeof value === 'string'
    ? value.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]/g, '')
    : '';
}

export function matchEquipmentBrand(kind, query) {
  const name = normalizedName(query);
  if (!name || !Object.hasOwn(catalog, kind)) return undefined;
  return catalog[kind].find(group =>
    normalizedName(group.brand) === name || group.aliases.some(alias => normalizedName(alias) === name)
  );
}

export function matchEquipmentModel(group, query) {
  const key = normalizedName(query);
  if (!group || !key) return undefined;
  return group.models.find(model => normalizedName(model) === key) ??
    group.models.find(model => group.modelAliases?.[model]?.some(alias => normalizedName(alias) === key));
}

// Directory evidence includes only catalog labels. Custom entries stay on the trip.
function publicEquipment(value, kind) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const make = matchEquipmentBrand(kind, value.brand);
  if (!make) return null;
  const model = matchEquipmentModel(make, value.model);
  return model ? { brand: make.brand, model } : { brand: make.brand };
}

export function publicBoatEquipment(value) {
  return publicEquipment(value, 'boat');
}

export function publicRodReelEquipment(value, kind) {
  return kind === 'rod' || kind === 'reel' ? publicEquipment(value, kind) : null;
}

// Only the picker is ordered. Preserve the caller's labels, selection and order
// inside each group, including historical labels and custom freshwater targets.
const marineTargets = new Set([
  'Halibut', 'Pacific halibut', 'Rockfish', 'Bottom fish', 'Bottomfish', 'Bottom fishing',
  'Lingcod', 'Tuna', 'Albacore', 'Albacore tuna', 'Bluefin tuna', 'Sablefish (black cod)',
  'Black cod', 'Sablefish', 'Cabezon', 'Greenling', 'Kelp greenling', 'Pacific cod',
  'Flatfish', 'Flounder', 'Starry flounder', 'Sole', 'Surfperch', 'Redtail surfperch',
  'Squid', 'Crab', 'Dungeness crab', 'Crabbing', 'Clamming', 'Razor clams', 'Shrimping', 'Spot shrimp',
  'Pacific salmon', 'Ocean salmon', 'Sea-run cutthroat'
].map(normalizedName));

export function saltwaterFirstSpecies(items) {
  const saltwater = [];
  const other = [];
  for (const item of items) {
    (marineTargets.has(normalizedName(item)) ? saltwater : other).push(item);
  }
  return [...saltwater, ...other];
}

// Picker presentation only. Storage and exact historical search keep the original labels.
export function speciesChoiceLabel(species) {
  if (species === 'Flatfish') return null;
  return species === 'Albacore tuna' ? 'Tuna' : species;
}

export function selectableSpeciesLabels(species) {
  return [...new Set(species.map(speciesChoiceLabel).filter(Boolean))];
}

export function updateSpeciesChoice(selected, choice, checked) {
  if (!checked) return selected.filter(value => speciesChoiceLabel(value) !== choice);
  if (choice === 'Unknown') return ['Unknown'];
  if (selected.some(value => speciesChoiceLabel(value) === choice)) return selected;
  return [...selected.filter(value => value !== 'Unknown'), choice];
}
