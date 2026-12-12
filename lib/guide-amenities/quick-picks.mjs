// Patch 38: a short "Help anglers find you" step. Species and methods show the common choices first (the rest behind
// "More species" / "More methods"); waters and species are prefilled from what the listing already says.
import {amenityText, methodChoices, speciesChoices, waterChoices} from './schema.mjs';

/** Pacific Northwest (and Alaska / Idaho) guides: the ten species anglers search for most. */
export const PNW_SPECIES = Object.freeze(['Chinook Salmon', 'Coho Salmon', 'Steelhead', 'Sturgeon', 'Halibut', 'Rockfish',
  'Lingcod', 'Trout', 'Walleye', 'Kokanee']);
/** Everywhere else, until a state's own list is chosen: common freshwater and inshore species in the catalog. */
export const GENERAL_SPECIES = Object.freeze(['Largemouth bass', 'Smallmouth bass', 'Striped bass', 'Walleye', 'Trout',
  'Crappie', 'Catfish', 'Tuna', 'Halibut', 'Rockfish']);
export const TOP_METHODS = Object.freeze(['drift-fishing', 'side-drifting', 'back-bouncing', 'plunking', 'trolling',
  'bottom-fishing', 'fly-fishing', 'jigging']);
export const TOP_SPECIES_COUNT = 10;

const PNW_CARD_PREFIX = /^(or|wa|ak|id)-/;
/** 'pnw' for Oregon and Washington listings and national cards from Oregon, Washington, Alaska or Idaho. */
export function quickPickRegion(source) {
  if (!source) return 'pnw';
  if (source.jurisdiction === 'OR' || source.jurisdiction === 'WA') return 'pnw';
  return PNW_CARD_PREFIX.test(String(source.sourceId ?? '')) ? 'pnw' : 'general';
}

const fold = text => String(text).normalize('NFKC').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const speciesByName = new Map(speciesChoices.map(choice => [fold(choice.label), choice.value]));

/**
 * The common choices to show first and the rest. listingFirst: values the listing names, shown first; selected values
 * always stay visible, so a ticked choice is never hidden behind "More".
 */
export function splitChoices(options, featured, selected = [], listingFirst = [], count = featured.length) {
  const known = new Set(options.map(option => option.value));
  const top = [];
  for (const value of [...listingFirst, ...featured]) if (known.has(value) && !top.includes(value) && top.length < count) top.push(value);
  for (const value of selected) if (known.has(value) && !top.includes(value)) top.push(value);
  const byValue = new Map(options.map(option => [option.value, option]));
  return {top: top.map(value => byValue.get(value)), more: options.filter(option => !top.includes(option.value))};
}

export function speciesSplit(region, selected = [], listingSpecies = []) {
  return splitChoices(speciesChoices, region === 'general' ? GENERAL_SPECIES : PNW_SPECIES, selected,
    listingSpecies, TOP_SPECIES_COUNT);
}
export function methodSplit(selected = []) { return splitChoices(methodChoices, TOP_METHODS, selected); }

/** Listing species named exactly as in the catalog (any case), and the rest as an "Other species" line when it fits. */
export function speciesFromListing(names = []) {
  const species = [], other = [];
  for (const name of names) {
    if (typeof name !== 'string' || !name.trim()) continue;
    const value = speciesByName.get(fold(name));
    if (value) { if (!species.includes(value)) species.push(value); }
    else if (!other.includes(name.trim())) other.push(name.trim());
  }
  const otherText = other.length ? amenityText(other.join(', '), 120) : undefined;
  return {species, speciesOther: otherText};
}

/**
 * Catalog waters the listing already names (service areas, advertised waters, directory notes), matched by name.
 * Oregon listings match Oregon waters, Washington listings Washington waters; national cards have no catalog waters.
 */
export function watersFromListing(names = [], jurisdiction) {
  const prefix = jurisdiction === 'OR' ? 'or-' : jurisdiction === 'WA' ? 'wa-' : null;
  if (!prefix) return [];
  const wanted = new Set(names.flatMap(name => typeof name === 'string' ? name.split(/[;,/]|\band\b/) : []).map(fold).filter(Boolean));
  return waterChoices.filter(choice => choice.value.startsWith(prefix) && wanted.has(fold(choice.label))).map(choice => choice.value);
}
