// Patch 54: the site's review source for ask-anything. Server only.
//
// Reads public.rmg_review_search_v1 (migration 54) with the public key, exactly as the Dock Talk feed reads its function:
// the database decides which reviews are quotable (published, unreported, no disclosed relationship, published profile),
// and only source keys of profiles this deployment publishes are asked for. Scope = the source keys of the states asked for.
// Each row is mapped back to its profile with the feed's own map (lib/dock-talk.ts); a row that maps to nothing is dropped.
// The body goes through publicReviewText, so a quote is an exact substring of the review as the profile shows it.
import 'server-only';
import { createClient } from '@supabase/supabase-js';
import { canonicalPublishedReviewUrl } from '../canonical-share';
import { dockReviewProfiles, partitionSources } from '../dock-talk';
import type { DockProfile } from '../dock-talk';
import { publicReviewText } from '../public-review-text.mjs';
import type { ReviewHit, ReviewQuery, ReviewSource } from '../guide-finder/reviews';

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const WAIT_MS = 2500;

const stateOf = (profile: DockProfile): string => profile.jurisdiction === 'OR' ? 'Oregon' : profile.jurisdiction === 'WA' ? 'Washington' : profile.stateName ?? '';

let byState: Map<string, Record<string, true>[]> | undefined;
let all: Record<string, true>[] | undefined;
function sourceParts(states: readonly string[] | undefined): Record<string, true>[] {
  const profiles = dockReviewProfiles();
  if (!states) return (all ??= partitionSources(profiles.keys()));
  if (!byState) {
    const keys = new Map<string, string[]>();
    for (const [key, profile] of profiles) {
      const state = stateOf(profile);
      if (state) keys.set(state, [...(keys.get(state) ?? []), key]);
    }
    byState = new Map([...keys].map(([state, list]) => [state, partitionSources(list)]));
  }
  return states.flatMap((state) => byState!.get(state) ?? []);
}

/** The live source, or undefined when the deployment cannot read reviews (launch off, no public key). */
export function liveReviewSource(env: Readonly<Record<string, string | undefined>> = process.env): ReviewSource | undefined {
  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  const key = env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (env.RMG_LAUNCH_ENABLED !== 'true' || !url || !key) return undefined;
  return {
    async search(query: ReviewQuery): Promise<ReviewHit[]> {
      const parts = sourceParts(query.states);
      if (parts.length === 0) return [];
      const client = createClient(url, key, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
        global: { fetch: (input, init) => fetch(input, { ...init, cache: 'no-store', signal: AbortSignal.timeout(WAIT_MS) }) },
      });
      const limit = Math.max(1, Math.min(20, Math.trunc(query.limit)));
      const answers = await Promise.all(parts.map((sources) => client.rpc('rmg_review_search_v1', { p_terms: query.terms.slice(0, 8), p_sources: sources, p_limit: limit })));
      const rows: { id: string; source: string; quality: number; body: string; rank: number; at: string }[] = [];
      for (const { data, error } of answers) {
        if (error) throw new Error('review search unavailable');
        if (data === null) return []; // launch control off: nothing is public
        if (!data || !Array.isArray(data.items)) throw new Error('review search unavailable');
        for (const item of data.items) {
          if (!item || typeof item.id !== 'string' || !UUID.test(item.id) || typeof item.review_source !== 'string' || !Number.isInteger(item.quality)
            || item.quality < 1 || item.quality > 5 || typeof item.body !== 'string' || typeof item.published_at !== 'string') continue;
          rows.push({ id: item.id, source: item.review_source, quality: item.quality, body: item.body, rank: Number(item.rank) || 0, at: item.published_at });
        }
      }
      // The parts' rows in the function's own order: rank, then newest, then id.
      rows.sort((a, b) => b.rank - a.rank || (a.at === b.at ? (a.id < b.id ? 1 : -1) : a.at < b.at ? 1 : -1));
      const profiles = dockReviewProfiles();
      const hits: ReviewHit[] = [];
      for (const row of rows.slice(0, limit)) {
        const profile = profiles.get(row.source);
        if (!profile) continue;
        const body = publicReviewText(profile.sourceId, row.id, row.body)?.trim();
        if (!body) continue;
        const href = new URL(canonicalPublishedReviewUrl(profile.profilePath, row.id));
        hits.push({ reviewId: row.id, guideName: profile.guideName, ...(stateOf(profile) ? { state: stateOf(profile) } : {}), profileHref: profile.profilePath, reviewHref: href.pathname + href.hash, rating: row.quality, body });
      }
      return hits;
    },
  };
}
