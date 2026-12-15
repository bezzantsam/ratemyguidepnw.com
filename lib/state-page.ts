// Patch 18: the data behind a state page that is not markup: popular-species chips, the Places tiles and the species / water-type
// filter style sheet. Pure (no I/O); components/StatePage.tsx and tests/state-pages.test.mjs use the same functions.
import { slugify, speciesGroups } from './scoped-search/core';

export const MAX_POPULAR = 8;

export type Option = Readonly<{ id: string; label: string; members: readonly string[] }>;
export type Region = Readonly<{ id: string; title: string }>;
export type Listing = Readonly<{
  id: string; name: string; region: string; vessel?: string;
  locations: readonly Readonly<{ kind: string; value: string }>[];
  sources: readonly Readonly<{ kind: string; url: string; label?: string }>[];
  species?: readonly string[]; waterTypes?: readonly string[];
}>;

export type Chip = Readonly<{ label: string; slug: string; cards: number; href: string }>;
export type Tile = Readonly<{ key: string; label: string; count: number; href: string }>;

/** /search?scope=<scope>&species=<group slug>: the canonical form lib/scoped-search/core.ts scopedUrl gives (scope, then species). */
export const speciesSearchHref = (scope: string, group: string): string => `/search?scope=${scope}&species=${slugify(group)}`;

/**
 * The named species groups of the page's cards (the same grouping /search uses, speciesGroups), most cards first, at most MAX_POPULAR.
 * Only cards that have a profile page count: a card without one is not a search result, so a chip is never offered for a group
 * that /search could not show. The count is cards on this page.
 */
export function popularSpecies(scope: string, listings: readonly Listing[], speciesLabels: Readonly<Record<string, string>>, noProfile: ReadonlySet<string>): Chip[] {
  const counts = new Map<string, number>();
  for (const listing of listings) {
    if (!listing.species || noProfile.has(listing.id)) continue;
    for (const group of speciesGroups(listing.species.map((id) => speciesLabels[id] ?? id))) counts.set(group, (counts.get(group) ?? 0) + 1);
  }
  return [...counts]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, MAX_POPULAR)
    .map(([label, cards]) => ({ label, slug: slugify(label), cards, href: speciesSearchHref(scope, label) }));
}

/** Region tiles: only regions that hold cards, in the catalog's order, each linking to its section on the page. */
export function placeTiles(regions: readonly Region[], listings: readonly Listing[]): Tile[] {
  const counts = new Map<string, number>();
  for (const listing of listings) counts.set(listing.region, (counts.get(listing.region) ?? 0) + 1);
  return regions.flatMap((region) => (counts.get(region.id) ? [{ key: region.id, label: region.title, count: counts.get(region.id)!, href: `#${region.id}` }] : []));
}

// Count public cards (including those without profile links), just like the visible page.
export function catalogDescription(state: string, regions: readonly Region[], listings: readonly Listing[]): string {
  const tiles = placeTiles(regions, listings);
  const intro = `Browse ${listings.length.toLocaleString('en-US')} ${state} fishing guide and charter listings across ${tiles.length} regions`;
  const [largest] = tiles.filter(tile => !/^other\b/i.test(tile.label)).sort((a, b) => b.count - a.count);
  if (largest) {
    const text = `${intro}, including ${largest.count} listed under ${largest.label}.`;
    if (text.length <= 160) return text;
  }
  return intro + '.';
}

/**
 * The species chips of a card as one string of <li> items. They are written as one string (not one React element each) because every element of a
 * server component is sent a second time in the page's flight data, about 45 bytes per chip against 15 in the HTML: with about 3,500 chips on
 * the Florida page that was 150 kB. The labels are the catalog's own words, escaped here the way React escapes text.
 */
export const escapeHtml = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;');
export const chipItems = (labels: readonly string[]): string => labels.map((label) => `<li>${escapeHtml(label)}</li>`).join('');

export const guideCount = (count: number): string => `${count.toLocaleString('en-US')} ${count === 1 ? 'guide' : 'guides'}`;

// ---- the filter style sheet (unchanged rules; moved here from the 48 generated pages) -----------------------------------------------

const matches = (option: Option, values: readonly string[] | undefined): boolean => values?.some((value) => option.members.includes(value)) ?? false;
/** Space-separated ids of the filter options a card belongs to, or undefined so the attribute is omitted. */
export const tokens = (options: readonly Option[], values: readonly string[] | undefined): string | undefined =>
  options.filter((option) => matches(option, values)).map((option) => option.id).join(' ') || undefined;
export const optionCount = (option: Option, listings: readonly Listing[], pick: (listing: Listing) => readonly string[] | undefined): number =>
  listings.filter((listing) => matches(option, pick(listing))).length;
const hideRule = (group: string, attribute: string, id: string): string =>
  `main:has(#filter-${group}-${id}:checked) :is(article:not([data-${attribute}~=${id}]),section:not(:has([data-${attribute}~=${id}]))){display:none}`;

export function filterCss(listings: readonly Listing[], regions: readonly Region[], speciesOptions: readonly Option[], waterOptions: readonly Option[]): string {
  // With both filters on, a region can hold cards for each choice and none for both. Only those
  // species and water-type pairs get a rule, so no region heading is left with no card under it.
  const pairRules = speciesOptions.flatMap((species) => waterOptions.filter((water) => regions.some((region) => {
    const cards = listings.filter((listing) => listing.region === region.id);
    return cards.some((card) => matches(species, card.species)) && cards.some((card) => matches(water, card.waterTypes))
      && !cards.some((card) => matches(species, card.species) && matches(water, card.waterTypes));
  })).map((water) =>
    `main:has(#filter-species-${species.id}:checked):has(#filter-water-${water.id}:checked) section:not(:has([data-species~=${species.id}][data-water~=${water.id}])){display:none}`));
  // The panel carries the hidden attribute and is shown only by a rule that needs :has(), so a browser
  // that cannot filter (or a blocked style) shows the full list with no dead controls.
  return [
    'main:has(.market-filter) .market-filter[hidden]{display:block!important}',
    // Long pages: a card off screen is laid out only when it comes near the viewport. It stays in the page,
    // in find-in-page and in the accessibility tree; nothing is collapsed or removed.
    'main:has(.market-filter) article{content-visibility:auto;contain-intrinsic-size:auto 13rem}',
    '.market-filter fieldset{border:0;margin:0 0 .5rem;padding:0;min-width:0}',
    '.market-filter label{display:inline-block;margin:0 1rem .35rem 0}',
    '.market-filter summary,.market-filter legend{font-weight:600}',
    '.market-filter summary{cursor:pointer;margin:0 0 .5rem}',
    '.market-filter details:not([open]):has(input:not([id$=-all]):checked) summary::after{content:" (a filter is on)"}',
    ...speciesOptions.map((option) => hideRule('species', 'species', option.id)),
    ...waterOptions.map((option) => hideRule('water', 'water', option.id)),
    ...pairRules,
  ].join('\n');
}
