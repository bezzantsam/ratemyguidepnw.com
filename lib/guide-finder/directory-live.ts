// The Oregon / Washington directory as the /guides page reads it. SERVER ONLY: this module
// imports the whole directory (lib/directory.ts) and the launch handler. Nothing under
// components/ may import it; tests/guide-finder/directory.test.ts checks that.
//
// Every query below is the site's own exported function, called the way components/UnifiedSearch.tsx
// calls it on /guides, with strict water matching and trip discovery when enabled:
//
//   directoryEntries, charterOfferings      the same arrays app/guides/page.tsx passes to the page
//   parseDirectoryState                     validates the URL parameters and discards unknown values
//   filterDirectoryEntries                  the guide matches, in the page's ordinary order
//   applyDirectoryWaterQuery,
//   filterCharterOfferings                  the "Charter offerings" rows
//   directoryRecoveryOptions                what the empty state offers
//   directoryUrl                            the link to the same search on /guides
//   directoryFisheryFacets,
//   directoryCardListing                    what a result card prints
//   fetchPublicGuideRatings -> handleLaunch the published review summaries, through the same
//                                           client validation and the same /api/launch handler
//                                           (anon key, row-level security, launch flags, the
//                                           Washington review gate), run in-process
//   fetchPublicSearchContributions          public trip evidence, when the page's flags are on
//
// Three pieces of the page are written inline in the client component and are repeated here
// instead of imported; check/site-parity.test.mjs fails if the page's copy changes:
//   1. the argument object for filterDirectoryEntries (UnifiedSearch.tsx, `const filtered`);
//   2. the "Fishing" / "Outfitter trips" label split of a result card (`guideCard`);
//   3. merging trip evidence into the entries (`const entries`).
//   4. (with orwa-enrichment patch 09) the split of a card's facts into sourced lines and claims read
//      from a public page (`claims`, `claimedLabels`, `claimedWaters`). Claims are printed under the
//      site's own label, from its publicPageClaimsLabel() when the application has it and from the
//      same wording kept here when it does not. Without patch 09 no entry carries claims.
// Paid placement ("Sponsored" rows first) is deliberately not applied: results keep the page's ordinary order.
import { createClient } from '@supabase/supabase-js';
import { directoryCardListing } from '@/components/directoryCardDetails';
import { handleLaunch } from '@/lib/backend-launch/handler.mjs';
import { canonicalProfileUrl } from '@/lib/canonical-share';
import type { CharterOffering } from '@/lib/charter-offerings';
import { charterPorts, charterSummary, filterCharterOfferings } from '@/lib/charter-offerings';
import { charterOfferings } from '@/lib/charter-offerings-server';
import type { DirectoryEntry } from '@/lib/directory';
import { directoryEntries } from '@/lib/directory';
import type { DirectoryFilters } from '@/lib/directory-query';
import * as directoryQuery from '@/lib/directory-query';
import {
  applyDirectoryWaterQuery, canonicalFisheryLabel, charterDeparturePorts, directoryDeparturePorts, directoryEntryInState, directoryFisheryFacets,
  directoryMethodSummary, directorySpeciesLabels, directoryTripSummary, filterDirectoryEntries, knownDirectorySpecies, locatedGuidePorts, matchingEditorialFacts,
} from '@/lib/directory-query';
import { directoryRecoveryOptions } from '@/lib/directory-recovery';
import type { DirectoryState } from '@/lib/directory-url';
import { directoryUrl, parseDirectoryState } from '@/lib/directory-url';
import { guideEnrichmentFor } from '@/lib/guide-enrichment';
import { captainTripKey } from '@/lib/public-captain-trips';
import { fetchPublicGuideRatings, guideRatingKey } from '@/lib/public-guide-ratings';
import { fetchPublicSearchContributions } from '@/lib/public-search-contributions';
import { oregonGuides } from '@/lib/registry';
import { washingtonCatalogModerationName, washingtonReviewVersion } from '@/lib/wa-listed-review-version';
import { washingtonGuides } from '@/lib/washington';
import type { Env } from './config';
import type { DirectoryParams, DirectorySite, SiteCharter, SiteGuide, SiteLine, SiteRating, SiteRun, SiteVocabulary } from './directory-adapter';

/** Injected in tests; in the app these are the real handler and the real Supabase client factory. */
export interface LiveDeps {
  entries: DirectoryEntry[];
  charters: CharterOffering[];
  launch: (request: Request, env: Env) => Promise<Response>;
  now: () => number;
}

const waDirectorySourceIds = washingtonGuides.map((guide) => guide.id);
const defaults: LiveDeps = {
  entries: directoryEntries,
  charters: charterOfferings,
  // Exactly what app/api/launch/route.ts does with an incoming request.
  launch: (request, env) => handleLaunch(request, createClient, env as NodeJS.ProcessEnv, washingtonReviewVersion, washingtonCatalogModerationName, waDirectorySourceIds),
  now: Date.now,
};

const EVIDENCE_TTL_MS = 5 * 60_000;
const READ_TIMEOUT_MS = 2_500;
const EVIDENCE_TIMEOUT_MS = 8_000;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// Same derivation as UnifiedSearch.tsx.
const guideSource = ({ id, href }: { id: string; href: string }) => ({ jurisdiction: href.startsWith('/washington/') ? 'WA' as const : 'OR' as const, sourceId: id });

/** The page passes `undefined` for an unset filter; an absent key reads the same and satisfies exactOptionalPropertyTypes. */
function compact<T extends object>(value: { [K in keyof T]: T[K] | undefined }): T {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)) as T;
}

/** The argument object the page passes to filterDirectoryEntries in browse mode. */
export function pageFilters(state: DirectoryState, tripDiscovery: boolean): DirectoryFilters {
  const { query: q, state: region, area, waterway, departurePort, species, method, gear, features, boat, firstTimers, minBoatLengthFt, electronics, rod, reel, month, unavailableFilter } = state;
  return compact<DirectoryFilters>({
    state: region, sourceZone: area, advertisedWater: waterway, departurePort, strictWater: true, species, method, gear, features, boat, firstTimers, minBoatLengthFt, electronics, rod, reel, month, unavailableFilter, query: q, identityOnly: false, tackleDiscovery: tripDiscovery,
  });
}

const slug = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export interface PublicPageClaims { sourceKind: 'operator_site' | 'third_party_directory'; observedOn: string; species: string[]; waters: string[]; methods: string[] }

/** The wording of orwa-enrichment patch 09 (lib/directory-query.ts). Used only when the application does not export the helpers. */
export const CLAIMS_HEADING = 'Advertised fishing, not verified';
export const CLAIMS_WORDING = {
  operator_site: 'Advertised on the guide’s own website, not verified by Rate Your Guide',
  third_party_directory: 'Listed on a public directory page, not verified by Rate Your Guide',
  noteOperator: 'Advertised on the guide’s own public website',
  noteDirectory: 'Listed for this guide on a public directory or marketplace page',
  noteTail: '. Rate Your Guide has not verified these details. They are not a licence check, not an endorsement and not a statement from the captain. Confirm current trips with the guide.',
} as const;
// Read by name at run time: the import compiles and bundles whether or not patch 09 is applied.
const siteHelper = <T>(name: string): T | undefined => {
  const value = (directoryQuery as unknown as Record<string, unknown>)[name];
  return typeof value === 'function' ? (value as T) : undefined;
};
export function claimsLabel(kind: PublicPageClaims['sourceKind']): string {
  return siteHelper<(kind: PublicPageClaims['sourceKind']) => string>('publicPageClaimsLabel')?.(kind) ?? CLAIMS_WORDING[kind];
}
export function claimsNote(claims: Pick<PublicPageClaims, 'sourceKind' | 'observedOn'>): string {
  return siteHelper<(claims: Pick<PublicPageClaims, 'sourceKind' | 'observedOn'>) => string>('publicPageClaimsNote')?.(claims)
    ?? `${claims.sourceKind === 'operator_site' ? CLAIMS_WORDING.noteOperator : CLAIMS_WORDING.noteDirectory}, as read on ${claims.observedOn}${CLAIMS_WORDING.noteTail}`;
}

export function createLiveSite(env: () => Env = () => process.env, overrides: Partial<LiveDeps> = {}): DirectorySite {
  const deps: LiveDeps = { ...defaults, ...overrides };
  const byId = new Map(deps.entries.map((entry) => [entry.id, entry] as const));
  const oregonById = new Map(oregonGuides.map((guide) => [guide.registration, guide] as const));
  const washingtonById = new Map(washingtonGuides.map((guide) => [guide.id, guide] as const));
  const guidePorts = deps.charters.length ? locatedGuidePorts(deps.entries) : [];
  const charterCities = deps.charters.flatMap(charterPorts);

  // The page's flags, read the way app/guides/page.tsx reads them.
  const launchEnabled = (): boolean => env().NEXT_PUBLIC_RMG_LAUNCH_ENABLED === 'true';
  const tripDiscovery = (): boolean => launchEnabled() && env().RMG_TRIP_DISCOVERY_ENABLED === 'true';
  const captainEvidence = (): boolean => tripDiscovery() && env().RMG_GUIDE_OFFERINGS_ENABLED === 'true';

  /** The site's client helpers post to /api/launch; here the same request goes straight to the same handler. */
  const request = (timeoutMs: number): typeof fetch => async (_input, init) => deps.launch(new Request('https://guide-finder.invalid/api/launch', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof init?.body === 'string' ? init.body : '{}',
    signal: AbortSignal.timeout(timeoutMs),
  }), env());

  let evidence: { at: number; entries: DirectoryEntry[] } | undefined;
  async function entries(): Promise<DirectoryEntry[]> {
    if (!tripDiscovery()) return deps.entries;
    if (evidence && deps.now() - evidence.at < EVIDENCE_TTL_MS) return evidence.entries;
    try {
      const signal = AbortSignal.timeout(EVIDENCE_TIMEOUT_MS);
      const call = request(EVIDENCE_TIMEOUT_MS);
      const [reports, captainReports] = await Promise.all([
        fetchPublicSearchContributions(signal, 'angler', call),
        captainEvidence() ? fetchPublicSearchContributions(signal, 'captain', call) : undefined,
      ]);
      // UnifiedSearch.tsx, `const entries`: an empty projection supersedes older offerings.
      const merged = deps.entries.map((entry) => {
        const key = captainTripKey(guideSource(entry));
        const anglerTrips = reports.byGuide.get(key) ?? [];
        return { ...entry, anglerTrips, ...(captainReports ? { captainEvidence: captainReports.byGuide.get(key) ?? [] } : {}) };
      });
      evidence = { at: deps.now(), entries: merged };
      return merged;
    } catch {
      return deps.entries; // the page shows the plain directory while evidence is unavailable
    }
  }

  function applied(state: DirectoryState, resolved: DirectoryFilters | null): DirectoryParams {
    const water = resolved?.advertisedWater ?? state.waterway;
    const query = resolved ? resolved.query : state.query;
    const port = resolved?.departurePort ?? state.departurePort;
    const region = resolved && resolved.state !== 'All' ? resolved.state : state.state;
    return {
      ...(query.trim() ? { q: query.trim() } : {}),
      ...(region !== 'All' ? { state: region } : {}),
      ...(state.area !== 'All areas' ? { area: state.area } : {}),
      ...(water !== 'All advertised waters' ? { water } : {}),
      ...(port ? { port } : {}),
      ...(state.species !== 'All species' ? { species: state.species } : {}),
      ...(state.method !== 'All methods' ? { method: state.method } : {}),
      ...(state.gear ? { gear: state.gear } : {}),
      ...(state.features?.length ? { features: state.features.join(',') } : {}),
      ...(state.boat ? { boatMake: state.boat.make, ...(state.boat.model ? { boatModel: state.boat.model } : {}) } : {}),
      ...(state.firstTimers || resolved?.firstTimers ? { firstTimers: '1' } : {}),
      ...(state.minBoatLengthFt ? { minBoatLength: String(state.minBoatLengthFt) } : {}),
      ...(state.electronics ? { electronicsCategory: state.electronics.categoryId, ...(state.electronics.brand ? { electronicsBrand: state.electronics.brand } : {}), ...(state.electronics.productId ? { electronicsModel: state.electronics.productId } : {}) } : {}),
      ...(state.rod ? { rodBrand: state.rod.brand, ...(state.rod.model ? { rodModel: state.rod.model } : {}) } : {}),
      ...(state.reel ? { reelBrand: state.reel.brand, ...(state.reel.model ? { reelModel: state.reel.model } : {}) } : {}),
      ...(state.month ? { month: MONTHS[state.month - 1] ?? String(state.month) } : {}),
    };
  }

  function charterRow(offer: CharterOffering, position: number): SiteCharter {
    // components/UnifiedSearch.tsx, `charterResults`: the same parts in the same order, without the outbound link.
    const summary = [
      charterSummary(offer), offer.boat ? 'By request' : '', offer.businessId ? 'Operator team' : '',
      offer.namedGuide ? `Named guide: ${offer.namedGuide}` : '', ...(offer.waters ?? []),
    ].filter(Boolean).join(' · ');
    return {
      id: `${slug(offer.operator)}-${slug(offer.city)}-${position}`,
      operator: offer.operator,
      ...(offer.boat ? { boat: offer.boat } : {}),
      city: `${offer.operatorBaseOnly ? 'Operator base: ' : ''}${offer.city}`,
      state: offer.state,
      summary,
      url: directoryUrl({ query: offer.operator, state: offer.state, area: 'All areas', waterway: 'All advertised waters', species: 'All species', method: 'All methods', page: 1 }),
    };
  }

  async function run(params: DirectoryParams): Promise<SiteRun> {
    const all = await entries();
    const discovery = tripDiscovery();
    const search = `?${new URLSearchParams(params as Record<string, string>).toString()}`;
    const state = parseDirectoryState(search, all, deps.charters, false, discovery, true);
    const filters = pageFilters(state, discovery);
    const guides = filterDirectoryEntries(all, filters, charterCities);
    const resolved = applyDirectoryWaterQuery(all, filters);
    // UnifiedSearch.tsx, `matchingCharters`.
    const charters = resolved ? filterCharterOfferings(deps.charters, compact<DirectoryState>({
      ...state, state: resolved.state === 'Oregon' || resolved.state === 'Washington' ? resolved.state : state.state, query: resolved.query, waterway: resolved.advertisedWater, firstTimers: resolved.firstTimers,
      species: resolved.species ?? state.species, method: resolved.method ?? state.method, departurePort: resolved.departurePort,
    }), guidePorts, discovery) : [];
    return {
      applied: applied(state, resolved),
      unavailable: Boolean(state.unavailableFilter),
      url: directoryUrl({ ...state, page: 1 }),
      guides,
      charters: charters.map((offer) => charterRow(offer, deps.charters.indexOf(offer))),
      alternatives: guides.length + charters.length > 0 ? [] : directoryRecoveryOptions(all, state, discovery, true).map((option) => ({ label: option.label, count: option.count })),
    };
  }

  function claimsOf(entry: DirectoryEntry): PublicPageClaims | undefined {
    const claims = (entry as { publicPageClaims?: Partial<PublicPageClaims> }).publicPageClaims;
    if (!claims || (claims.sourceKind !== 'operator_site' && claims.sourceKind !== 'third_party_directory')) return undefined;
    const list = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []);
    return { sourceKind: claims.sourceKind, observedOn: typeof claims.observedOn === 'string' ? claims.observedOn : '', species: list(claims.species), waters: list(claims.waters), methods: list(claims.methods) };
  }

  function cardLines(guide: SiteGuide, state: string): SiteLine[] {
    const entry = byId.get(guide.id);
    if (!entry) return [];
    const scope = state === 'Oregon' || state === 'Washington' ? state : 'All';
    const rows = matchingEditorialFacts(entry, { state: scope, sourceZone: 'All areas', advertisedWater: 'All advertised waters', query: '' });
    // UnifiedSearch.tsx with patch 09: a claim read from a public page is taken off the plain lines and printed on its own labelled line.
    const claims = claimsOf(entry);
    const { species: targets, methods, trips, waters: allWaters } = directoryFisheryFacets(entry, scope);
    const waters = claims ? allWaters.filter((water) => !claims.waters.includes(water)) : allWaters;
    const claimedWaters = claims ? allWaters.filter((water) => claims.waters.includes(water)) : [];
    const listing = directoryCardListing(entry, rows, scope, waters);
    // UnifiedSearch.tsx, `guideCard`.
    const displayMethods = methods.flatMap((label) => directoryMethodSummary(label) ?? []);
    const labels = [...new Set([...targets, ...displayMethods, ...trips.flatMap((label) => directoryTripSummary(label) ?? [])])];
    const outfitterLabels = labels.filter((label) => entry.businessAdvertisedOfferings?.some((value) => value === label || directoryMethodSummary(value) === label));
    const claimed = new Set(claims ? [...claims.species, ...claims.methods] : []);
    const fishingLabels = labels.filter((label) => !outfitterLabels.includes(label) && !claimed.has(label));
    const claimedLabels = labels.filter((label) => !outfitterLabels.includes(label) && claimed.has(label));
    const lines: SiteLine[] = [];
    if (listing.hasListingDetails) {
      if (listing.amenities.length) lines.push({ label: 'Listing details', value: listing.amenities.join(' · ') });
      if (listing.waters.length) lines.push({ label: 'Waters', value: listing.waters.join(' · ') });
      if (listing.ports.length) lines.push({ label: 'Departure ports', value: listing.ports.join(' · ') });
    }
    if (entry.searchAliases.length) lines.push({ label: 'Other names', value: [...new Set(entry.searchAliases)].join(' · ') });
    if (scope !== 'All' && !directoryEntryInState(entry, scope)) lines.push({ label: 'Listing', value: `${scope} fishing offering` });
    if (fishingLabels.length) lines.push({ label: 'Fishing', value: fishingLabels.join(' · ') });
    if (outfitterLabels.length) lines.push({ label: 'Outfitter trips', value: outfitterLabels.join(' · ') });
    if (!listing.hasListingDetails && waters.length) lines.push({ label: 'Waters', value: (listing.waters.length ? listing.waters : waters.slice(0, 3)).join(' · ') });
    if (claims && (claimedLabels.length > 0 || claimedWaters.length > 0)) {
      lines.push({
        label: claimsLabel(claims.sourceKind),
        value: [...claimedLabels, ...(claimedWaters.length ? [`Waters: ${claimedWaters.slice(0, 3).join(', ')}${claimedWaters.length > 3 ? ` and ${claimedWaters.length - 3} more` : ''}`] : [])].join(' · '),
        unverified: true,
      });
    }
    return lines;
  }

  function profileLines(guide: SiteGuide): SiteLine[] {
    const entry = byId.get(guide.id);
    if (!entry) return [];
    const lines: SiteLine[] = [];
    const oregon = oregonById.get(guide.id);
    const washington = washingtonById.get(guide.id);
    if (oregon) {
      // app/guides/[slug]/page.tsx, "Registration details".
      lines.push({ label: 'Oregon registration', value: [oregon.registration, oregon.activity].filter(Boolean).join(' · ') });
      lines.push({ label: 'Source', value: 'Oregon guide registry export. Current license status unconfirmed.' });
      if (oregon.sourceStatus) lines.push({ label: 'Status in the historical export', value: oregon.sourceStatus });
      if (oregon.areas.length) lines.push({ label: `Listed service areas (${oregon.areas.length})`, value: oregon.areas.join(' · ') });
    } else if (washington) {
      // app/washington/[id]/page.tsx, "Directory information".
      lines.push({ label: 'Source', value: `${washington.source}. This source listing does not constitute verification of an active guide license.` });
      lines.push({ label: 'Location / notes', value: washington.notes || 'Washington (specific area not listed)' });
    }
    // components/GuideEnrichmentPanel.tsx.
    const waters = guideEnrichmentFor(guide.id)?.advertisedWaters.map((water) => water.name) ?? [];
    if (waters.length) lines.push({ label: 'Publicly advertised fishing waters', value: waters.join(' · ') });
    lines.push(...cardLines(guide, 'All').filter((line) => !line.unverified && (line.label !== 'Waters' || waters.length === 0)));
    // components/GuideEnrichmentPanel.tsx with patch 09, section "Advertised fishing, not verified".
    const claims = claimsOf(entry);
    if (claims) {
      const heading = CLAIMS_HEADING;
      if (claims.species.length) lines.push({ label: `${heading}: Species`, value: claims.species.join(' · '), unverified: true });
      if (claims.waters.length) lines.push({ label: `${heading}: Waters`, value: claims.waters.join(' · '), unverified: true });
      if (claims.methods.length) lines.push({ label: `${heading}: Methods`, value: claims.methods.join(' · '), unverified: true });
      lines.push({ label: `${heading}: Source`, value: claimsNote(claims), unverified: true });
    }
    return lines;
  }

  async function ratings(guides: readonly SiteGuide[]): Promise<ReadonlyMap<string, SiteRating>> {
    const sources = guides.map(guideSource);
    const summaries = await fetchPublicGuideRatings(sources, AbortSignal.timeout(READ_TIMEOUT_MS), request(READ_TIMEOUT_MS));
    const byGuide = new Map<string, SiteRating>();
    for (const guide of guides) {
      const summary = summaries.get(guideRatingKey(guideSource(guide)));
      if (summary) byGuide.set(guide.id, { count: summary.count, averageQuality: summary.averageQuality });
    }
    return byGuide;
  }

  let vocabularyCache: SiteVocabulary | undefined;
  function vocabulary(): SiteVocabulary {
    if (vocabularyCache) return vocabularyCache;
    const unique = (values: string[]): string[] => [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b));
    const facets = deps.entries.map((entry) => directoryFisheryFacets(entry, 'All'));
    vocabularyCache = {
      species: unique([...facets.flatMap((facet) => directorySpeciesLabels(facet.species)), ...deps.charters.flatMap((offer) => directorySpeciesLabels(offer.species ? [offer.species] : []))]),
      methods: unique([...facets.flatMap((facet) => facet.methods), ...deps.charters.flatMap((offer) => (offer.method ? [offer.method] : []))].flatMap((label) => directoryMethodSummary(label) ?? [])),
      waters: unique([...facets.flatMap((facet) => facet.waters), ...deps.charters.flatMap((offer) => [...(offer.waterway ? [offer.waterway] : []), ...(offer.waters ?? [])])]),
      ports: unique([...directoryDeparturePorts(deps.entries, 'All', false), ...deps.charters.flatMap(charterDeparturePorts)]),
      areas: unique(deps.entries.flatMap((entry) => entry.areas)),
      profilesWithFishing: facets.filter((facet) => facet.species.length + facet.methods.length + facet.trips.length > 0).length,
      profilesWithWaters: facets.filter((facet) => facet.waters.length > 0).length,
    };
    return vocabularyCache;
  }

  return {
    guides: entries,
    charterCount: () => deps.charters.length,
    run,
    cardLines,
    profileLines,
    // The pattern middleware.ts and the sitemap use for an indexable guide profile.
    isProfilePath: (path) => { try { canonicalProfileUrl(path); return true; } catch { return false; } },
    speciesLabel: (text) => (knownDirectorySpecies(text) ? canonicalFisheryLabel(text) : undefined),
    ratingsShown: launchEnabled,
    ratings,
    vocabulary,
  };
}
