// Patch 46: the "Browse by place" strip on the home page (components/HomeWaters.tsx), directly below the hero (patch 48).
// Pure functions over the same scoped-search records /search runs on, so every tile's number is what its page shows:
// - states: a state page's own count (the market's card count; for the Oregon and Washington directory pages, the directory total
//   lib/state-directory.ts heads those pages with), most listings first;
// - fishing towns: where listings say they are based or leave from, ranked by the /search results the tile opens.
// Nothing is invented: a state or town with no listing is never a tile, and with no data at all the strip is not rendered.
import type { ScopeGeo, ScopedRecord } from './scoped-search/core';
import { resolveScope, runScopedSearch, scopedUrl, slugify } from './scoped-search/core';

export type HomePlaceTile = Readonly<{ key: string; label: string; detail?: string; count: number; href: string }>;
export type HomePlaces = Readonly<{ states: HomePlaceTile[]; towns: HomePlaceTile[] }>;
export type HomeStateSource = Readonly<{ state: string; href: string; cards: number | null }>;

export const HOME_STATE_TILES = 6;
export const HOME_TOWN_TILES = 6;
/** A town is a candidate when at least this many listings name it as their place. */
const MIN_LISTINGS_PER_TOWN = 2;
/** Oregon's registry areas are management zones (Cascade Unit, Mid-Coast, ...), not towns; they stay on the Oregon page. */
const NOT_A_TOWN = new Set(['Registry area']);

const total = (records: readonly ScopedRecord[], geo: ScopeGeo, state: string, q = ''): { count: number; href: string } => {
  const scope = resolveScope(state, geo);
  if (!scope || scope.kind !== 'state') return { count: 0, href: '' };
  return { count: runScopedSearch(records, geo, { scope, q, species: '', water: '', page: 1 }, { recover: false }).total, href: scopedUrl({ scope, q }) };
};

/** The states with the most listings, each linking to its own state page. */
export function homeStateTiles(states: readonly HomeStateSource[], records: readonly ScopedRecord[], geo: ScopeGeo, limit = HOME_STATE_TILES): HomePlaceTile[] {
  return states
    .map((entry): HomePlaceTile => ({ key: slugify(entry.state), label: entry.state, count: entry.cards ?? total(records, geo, entry.state).count, href: entry.href }))
    .filter((tile) => tile.count > 0)
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'en'))
    .slice(0, limit);
}

/** "Orange Beach, AL" and "Orange Beach, Alabama" are one town. */
export const townName = (place: string): string => place.replace(/,\s*[A-Za-z .]+$/, '').replace(/\s+/g, ' ').trim();

/** The fishing towns with the most listings, each linking to the /search results for that town in its state. */
export function homeTownTiles(records: readonly ScopedRecord[], geo: ScopeGeo, limit = HOME_TOWN_TILES): HomePlaceTile[] {
  const named = new Map<string, { state: string; town: string; listings: number }>();
  for (const record of records) {
    if (!record.place || NOT_A_TOWN.has(record.placeLabel ?? '')) continue;
    const town = townName(record.place);
    if (!town || slugify(town) === slugify(record.state)) continue;
    const key = `${record.state}|${slugify(town)}`;
    const seen = named.get(key);
    if (seen) seen.listings += 1; else named.set(key, { state: record.state, town, listings: 1 });
  }
  const candidates = [...named.values()]
    .filter((entry) => entry.listings >= MIN_LISTINGS_PER_TOWN)
    .sort((a, b) => b.listings - a.listings || a.town.localeCompare(b.town, 'en'))
    .slice(0, limit * 3);
  const seenHref = new Set<string>();
  return candidates
    .map((entry) => ({ entry, ...total(records, geo, entry.state, entry.town) }))
    .filter(({ count, href }) => count > 0 && href && !seenHref.has(href) && seenHref.add(href))
    .sort((a, b) => b.count - a.count || b.entry.listings - a.entry.listings || a.entry.town.localeCompare(b.entry.town, 'en'))
    .slice(0, limit)
    .map(({ entry, count, href }): HomePlaceTile => ({ key: `${slugify(entry.state)}-${slugify(entry.town)}`, label: entry.town, detail: entry.state, count, href }));
}

export function homePlaces(states: readonly HomeStateSource[], records: readonly ScopedRecord[], geo: ScopeGeo): HomePlaces {
  return { states: homeStateTiles(states, records, geo), towns: homeTownTiles(records, geo) };
}
