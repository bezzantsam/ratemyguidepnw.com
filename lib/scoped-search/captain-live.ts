// Server only: the published "From the captain" facts for search (patch 35), read once per cache period and shared by
// /search and Guide Finder. Kept apart from live.ts so the listing join loads without the database client.
import { guideAmenities } from '@/lib/guide-amenities-server';
import { buildCaptainFacts } from './captain';
import type { CaptainFacts } from './core';
import { scopedJoin, scopedRecords } from './live';

// One CaptainFacts per published read. guideAmenities.get() returns the same Map for its whole cache period (10 minutes,
// one read in flight at a time, paged 200 rows a call), so the per-listing facts and the phrase index are built once per read,
// not per request. A Map that is gone (a newer read) takes its CaptainFacts with it.
const captainCache = new WeakMap<object, CaptainFacts | null>();
/**
 * The published "From the captain" facts for search: the public batch read only (approved claims, published checklists),
 * through the server helper's anon client. Undefined when the feature is off, nothing is published or the read failed or
 * timed out: search then works exactly as before.
 */
export async function captainFacts(signal?: AbortSignal): Promise<CaptainFacts | undefined> {
  try {
    const published = await guideAmenities.get(signal);
    if (published.size === 0) return undefined;
    if (!captainCache.has(published)) captainCache.set(published, buildCaptainFacts(published.values(), scopedRecords(), scopedJoin().pairs) ?? null);
    return captainCache.get(published) ?? undefined;
  } catch {
    return undefined;
  }
}
