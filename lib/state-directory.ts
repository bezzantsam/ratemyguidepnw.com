// Patch 18: the Oregon and Washington directory entry pages share the state page header (hero, scoped search, popular species, places).
// Numbers come from the same scoped-search records /search runs on, so every count, chip and tile here has a /search result behind it.
// Server only (it reads the joined records once per server instance).
import { MAX_POPULAR, guideCount, speciesSearchHref } from './state-page';
import type { Chip, Tile } from './state-page';
import { inScope, normalize, resolveScope, runScopedSearch, scopedUrl, slugify } from './scoped-search/core';
import { scopeGeo, scopedRecords } from './scoped-search/live';

export type DirectoryOverview = { total: number; chips: Chip[]; tiles: Tile[]; subtitle: string };

/** A registry area or town worth a tile: named by two or more guides and not just the state's own name. */
const MIN_GUIDES_PER_PLACE = 2;

export function directoryOverview(slug: 'oregon' | 'washington', state: string): DirectoryOverview {
  const scope = resolveScope(slug, scopeGeo)!;
  const records = scopedRecords();
  const all = runScopedSearch(records, scopeGeo, { scope, q: '', species: '', water: '', page: 1 }, { recover: false });
  const chips = all.speciesChoices.slice(0, MAX_POPULAR).map((choice): Chip => ({ label: choice.label, slug: choice.slug, cards: choice.count, href: speciesSearchHref(slug, choice.label) }));
  const named = new Map<string, number>();
  for (const record of records) if (inScope(record, scope, scopeGeo) && record.place && !normalize(record.place).includes(normalize(state))) named.set(record.place, (named.get(record.place) ?? 0) + 1);
  const tiles = [...named]
    .filter(([, count]) => count >= MIN_GUIDES_PER_PLACE)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([place]): Tile => {
      const found = runScopedSearch(records, scopeGeo, { scope, q: place, species: '', water: '', page: 1 }, { recover: false });
      return { key: slugify(place), label: place, count: found.total, href: scopedUrl({ scope, q: place }) };
    })
    .filter((tile) => tile.count > 0);
  const places = tiles.length;
  const subtitle = `${guideCount(all.total)} listed in ${state}${places ? `, in ${places} ${places === 1 ? 'area' : 'areas'}` : ''}. Each has its own profile page.`;
  return { total: all.total, chips, tiles, subtitle };
}
