// Patch 39: does a listing have an approved owner? Public read of rmg_listings_claimed_v1 (migration 39) with the
// publishable key. The reply is only the subset of the listing ids sent that have an approved owner: no claimant,
// claim id or date. Used server-side by the profile page to hide "I'm <name> — claim this profile".
const KEY = /^(OR|WA|US):[A-Za-z0-9.&-]{1,100}$/;
export const MAX_LISTINGS = 200;

/** The claimed subset as a Set of "J:sourceId" keys. Throws on any error or malformed reply. */
export async function readClaimedListings(db, listings, signal) {
  if (!Array.isArray(listings) || listings.length > MAX_LISTINGS) throw new Error('too many listings');
  let call = db.rpc('rmg_listings_claimed_v1', {p_listings: listings.map(({jurisdiction, sourceId}) => ({jurisdiction, sourceId}))});
  if (signal && typeof call.abortSignal === 'function') call = call.abortSignal(signal);
  const {data, error} = await call;
  if (error || !data || !Array.isArray(data.claimed) || data.claimed.length > listings.length) throw new Error('claimed read unavailable');
  const sent = new Set(listings.map(item => `${item.jurisdiction}:${item.sourceId}`));
  const out = new Set();
  for (const item of data.claimed) {
    const key = `${item?.jurisdiction}:${item?.sourceId}`;
    if (!KEY.test(key) || !sent.has(key)) throw new Error('claimed read malformed');
    out.add(key);
  }
  return out;
}

/**
 * Per-listing reader with a short cache (profile pages revalidate every 10 minutes anyway).
 * isClaimed() resolves true / false, or null when the answer is unknown (no database settings, migration 39 not
 * installed, an error): the caller then falls back to the older public signal.
 */
export function createClaimedReader(createClient, env, {ttlMs = 5 * 60 * 1000, now = () => Date.now()} = {}) {
  const cache = new Map();
  return {
    async isClaimed(jurisdiction, sourceId, signal) {
      const key = `${jurisdiction}:${sourceId}`;
      if (!KEY.test(key)) return null;
      const hit = cache.get(key);
      if (hit && now() - hit.at < ttlMs) return hit.value;
      const url = env.NEXT_PUBLIC_SUPABASE_URL, apiKey = env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
      if (!url || !apiKey) return null;
      try {
        const db = createClient(url, apiKey, {auth: {persistSession: false, autoRefreshToken: false, detectSessionInUrl: false}});
        const value = (await readClaimedListings(db, [{jurisdiction, sourceId}], signal)).has(key);
        if (cache.size > 5000) cache.clear();
        cache.set(key, {value, at: now()});
        return value;
      } catch { return null; }
    },
  };
}
