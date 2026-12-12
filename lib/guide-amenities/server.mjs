// Server-side read of every published captain checklist, for search filters and the guide-finder chat.
// Public data only (rmg_guide_amenities_public_v1 'batch' returns approved-claim rows); keyed "J:sourceId" with the
// public ids the site uses (OR registration, wa-NNN, national card id).
import {amenitiesEnabled} from './handler.mjs';
import {amenitiesMatch, amenityFacts, amenityNamePhrases, amenityQueryFacts, validAmenities} from './schema.mjs';

const KEY = /^(OR|WA|US):[A-Za-z0-9.&-]{1,100}$/;
const pageSize = 200;
const maxPages = 50;

export function amenitiesKey(jurisdiction, sourceId) { return `${jurisdiction}:${sourceId}`; }

/** Every published checklist: Map "J:sourceId" -> {jurisdiction, sourceId, amenities, facts, updatedAt}. Throws on a bad read. */
export async function readPublishedAmenities(db, signal) {
  const out = new Map();
  let after = null;
  for (let page = 0; page < maxPages; page++) {
    let call = db.rpc('rmg_guide_amenities_public_v1', {p_operation: 'batch', p_input: {after, limit: pageSize}});
    if (signal && typeof call.abortSignal === 'function') call = call.abortSignal(signal);
    const {data, error} = await call;
    if (error || !data || !Array.isArray(data.items) || data.items.length > pageSize) throw new Error('amenities batch unavailable');
    for (const item of data.items) {
      if (!item || !['OR', 'WA', 'US'].includes(item.jurisdiction) || typeof item.sourceId !== 'string' ||
        !KEY.test(amenitiesKey(item.jurisdiction, item.sourceId)) || !validAmenities(item.amenities) ||
        typeof item.updatedAt !== 'string') continue;
      const key = amenitiesKey(item.jurisdiction, item.sourceId);
      if (after !== null && key <= after) throw new Error('amenities batch out of order');
      out.set(key, {jurisdiction: item.jurisdiction, sourceId: item.sourceId, amenities: item.amenities,
        facts: amenityFacts(item.amenities), updatedAt: item.updatedAt});
    }
    if (data.nextCursor === null) return out;
    if (typeof data.nextCursor !== 'string' || !KEY.test(data.nextCursor) || (after !== null && data.nextCursor <= after) || !data.items.length)
      throw new Error('amenities batch cursor invalid');
    after = data.nextCursor;
  }
  throw new Error('amenities batch too large');
}

/**
 * Cached reader bound to a Supabase client factory and env. get() returns the whole map (empty when the feature is off
 * or the read fails, so search keeps working without it); forGuide() one listing; search() the listings whose published
 * facts satisfy every amenity a free-text query mentions ("kids heated boat", "dory", "auto-inflating life jackets") and
 * the captain's own business answers: waters ("Siletz", "Alsea"), species ("steelhead"), trip style ("drift boat"), months,
 * home port ("Lincoln City", or a town a captain typed) and business names.
 */
export function createAmenitiesIndex(createClient, env, {ttlMs = 10 * 60 * 1000, retryMs = 30 * 1000, readTimeoutMs = 20 * 1000,
  now = () => Date.now()} = {}) {
  let cached = null, at = 0, failedAt = -Infinity, pending = null;
  // A read older than two cache periods is never served: a withdrawn checklist leaves search within 2 x ttlMs even while
  // the database is unreachable.
  const usable = () => (cached && now() - at < 2 * ttlMs ? cached : null);
  // One read at a time, bounded by its own timeout (a request's short wait never cancels it: a cold read of thousands of rows
  // finishes in the background and serves the next request). A failed read is not retried for retryMs, so a database outage
  // costs one call per instance per retryMs, not one per search.
  function refresh() {
    const url = env.NEXT_PUBLIC_SUPABASE_URL, key = env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!url || !key) return null;
    pending ??= (async () => {
      try {
        const db = createClient(url, key, {auth: {persistSession: false, autoRefreshToken: false, detectSessionInUrl: false}});
        cached = await readPublishedAmenities(db, typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(readTimeoutMs) : undefined);
        at = now();
      } catch { failedAt = now(); } finally { pending = null; }
      return usable() ?? new Map();
    })();
    return pending;
  }
  // Waits for the shared read until the caller's signal fires; the caller then gets what is cached (or nothing).
  const until = (promise, signal) => !signal ? promise : signal.aborted ? Promise.resolve(usable() ?? new Map()) : new Promise(resolve => {
    const stop = () => resolve(usable() ?? new Map());
    signal.addEventListener('abort', stop, {once: true});
    promise.then(value => { signal.removeEventListener('abort', stop); resolve(value); });
  });
  async function get(signal) {
    if (!amenitiesEnabled(env)) return new Map();
    if (cached && now() - at < ttlMs) return cached;
    const read = now() - failedAt < retryMs ? pending : refresh();
    // Stale while the next read runs: a search never waits on a refresh once something has been read.
    if (usable()) return cached;
    return read ? until(read, signal) : new Map();
  }
  return {
    get,
    async forGuide(jurisdiction, sourceId, signal) { return (await get(signal)).get(amenitiesKey(jurisdiction, sourceId)) ?? null; },
    async search(query, signal) {
      const rows = await get(signal);
      const requirements = amenityQueryFacts(query, amenityNamePhrases([...rows.values()].map(row => row.amenities)));
      if (!requirements.length) return {requirements, keys: null};
      const keys = [];
      for (const [key, row] of rows) if (amenitiesMatch(row.amenities, requirements)) keys.push(key);
      return {requirements, keys};
    },
  };
}
