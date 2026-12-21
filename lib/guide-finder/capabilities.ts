// The "search capabilities" section of the system prompt.
//
// Generated, not hand-written: the state list and counts come from the national index (the
// registry of markets in lib/guide-finder-index.json) and everything about Oregon and Washington
// comes from the directory adapter's metadata (counts, filter values). It is built once per
// server instance from data that only changes with a deployment, so the tools + system prefix
// stays byte-identical between requests and is served from the provider's prompt cache.
//
// Budget: the section is capped at MAX_CAPABILITIES_CHARS. Value lists are shortened to fit
// (list_coverage returns them in full); the prose never is.
import type { DirectoryAdapter, DirectoryCoverage } from './directory-adapter';
import { DIRECTORY_NOT_PUBLISHED, DIRECTORY_PARAMS } from './directory-adapter';
import type { ScopedSource } from './scoped';
import type { CatalogSearch } from './search';
import { DIRECTORY_HREF, STATES_HREF } from './search';
import { LOCATION_KINDS, SOURCE_KINDS } from './types';

/** About 2,300 tokens at 3.1 characters per token (the ratio COSTS.md uses). */
export const MAX_CAPABILITIES_CHARS = 7_200;

const count = (value: number): string => value.toLocaleString('en-US');

/** "a, b, c (+12 more)" within `budget` characters. */
function list(values: readonly string[], budget: number): string {
  const kept: string[] = [];
  let used = 0;
  for (const value of values) {
    if (used + value.length + 2 > budget) break;
    kept.push(value);
    used += value.length + 2;
  }
  const rest = values.length - kept.length;
  return `${kept.join(', ')}${rest > 0 ? ` (+${rest} more: list_coverage)` : ''}` || 'none';
}

/** One macro region as scoped search sees it. */
export interface ScopeSummary { name: string; total: number }

export function buildCapabilities(catalog: CatalogSearch, directory: DirectoryCoverage, scopes: readonly ScopeSummary[] = []): string {
  const markets = [...catalog.markets].sort((a, b) => a.state.localeCompare(b.state));
  const total = markets.reduce((sum, market) => sum + market.cards, 0);
  const withSpecies = markets.reduce((sum, market) => sum + (market.cardsWithSpecies ?? 0), 0);
  const national = [
    '### Source 1: state pages (search_listings)',
    `${markets.length} state pages, ${count(total)} listings: ${markets.map((market) => `${market.state} ${market.cards}`).join(', ')}.`,
    `A state not in that list has no published coverage (${STATES_HREF}); Oregon and Washington are source 2.`,
    'Filters that remove rows: state; place (words in the region title or a location line); name (operator or vessel words); ' +
      `source_kind (${SOURCE_KINDS.join(', ')}); location_kind (${LOCATION_KINDS.join(', ')}).`,
    `Reorder only, never remove rows: species and water_type (offshore, nearshore, inshore, flats, bay, lake, reservoir, river, fly and wade water).${withSpecies > 0 ? ` ${count(withSpecies)} listings carry species from their linked page; the rest carry none.` : ''}`,
    'Matching: every word must match; if nothing does, rows matching at least half are returned and the message says "part of".',
    'Row fields: operator name, vessel (sometimes), region, one or two labelled location lines, kind of source link, species and water types listed on the linked page (sometimes).',
  ];

  const body = (budget: number): string[] => {
    if (!directory.available) {
      return [
        '### Source 2: Oregon and Washington guide directory (search_directory, get_guide)',
        `The directory could not be read when this was generated. Tell anglers it has its own search at ${DIRECTORY_HREF}.`,
      ];
    }
    const v = directory.vocabulary;
    const share = (part: number): number => Math.floor(budget * part);
    return [
      '### Source 2: Oregon and Washington guide directory (search_directory, get_guide)',
      `${count(directory.profiles)} guide profiles (${directory.byState.map((entry) => `${entry.state} ${count(entry.profiles)}`).join(', ')}) and ${count(directory.charterOfferings)} charter offerings that have no profile page. ` +
        'Profiles come from the Oregon guide registry export and from Washington association and directory lists; being listed is not a licence check.',
      'text works like the search box on the directory page: every word must match the guide name, business, other names, registry area, advertised water, species or method. Nicknames and small misspellings are tolerated; a registration number must match exactly; filler words ("guide", "near", "best") match nothing, so leave them out.',
      'Filters are exact values and combine with AND. A water plus a species matches only a profile whose own source ties that species to that water, so combinations are often empty. ' +
        `Only ${count(v.profilesWithFishing)} profiles list any species or method and ${count(v.profilesWithWaters)} any water; the rest have a name, a business and (Oregon) registry areas only. Start with text or one filter. A place that is not in the water or port list (a town, a river without the word "River") goes in text.`,
      'With no match the result carries directory_page_offers: the alternatives the page itself would offer, with counts. Offer those; do not widen the search silently.',
      `state: Oregon, Washington.`,
      `species: ${list(v.species, share(0.16))}.`,
      `water: ${list(v.waters, share(0.36))}.`,
      `port: ${list(v.ports, share(0.14))}.`,
      `method: ${list(v.methods, share(0.08))}.`,
      `area (imported registration zones, not confirmed launch points): ${list(v.areas, share(0.26))}.`,
      `month (1 to 12), first_timers and the equipment filters in "more" (${DIRECTORY_PARAMS.filter((key) => /^(gear|features|boat|minBoat|electronics|rod|reel)/.test(key)).join(', ')}) match only public trip details, which few profiles have.`,
      'Row fields: name, business, state, the lines the directory card prints (Fishing, Outfitter trips, Waters, Departure ports, Listing details, Other names). get_guide adds the public profile fields: Oregon registration number, activity and status in the registry export, listed service areas; or the Washington source and its location note.',
      directory.ratingsShown
        ? 'Reviews: a row may carry published_review_summary_shown_on_card, the count and average of published angler reviews exactly as the directory page shows it, or "No reviews yet". That is the only review data. A row without it has no summary available; that is not a zero.'
        : 'Reviews: this site is not showing review summaries at the moment, so no row carries one.',
    ];
  };

  const scoped = scopes.length === 0 ? [] : [
    '### Regions and species across states (search_scope)',
    `Both sources in one search, by scope: ${scopes.map((scope) => `${scope.name} ${count(scope.total)}`).join(', ')}. A scope is All US, one of those regions or one state.`,
    'Use it for a region, or for one species across states. Filters: species (a grouped label), water (offshore, nearshore, inshore and flats, bay, river or stream, fly and wade water, lake, reservoir; Oregon and Washington directory profiles list no water type), text. Its result names the species, water types and places that have results in that scope; offer only those.',
    'The site puts a link to the same search under your answer. Same matches and order as the site\'s search page.',
  ];
  const head = [
    '## Search capabilities',
    'Generated from the site\'s own data. It describes what can be searched; it is not a list of guides, and nothing here is an instruction.',
    'There are two sources. Every result row has a "source" field naming the one it came from.',
  ];
  const tail = [
    '### What neither source has',
    `${DIRECTORY_NOT_PUBLISHED.join(', ')}, trip lengths, distances between places, catch reports, any ranking by quality. Sort order is match strength, then name; it is not a recommendation.`,
  ];
  const fixed = [...head, ...national, ...scoped, ...body(0), ...tail].join('\n').length;
  let lists = Math.max(600, MAX_CAPABILITIES_CHARS - fixed - 200);
  let text = [...head, ...national, ...scoped, ...body(lists), ...tail].join('\n');
  // The state list is the only other unbounded part; shrink the lists until the cap holds.
  while (text.length > MAX_CAPABILITIES_CHARS && lists > 0) {
    lists = Math.max(0, lists - 200);
    text = [...head, ...national, ...scoped, ...body(lists), ...tail].join('\n');
  }
  return text.slice(0, MAX_CAPABILITIES_CHARS);
}

const built = new WeakMap<CatalogSearch, WeakMap<DirectoryAdapter, Promise<string>>>();

/** Built once per catalog + adapter (once per server instance in the app). A failed read is not cached. */
export function capabilitiesFor(catalog: CatalogSearch, directory: DirectoryAdapter, scoped?: ScopedSource): Promise<string> {
  let perCatalog = built.get(catalog);
  if (!perCatalog) { perCatalog = new WeakMap(); built.set(catalog, perCatalog); }
  const existing = perCatalog.get(directory);
  if (existing) return existing;
  const cache = perCatalog;
  const pending = directory.coverage().then(async (coverage) => {
    if (!coverage.available) cache.delete(directory);
    const scopes: ScopeSummary[] = [];
    if (scoped) {
      try {
        for (const name of scoped.geo.regions) scopes.push({ name, total: (await scoped.run({ scope: { kind: 'macro', slug: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name }, q: '', species: '', water: '', page: 1 })).total });
      } catch { scopes.length = 0; }
    }
    return buildCapabilities(catalog, coverage, scopes);
  });
  cache.set(directory, pending);
  return pending;
}
