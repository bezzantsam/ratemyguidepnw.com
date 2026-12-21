import catalog from './species.json' with {type:'json'};

// The launch catalog adds Clamming to earlier directory snapshots.
export const reviewSpecies = [...new Set([...catalog, 'Clamming', 'Other', 'Unknown'])];
export const legacySpecies = {
  chinook: 'Chinook Salmon', coho: 'Coho Salmon', steelhead: 'Steelhead', other: 'Other', unknown: 'Unknown',
};

export function validSpeciesList(value) {
  return Array.isArray(value) && value.length > 0 && value.length <= reviewSpecies.length &&
    value.every(species => reviewSpecies.includes(species)) && new Set(value).size === value.length &&
    (!value.includes('Unknown') || value.length === 1);
}
