// Premium sponsored search placement, server only. One gate (the Premium pilot and RMG_PREMIUM_SEARCH_ENABLED), one
// identity rule (premiumListingSource: only a listing shown as its own page can be placed), and the two public database reads:
// rmg_sponsored_search_matches_v1 (is each of these ids placed?) and, patch 25c, rmg_sponsored_national_sources_v1
// (every placed national card, for the server-rendered national search).
import {createClient} from '@supabase/supabase-js';
import {premiumPilotEnabled} from '@/lib/guide-premium/flags';
import {premiumListingSource} from '@/lib/premium-booking/source';

const oregonOrWashington = /^(?:OG\.[0-9]{7}(?:\.[A-Z0-9&]+)?|wa-[0-9]{3,9})$/;
// A national card id (lib/national-profiles/profile-ids.json): never 'OG.'- or 'wa-'-prefixed.
const nationalCard = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function sponsoredSearchEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return premiumPilotEnabled(env) && env.RMG_PREMIUM_SEARCH_ENABLED === 'true';
}

/** The jurisdiction a search card id belongs to, or null for an id no search card can have. */
export function placementJurisdiction(id: string): 'OR' | 'WA' | 'US' | null {
  if (id.length <= 48 && oregonOrWashington.test(id)) return id.startsWith('wa-') ? 'WA' : 'OR';
  if (id.length <= 100 && nationalCard.test(id) && !id.startsWith('wa-')) return 'US';
  return null;
}

function publicDatabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return null;
  return createClient(url, key, {auth: {persistSession: false, autoRefreshToken: false, detectSessionInUrl: false}});
}

export type PlacementResult = {status: 200 | 503; ids: string[]};

/** Which of these search card ids (already validated by placementJurisdiction) are placed now. */
export async function sponsoredPlacements(ids: readonly string[], signal: AbortSignal): Promise<PlacementResult> {
  const sources = new Map<string, string>();
  for (const id of new Set(ids)) {
    const jurisdiction = placementJurisdiction(id);
    const source = jurisdiction && premiumListingSource(jurisdiction, id);
    if (source) sources.set(source, id);
  }
  if (!sources.size) return {status: 200, ids: []};
  const db = publicDatabase();
  if (!db) return {status: 503, ids: []};
  try {
    const {data, error} = await db.rpc('rmg_sponsored_search_matches_v1', {p_sources: [...sources.keys()]}).abortSignal(signal);
    if (error || !Array.isArray(data)) return {status: 503, ids: []};
    return {status: 200, ids: data.flatMap(source => typeof source === 'string' && sources.has(source) ? [sources.get(source)!] : [])};
  } catch {
    return {status: 503, ids: []};
  }
}

/**
 * Every national card placed now (published card ids only). Empty when search placement is off or the read fails:
 * the national search then keeps its ordinary order.
 */
export async function sponsoredNationalCards(signal: AbortSignal): Promise<ReadonlySet<string>> {
  if (!sponsoredSearchEnabled()) return new Set();
  const db = publicDatabase();
  if (!db) return new Set();
  try {
    const {data, error} = await db.rpc('rmg_sponsored_national_sources_v1').abortSignal(signal);
    if (error || !Array.isArray(data)) return new Set();
    return new Set(data.filter((id): id is string => typeof id === 'string' && placementJurisdiction(id) === 'US' &&
      premiumListingSource('US', id) === id));
  } catch {
    return new Set();
  }
}
