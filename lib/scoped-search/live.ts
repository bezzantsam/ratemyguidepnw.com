// Server only: the two sources, joined once per server instance. Nothing here reaches the browser:
// /search renders at most 20 rows (PAGE_SIZE) and the form lists at most 20 species choices.
import { directoryEntries } from '@/lib/directory';
import idaho from '@/lib/national-profiles/data/idaho.json';
import macro from '@/lib/national-profiles/macro-regions.json';
import profiles from '@/lib/national-profiles/profiles-index.json';
import { oregonGuides } from '@/lib/registry';
import type { CaptainFacts, IndexedProfile, ScopeGeo, ScopedQuery, ScopedRecord, ScopedResult } from './core';
import { buildRecords, runScopedSearch } from './core';

export const scopeGeo: ScopeGeo = { regions: macro.macro_regions, stateRegion: macro.states };

const hostOf = (url: string): string => { try { return new URL(url).hostname.replace(/^www\./, '').toLowerCase(); } catch { return ''; } };

// Link hosts are used only to confirm that a state-page card and a directory profile are one operator
// (see dedupeRecords); they are never printed and never leave this module. Oregon: the registry's own
// website column. Idaho: the card's source links. Washington lists carry no link, so a Washington match needs the same locality.
const directoryHosts = new Map<string, string[]>(oregonGuides.flatMap((guide) => { const host = hostOf(String((guide as { website?: string }).website ?? '')); return host ? [[guide.registration, [host]] as [string, string[]]] : []; }));
const nationalHosts = new Map<string, string[]>(idaho.profiles.map((profile): [string, string[]] => [profile.id, [...new Set(profile.sources.map((source) => hostOf(source.url)).filter(Boolean))]]));

let cache: ReturnType<typeof buildRecords> | undefined;
export function scopedJoin(): ReturnType<typeof buildRecords> {
  cache ??= buildRecords(
    directoryEntries.map((entry) => ({ ...entry, hosts: directoryHosts.get(entry.id) ?? [] })),
    (profiles as unknown as IndexedProfile[]).map((profile) => ({ ...profile, hosts: nationalHosts.get(profile.id) ?? [] })),
    scopeGeo,
  );
  return cache;
}
export const scopedRecords = (): ScopedRecord[] => scopedJoin().records;
/**
 * sponsored: national card ids with an active Premium placement (lib/guide-premium/sponsored-search.ts), placed first in a browse.
 * captain: published captain facts (lib/scoped-search/captain-live.ts); without them the search runs on the listings alone.
 */
export const searchScoped = (query: ScopedQuery, sponsored?: ReadonlySet<string>, captain?: CaptainFacts): ScopedResult =>
  runScopedSearch(scopedRecords(), scopeGeo, query, { sponsored, ...(captain ? { captain } : {}) });
