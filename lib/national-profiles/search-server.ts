// Patch 22: server-only access to the national card search. profiles-index.json (3.6 MB) is read here and in the routes
// that import this module, never by a client component; the browser receives only the matches (see search.mjs).
import rows from './profiles-index.json';
import {buildNationalSearchIndex, nationalStateSlug, publicMatch, searchNationalProfiles, type NationalProfileMatch, type NationalSearchEntry, type NationalSearchRow} from './search.mjs';

let index: NationalSearchEntry[] | undefined;
export function nationalSearchIndex(): NationalSearchEntry[] {
  index ??= buildNationalSearchIndex(rows as unknown as NationalSearchRow[]);
  return index;
}

let byId: ReadonlyMap<string, NationalSearchEntry> | undefined;
/** Published national cards by permanent id (unknown ids are skipped), public fields only. */
export function nationalProfilesByIds(ids: readonly string[]): NationalProfileMatch[] {
  byId ??= new Map(nationalSearchIndex().map(entry => [entry.id, entry]));
  return ids.flatMap(id => { const entry = byId!.get(id); return entry ? [publicMatch(entry)] : []; });
}

/** Name search over the published national cards. A state that is not a national state (Oregon, Washington, unknown) matches nothing. */
export function findNationalProfiles(query: string, state?: string | null, limit = 30): NationalProfileMatch[] {
  const all = nationalSearchIndex();
  const stateSlug = state ? nationalStateSlug(all, state) : undefined;
  if (state && !stateSlug) return [];
  return searchNationalProfiles(all, query, {stateSlug, limit});
}
