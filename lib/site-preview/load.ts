// Patch 43: SERVER ONLY. Everything the website preview shows for one listing, read the way the profile page reads it:
// the listing itself (registry / directory / national card), and the same public reads the profile's own widgets make,
// called in-process through the same handlers (/api/launch public_reviews, /api/guide-offerings public_profile,
// /api/guide-photos read), the published captain facts (rmg_guide_amenities_public_v1) and the claimed flag
// (rmg_listings_claimed_v1). Each read is bounded and optional: one that fails or is switched off leaves its section out.
import {createClient} from '@supabase/supabase-js';
import {handleLaunch} from '@/lib/backend-launch/handler.mjs';
import {handleGuideOfferings} from '@/lib/guide-offerings/handler.mjs';
import {handleGuidePhotos} from '@/lib/guide-photos/handler.mjs';
import {guideAmenities} from '@/lib/guide-amenities-server';
import {listingClaimed} from '@/lib/listing-claimed-server';
import {createLaunchClient, type PublicReviews} from '@/lib/launch-client';
import {parseSubmittedTrips} from '@/lib/public-captain-trips';
import {guideEnrichmentFor} from '@/lib/guide-enrichment';
import {findGuide, guideSlug} from '@/lib/registry';
import {washingtonGuides} from '@/lib/washington';
import {nationalProfilePaths} from '@/lib/national-profiles/profile-paths';
import type {NationalProfile, StateProfiles} from '@/lib/national-profiles/types';
import {washingtonCatalogModerationName, washingtonListedReviewVersion, washingtonReviewVersion} from '@/lib/wa-listed-review-version';
import type {PreviewJurisdiction} from './paths.mjs';

export type PreviewListing = {
  jurisdiction: PreviewJurisdiction; sourceId: string; profilePath: string;
  person?: string; business?: string; captain?: string; state?: string; region?: string; notes?: string; activity?: string;
  locations?: readonly {kind: string; value: string}[]; areas?: readonly string[]; publicWaters?: readonly string[];
  waterTypes?: readonly string[]; species?: readonly string[]; vessel?: string; thin?: boolean;
};

/** The listing behind a preview address, or null (unknown, or a Washington record that is not a listed profile). */
export async function previewListing(jurisdiction: PreviewJurisdiction, id: string): Promise<PreviewListing | null> {
  if (jurisdiction === 'OR') {
    const guide = findGuide(id);
    if (!guide) return null;
    // Only waters the guide advertises on their own website (editorially reviewed); directory listings are left out.
    const advertised = guideEnrichmentFor(guide.registration)?.advertisedWaters.filter(water => water.sourceType === 'operator_site').map(water => water.name) ?? [];
    return {jurisdiction, sourceId: guide.registration, profilePath: `/guides/${guideSlug(guide)}`, person: guide.publicName ?? guide.name,
      business: guide.business ?? undefined, state: 'Oregon', areas: guide.areas, publicWaters: advertised, activity: guide.activity ?? undefined};
  }
  if (jurisdiction === 'WA') {
    const guide = washingtonGuides.find(row => row.id === id);
    return guide ? {jurisdiction, sourceId: guide.id, profilePath: `/washington/${guide.id}`, person: guide.name,
      business: guide.business ?? undefined, state: 'Washington', notes: guide.notes ?? undefined} : null;
  }
  const path = nationalProfilePaths().get(id);
  if (!path) return null;
  const slug = path.split('/')[1];
  if (!/^[a-z]+(?:-[a-z]+)*$/.test(slug)) return null;
  const data = (await import(`@/lib/national-profiles/data/${slug}.json`)).default as unknown as StateProfiles;
  const card: NationalProfile | undefined = data.profiles.find(profile => profile.id === id);
  if (!card) return null;
  return {jurisdiction, sourceId: card.id, profilePath: path, business: card.name, captain: card.captain, state: data.state,
    region: card.region, locations: card.locations, waterTypes: card.waterTypes, species: card.species, vessel: card.vessel, thin: card.thin === true};
}

const READ_MS = 3000;
const env = process.env;
const waDirectorySourceIds = washingtonGuides.map(guide => guide.id);
let waListings: {sourceId: string; listingSha256: string}[] | undefined;
const washingtonListings = () => waListings ??= washingtonGuides.flatMap(({id: sourceId}) => {
  const listingSha256 = washingtonListedReviewVersion(sourceId);
  return listingSha256 ? [{sourceId, listingSha256}] : [];
});
const jsonPost = (path: string, body: unknown) => new Request(`https://site-preview.invalid${path}`, {
  method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body), signal: AbortSignal.timeout(READ_MS)});

async function readReviews(source: {jurisdiction: PreviewJurisdiction; sourceId: string}): Promise<PublicReviews | null> {
  if (env.NEXT_PUBLIC_RMG_LAUNCH_ENABLED !== 'true') return null;
  const client = createLaunchClient({enabled: true, getAccessToken: async () => null,
    fetcher: async (_input, init) => handleLaunch(new Request('https://site-preview.invalid/api/launch', {method: 'POST',
      headers: {'content-type': 'application/json'}, body: typeof init?.body === 'string' ? init.body : '{}', signal: AbortSignal.timeout(READ_MS)}),
    createClient, env, washingtonReviewVersion, washingtonCatalogModerationName, waDirectorySourceIds, nationalProfilePaths())});
  return client.publicReviews(source);
}

async function readTrips(source: {jurisdiction: PreviewJurisdiction; sourceId: string}) {
  if (env.RMG_GUIDE_OFFERINGS_ENABLED !== 'true') return null;
  const response = await handleGuideOfferings(jsonPost('/api/guide-offerings', {operation: 'public_profile', ...source}),
    createClient, env, washingtonListings, nationalProfilePaths());
  if (!response.ok) return null;
  const profile = (await response.json())?.profile;
  if (!profile || profile.jurisdiction !== source.jurisdiction || profile.sourceId !== source.sourceId || profile.attribution !== 'captain_declared') return null;
  return parseSubmittedTrips({vessels: profile.vessels, offerings: profile.offerings});
}

export const photoAddress = (source: {jurisdiction: string; sourceId: string}, id: string) =>
  '/api/guide-photos?' + new URLSearchParams({...source, id}).toString();

async function readPhotos(source: {jurisdiction: PreviewJurisdiction; sourceId: string}) {
  const photosOn = env.NEXT_PUBLIC_RMG_CLAIMS_ENABLED === 'true' && env.RMG_CLAIMS_ENABLED === 'true' && env.RMG_GUIDE_PHOTOS_ENABLED === 'true' &&
    (source.jurisdiction !== 'WA' || (env.RMG_WA_CLAIMS_ENABLED === 'true' && env.RMG_WA_GUIDE_PHOTOS_ENABLED === 'true'));
  if (!photosOn) return null;
  const response = await handleGuidePhotos(new Request('https://site-preview.invalid/api/guide-photos?' + new URLSearchParams(source).toString(),
    {signal: AbortSignal.timeout(READ_MS)}), createClient, env, washingtonReviewVersion, nationalProfilePaths());
  if (!response.ok) return null;
  const list: unknown = await response.json();
  return Array.isArray(list) ? list.filter((photo): photo is {slot: number; id: string} => !!photo && Number.isInteger(photo.slot) &&
    photo.slot >= 0 && photo.slot <= 8 && typeof photo.id === 'string' && /^[0-9a-f-]{36}$/i.test(photo.id)) : null;
}

const settle = <T,>(promise: Promise<T>): Promise<T | null> => promise.catch(() => null);

type Loaded = {amenities: unknown; trips: Awaited<ReturnType<typeof readTrips>>; reviews: PublicReviews | null;
  photos: {slot: number; id: string}[] | null; claimed: boolean | null};
const TTL_MS = 5 * 60_000;
const cache = new Map<string, {at: number; value: Promise<Loaded>}>();

/** The public records of one listing, cached for five minutes per server instance. */
export function previewRecords(listing: PreviewListing): Promise<Loaded> {
  const source = {jurisdiction: listing.jurisdiction, sourceId: listing.sourceId};
  const key = `${source.jurisdiction}:${source.sourceId}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
  const value = Promise.all([
    settle(guideAmenities.forGuide(source.jurisdiction, source.sourceId, AbortSignal.timeout(READ_MS)).then(row => row?.amenities ?? null)),
    settle(readTrips(source)), settle(readReviews(source)), settle(readPhotos(source)),
    settle(listingClaimed.isClaimed(source.jurisdiction, source.sourceId, AbortSignal.timeout(READ_MS))),
  ]).then(([amenities, trips, reviews, photos, claimed]) => ({amenities, trips, reviews, photos, claimed}));
  if (cache.size > 2000) cache.clear();
  cache.set(key, {at: Date.now(), value});
  return value;
}
