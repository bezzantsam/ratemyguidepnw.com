import 'server-only';
import {publicReviewText} from './public-review-text.mjs';
import { createClient } from '@supabase/supabase-js';
import { canonicalPublishedReviewUrl } from './canonical-share';
import { guideSlug, oregonGuides } from './registry';
import { washingtonAllGuides } from './washington';
import { washingtonReviewSource } from './backend-launch/wa-review-source.mjs';
import { washingtonReviewVersion } from './wa-listed-review-version';
import { nationalSearchIndex } from './national-profiles/search-server';

type Profile = {
  jurisdiction: 'OR' | 'WA' | 'US';
  sourceId: string;
  guideName: string;
  profilePath: string;
  /** A national card's state name, shown in place of Oregon or Washington. */
  stateName?: string;
};
export type DockReview = Profile & {
  id: string;
  reviewPath: string;
  score: number;
  body: string | null;
  publishedAt: string;
};
export type DockReviewPage = {
  status: 'ready' | 'unavailable';
  reviews: DockReview[];
  nextCursor: string | null;
  total: number | null;
};

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const timestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;
const emptyPage = (status: DockReviewPage['status']): DockReviewPage => ({ status, reviews: [], nextCursor: null, total: null });

// Patch 45: rmg_dock_talk_reviews_v1 ignores a p_sources object whose JSON text is over 131072 bytes (it then matches nothing, so the
// feed read as empty). Since patch 23b every national card is a source (about 194 kB of keys), so the sources travel in parts below
// that limit, one request per part, and the parts' pages are merged in the RPC's own order (published_at, id descending).
export const DOCK_SOURCE_PART_BYTES = 120_000;
export function partitionSources(keys: Iterable<string>, limit = DOCK_SOURCE_PART_BYTES): Record<string, true>[] {
  const parts: Record<string, true>[] = [];
  let part: Record<string, true> = {};
  let size = 2;
  for (const key of keys) {
    // jsonb text writes each entry as "key": true, with ", " between entries.
    const entry = Buffer.byteLength(JSON.stringify(key)) + 8;
    if (size + entry > limit && size > 2) { parts.push(part); part = {}; size = 2; }
    part[key] = true;
    size += entry;
  }
  if (size > 2) parts.push(part);
  return parts;
}
const timestampParts = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}:\d{2})$/;
/** Microseconds since the epoch, exact (Date keeps only milliseconds). */
function publicationOrder(value: unknown): bigint | null {
  const match = typeof value === 'string' ? timestampParts.exec(value) : null;
  const seconds = match ? Date.parse(match[1] + match[3]) : NaN;
  if (!match || !Number.isFinite(seconds)) return null;
  return BigInt(seconds / 1000) * BigInt(1_000_000) + BigInt((match[2] ?? '').padEnd(6, '0'));
}

function buildDirectory() {
  const profiles = new Map<string, Profile>();
  if (process.env.NEXT_PUBLIC_RMG_LAUNCH_ENABLED === 'true') {
    const seen = new Set<string>();
    for (const guide of oregonGuides) {
      const path = '/guides/' + guideSlug(guide);
      // The public profile route uses the first exact match for this slug.
      if (seen.has(path)) continue;
      seen.add(path);
      profiles.set(guide.registration, {
        jurisdiction: 'OR', sourceId: guide.registration, guideName: guide.publicName ?? guide.name, profilePath: path,
      });
    }
  }
  if (process.env.NEXT_PUBLIC_RMG_LAUNCH_ENABLED === 'true') {
    // Patch 23b: a national card's review source is its card id (never 'OG.' or 'wa-' prefixed).
    for (const card of nationalSearchIndex()) {
      if (!profiles.has(card.id)) profiles.set(card.id, {
        jurisdiction: 'US', sourceId: card.id, guideName: card.name, profilePath: card.path, stateName: card.state,
      });
    }
  }
  for (const guide of washingtonAllGuides) {
    const target = washingtonReviewSource(guide.id, process.env, washingtonReviewVersion);
    if (target) profiles.set(target.sourceId, {
      jurisdiction: 'WA', sourceId: guide.id, guideName: guide.name, profilePath: '/washington/' + guide.id,
    });
  }
  return { profiles, sourceParts: partitionSources(profiles.keys()) };
}

// Only deployment directory data is reusable. Each page rereads publication state.
let directory: ReturnType<typeof buildDirectory> | undefined;

/** Patch 54: review source key -> public profile (the same map the feed uses), for the ask-anything review search. */
export type DockProfile = Profile;
export function dockReviewProfiles(): ReadonlyMap<string, Profile> {
  directory ??= buildDirectory();
  return directory.profiles;
}

function decodeCursor(cursor: string) {
  if (!/^[A-Za-z0-9_-]{1,160}$/.test(cursor)) return null;
  const value = Buffer.from(cursor, 'base64url').toString('utf8');
  if (Buffer.from(value).toString('base64url') !== cursor) return null;
  const [at, id, ...extra] = value.split('|');
  if (extra.length || !timestamp.test(at) || !Number.isFinite(Date.parse(at)) || !uuid.test(id)) return null;
  return { at, id };
}

export async function getPublishedDockReviews(limit = 20, cursor?: string, includeTotal = false): Promise<DockReviewPage> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (process.env.RMG_LAUNCH_ENABLED !== 'true' || !url || !key) return emptyPage('unavailable');
  const before = cursor === undefined ? null : decodeCursor(cursor);
  if (cursor !== undefined && !before) return emptyPage('ready');
  const size = Number.isFinite(limit) ? Math.min(50, Math.max(1, Math.trunc(limit))) : 20;
  directory ??= buildDirectory();
  const { profiles, sourceParts } = directory;
  if (!profiles.size) return emptyPage('unavailable');

  try {
    const client = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { fetch: (input, init) => fetch(input, { ...init, cache: 'no-store' }) },
    });
    const answers = await Promise.all(sourceParts.map(sources => client.rpc('rmg_dock_talk_reviews_v1', {
      p_sources: sources, p_limit: size + 1, p_include_total: includeTotal, p_before_at: before?.at ?? null, p_before_id: before?.id ?? null,
    })));
    const rows: {row: any; order: bigint}[] = [];
    let total: number | null = includeTotal ? 0 : null;
    for (const { data, error } of answers) {
      if (error || !data || !Array.isArray(data.items) || data.items.length > size + 1 ||
        (includeTotal ? !Number.isSafeInteger(data.total) || data.total < data.items.length : data.total !== null)) return emptyPage('unavailable');
      if (total !== null) total += data.total;
      for (const row of data.items) {
        const order = publicationOrder(row?.published_at);
        if (order === null || typeof row.id !== 'string') return emptyPage('unavailable');
        rows.push({ row, order });
      }
    }
    // The RPC's order: newest first, then id descending (lowercase uuid text sorts as PostgreSQL compares uuids).
    rows.sort((a, b) => a.order === b.order ? (a.row.id < b.row.id ? 1 : a.row.id > b.row.id ? -1 : 0) : a.order < b.order ? 1 : -1);
    const reviews: DockReview[] = [];
    for (const { row } of rows.slice(0, size + 1)) {
      const profile = profiles.get(row?.review_source);
      if (!profile || typeof row.id !== 'string' || !uuid.test(row.id) || !Number.isInteger(row.quality)
        || row.quality < 1 || row.quality > 5 || (row.body !== null && typeof row.body !== 'string')
        || typeof row.published_at !== 'string' || !timestamp.test(row.published_at)) return emptyPage('unavailable');
      const href = new URL(canonicalPublishedReviewUrl(profile.profilePath, row.id));
      reviews.push({ ...profile, id: row.id, reviewPath: href.pathname + href.hash,
        score: row.quality, body: publicReviewText(profile.sourceId,row.id,row.body)?.trim() || null, publishedAt: row.published_at });
    }
    const last = reviews[size - 1];
    // Keep PostgreSQL microseconds for keyset comparisons across equal JS milliseconds.
    const nextCursor = reviews.length > size ? Buffer.from(last.publishedAt + '|' + last.id).toString('base64url') : null;
    return { status: 'ready', reviews: reviews.slice(0, size), nextCursor, total };
  } catch {
    return emptyPage('unavailable');
  }
}
