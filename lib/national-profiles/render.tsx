import { pendingEngagementPaths } from '@/lib/national-profiles/pending-engagement';
// Profile page for one national card, at /<state-slug>/<card-id>. Server-rendered facts: every line comes from the card's own
// public fields; empty fields render nothing.
// Patch 22: the card can be rated and claimed. It is the review and claim identity (jurisdiction 'US', sourceId = card id), wired
// exactly like an Oregon profile (app/guides/[slug]/page.tsx): GuideEngagement (rating summary, "Rate <name>", reviews, the
// review form) with ClaimProfile inside it, behind the same NEXT_PUBLIC_RMG_LAUNCH_ENABLED / NEXT_PUBLIC_RMG_CLAIMS_ENABLED flags.
// Patch 23a: the approved owner's extras, also exactly as on an Oregon profile and behind the same flags: guide photos
// (RMG_GUIDE_PHOTOS_ENABLED), Premium booking link / website and its editor, the founding-captain offer, and owner replies to reviews.
import type { Metadata } from 'next';
import { BRAND_NAME, canonicalProfileUrl, PUBLIC_ORIGIN } from '@/lib/canonical-share';
import { breadcrumbJson } from '../breadcrumbs';
import { ClaimProfile } from '@/components/launch/ClaimProfile';
import { ClaimCallout } from '@/components/launch/ClaimCallout';
import { nationalClaimName } from '@/components/launch/claim-callout-model';
import { GuideEngagement } from '@/components/launch/GuideEngagement';
import { ProfileSharing } from '@/components/launch/ProfileSharing';
import { PublicBookingLink, PremiumBookingEditor } from '@/components/launch/PremiumBooking';
import { FoundingCaptainClaimDetails } from '@/components/launch/FoundingCaptainOffer';
import { GuidePhotos, GuidePhotoEditor } from '@/components/launch/GuidePhotos';
import { premiumPilotEnabled } from '@/lib/guide-premium/flags';
import { premiumProfileControls } from '@/lib/guide-premium/profile-controls';
import { CaptainTripsEditor } from '@/components/launch/CaptainTripsEditor';
import CaptainTripCards from '@/components/CaptainTripCards';
import GuideAmenitiesLine from '@/components/GuideAmenitiesLine';
import ProfileConfirmationBadge from '@/components/launch/ProfileConfirmationBadge';
import SaveGuideButton from '@/components/SaveGuideButton';
import { regionHref } from '../state-areas';
import { profileWebsiteFacts } from '../guide-finder/operator-facts';
import { operatorFacts } from '../guide-finder/pilot-operator-facts';
import type { LocationKind, NationalProfile, SourceKind, StateProfiles } from './types';

export const locationLabel: Readonly<Record<LocationKind, string>> = {
  departure: 'Trip departure',
  base: 'Operator base',
  'service-area': 'Service area',
  locality: 'Listed locality (not a confirmed departure)',
};
export const sourceLabel: Readonly<Record<SourceKind, string>> = {
  official: 'Official website',
  marketplace: 'Marketplace listing',
  'tourism-directory': 'Tourism directory listing',
  'state-directory': 'State directory listing',
};

/** Link text. A labelled state directory is an agency's public list that names this guide, so the link says which list it is. */
export const sourceText = (source: NationalProfile['sources'][number]): string => !source.label ? sourceLabel[source.kind]
  : source.kind === 'state-directory' ? `Listed in ${source.label}` : `${sourceLabel[source.kind]}: ${source.label}`;
export const speciesLine = 'Species listed on the linked page';
export const waterLine = 'Water types listed on the linked page';
export const speciesNote = "Species and water types come from the listing's linked page and are not verified by Rate Your Guide.";
export const placeNote = 'A listed service area or locality does not identify where a trip departs. It describes the linked listing and is not a confirmed launch point.';
export const inclusionNote = 'Inclusion is not an endorsement or verification.';

export const profilePath = (slug: string, id: string) => `/${slug}/${id}`;
export const findProfile = (data: StateProfiles, id: string) => data.profiles.find((profile) => profile.id === id);
/** Nothing is prebuilt: a profile renders on its first request and is cached. The route 404s any id that is not in the data file. */
export const profileStaticParams = (_data: StateProfiles): { id: string }[] => [];

// Keep place roles distinct. A catalog region or a listed locality is not a launch point.
const listFormat = new Intl.ListFormat('en-US', { type: 'conjunction' });

function profileDescription(state: string, profile: NationalProfile): string {
  const place = profile.locations[0];
  const label = place?.kind === 'locality' ? 'Listed locality' : place && locationLabel[place.kind];
  const location = place ? `${label} — ${place.value}` : `Region — ${profile.region}`;
  const base = `${profile.name} · ${state} fishing guides. ${location}.`;
  // Use whole, attributed labels. Never truncate a name or place to fit the target.
  const labels = profile.species?.length ? profile.species : profile.waterTypes ?? [];
  for (let n = Math.min(3, labels.length); n > 0; n--) {
    const suffix = ` The linked page lists ${listFormat.format(labels.slice(0, n))}.`;
    if (base.length + suffix.length <= 160) return base + suffix;
  }
  return base;
}

export function profileMetadata(data: StateProfiles, profile: NationalProfile): Metadata {
  const url = canonicalProfileUrl(profilePath(data.slug, profile.id));
  const title = `${profile.name} | Fishing guide in ${data.state} | ${BRAND_NAME}`;
  const description = profileDescription(data.state, profile);
  const image = `${PUBLIC_ORIGIN}/share-card.png`;
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: {
      type: 'website', url, title, description, siteName: BRAND_NAME,
      images: [{ url: image, width: 1200, height: 630, alt: `${BRAND_NAME} fishing guide directory` }],
    },
    twitter: { card: 'summary_large_image', title, description, images: [image] },
    robots: profile.thin ? { index: false, follow: true } : { index: true, follow: true },
  };
}

/** The review and claim identity of a national card: jurisdiction US, source id = the permanent card id. */
export const profileSource = (profile: NationalProfile) => ({ jurisdiction: 'US' as const, sourceId: profile.id });

type EngagementEnv = Readonly<Record<string, string | undefined>>;
/** The same switches the Oregon profile reads. */
export function engagementFlags(env: EngagementEnv) {
  return {
    reviews: env.NEXT_PUBLIC_RMG_LAUNCH_ENABLED === 'true',
    claims: env.NEXT_PUBLIC_RMG_CLAIMS_ENABLED === 'true',
    instantPublication: env.RMG_INSTANT_REVIEWS_ENABLED === 'true',
    legacyLivePublication: env.RMG_LEGACY_LIVE_REVIEWS_ENABLED === 'true',
    tripFeatures: env.RMG_TRIP_FEATURES_ENABLED === 'true',
    // Oregon: claimsEnabled && RMG_CLAIMS_ENABLED && RMG_GUIDE_PHOTOS_ENABLED; Premium: claimsEnabled && RMG_CLAIMS_ENABLED && pilot.
    photos: env.NEXT_PUBLIC_RMG_CLAIMS_ENABLED === 'true' && env.RMG_CLAIMS_ENABLED === 'true' && env.RMG_GUIDE_PHOTOS_ENABLED === 'true',
    trips: env.RMG_GUIDE_OFFERINGS_ENABLED === 'true',
    // Migration 28: captain-volunteered boat & comfort checklist (claim form, owner area, public line).
    amenities: env.RMG_GUIDE_AMENITIES_ENABLED === 'true',
    equipment: env.RMG_OWNER_EQUIPMENT_UPDATES_ENABLED === 'true' && env.RMG_TRIP_DISCOVERY_ENABLED === 'true',
    premium: env.NEXT_PUBLIC_RMG_CLAIMS_ENABLED === 'true' && env.RMG_CLAIMS_ENABLED === 'true' && premiumPilotEnabled(env as NodeJS.ProcessEnv),
  };
}

/** What a national card already shows: its name (usually the business) and official website. */
export function profileListing(profile: NationalProfile) {
  return { name: profile.name, businessName: profile.name, website: profile.sources.find((source) => source.kind === 'official')?.url ?? null };
}

/** The claim section with the approved owner's editors (photos, Premium, founding offer), as on an Oregon profile. */
export function claimSection(profile: NationalProfile, path: string, env: EngagementEnv) {
  const flags = engagementFlags(env);
  if (!flags.claims || pendingEngagementPaths.has(path)) return false;
  const source = profileSource(profile);
  const premiumControls = premiumProfileControls(flags.reviews, env as NodeJS.ProcessEnv);
  return <ClaimProfile key={`claim:${profile.id}`} jurisdiction="US" sourceId={profile.id} profilePath={path}
    foundingOffer={flags.premium && premiumControls.checkoutEnabled && <FoundingCaptainClaimDetails {...premiumControls} />}
    premiumEditor={flags.premium ? <PremiumBookingEditor {...source} {...premiumControls} /> : undefined}
    photoEditor={flags.photos ? <GuidePhotoEditor source={source} /> : undefined}
    approvedEditor={flags.trips ? <CaptainTripsEditor key={profile.id} jurisdiction="US" sourceId={profile.id}
      tripFeaturesEnabled={flags.tripFeatures} equipmentUpdatesEnabled={flags.equipment} /> : undefined}
    amenitiesEnabled={flags.amenities && env.RMG_CLAIMS_ENABLED === 'true'} listing={{ ...profileListing(profile), species: profile.species ?? [] }} />;
}

/** Rate (summary, primary "Rate <name>" action, reviews, form) and claim, for one national card. */
export function ProfileEngagement({ profile, path, env }: { profile: NationalProfile; path: string; env: EngagementEnv }) {
  if (pendingEngagementPaths.has(path)) {
    return <p className="muted">Reviews and claims are unavailable for this listing.</p>;
  }
  const flags = engagementFlags(env);
  const source = profileSource(profile);
  const claim = claimSection(profile, path, env);
  // Patch 25a: "Save guide", a secondary action under the Rate button (saved-guides identity: jurisdiction US, sourceId = card id).
  const save = <SaveGuideButton key={`save:${profile.id}`} href={path} name={profile.name} guide={source} />;
  if (!flags.reviews) {
    return <>
      <section className="guide-actions" aria-label="Profile actions">
        <ProfileSharing profilePath={path} guideName={profile.name} reviewAvailable={false}
          primaryAction={<button type="button" className="button guide-rate" disabled aria-describedby="guide-write-status">Rate {profile.name}</button>} />
        <p className="guide-status" id="guide-write-status">Review submissions are closed.</p>
        {save}
      </section>
      {claim}
    </>;
  }
  // Named-water and guide-listed-trip pickers cover Oregon and Washington only, so they stay off for a national card.
  return <GuideEngagement key={profile.id} compactProfile source={source} profilePath={path} guideName={profile.name}
    businessName={profile.name} instantPublication={flags.instantPublication} legacyLivePublication={flags.legacyLivePublication}
    tripFeaturesEnabled={flags.tripFeatures} namedWatersEnabled={false} saveAction={save}>{claim}</GuideEngagement>;
}

export function ProfilePage({ data, profile, env = process.env }: { data: StateProfiles; profile: NationalProfile; env?: EngagementEnv }) {
  const path = profilePath(data.slug, profile.id);
  const json = breadcrumbJson([
    { name: 'Home', path: '/' }, { name: 'States', path: '/states' },
    { name: data.state, path: `/${data.slug}` }, { name: profile.name, path },
  ]);
  const flags = engagementFlags(pendingEngagementPaths.has(path) ? {} : env);
  const showsPlaceNote = profile.locations.some((location) => location.kind === 'locality' || location.kind === 'service-area');
  const showWebsiteFacts = env.RYG_PROFILE_OPERATOR_FACTS === 'true' && !profile.thin;
  const pilot = showWebsiteFacts ? operatorFacts({ origin: 'market', key: path.slice(1) }) : undefined;
  const websiteFacts = showWebsiteFacts && !pilot ? profileWebsiteFacts(path) : [];
  return (
    <main className="home-search" id="top" data-claimed={profile.claimed ? 'true' : undefined}>
      <nav className="crumbs" aria-label="Breadcrumb"><ol>
        <li><a href="/">Home</a></li><li><a href="/states">States</a></li><li><a href={`/${data.slug}`}>{data.state}</a></li><li aria-current="page">{profile.name}</li>
      </ol></nav>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: json }} />
      <div className="profile-hero profile-hero-flow surface-glow">
        <p className="eyebrow">{data.state.toUpperCase()} FISHING GUIDE LISTING</p>
        <h1>{profile.name}</h1>
        {flags.reviews && <ProfileConfirmationBadge key={profile.id} jurisdiction="US" sourceId={profile.id} />}
        {profile.captain && <p className="lead">Captain: {profile.captain}</p>}
        {flags.claims && <ClaimCallout key={`callout:${profile.id}`} jurisdiction="US" sourceId={profile.id} profilePath={path}
          {...nationalClaimName(profile)} claimed={profile.claimed === true} />}
      </div>
      {flags.premium && <PublicBookingLink key={profile.id} {...profileSource(profile)} />}
      <ProfileEngagement profile={profile} path={path} env={env} />
      <article className="directory-panel" aria-label="Key facts">
        {profile.locations.map((location) => (
          <p key={location.kind}>{locationLabel[location.kind]}: {location.value}</p>
        ))}
        <p>Region: {profile.region}, {data.state}</p>
        {profile.vessel && <p>Vessel: {profile.vessel}</p>}
        {profile.species && <p>{speciesLine}: {profile.species.join(', ')}</p>}
        {profile.waterTypes && <p>{waterLine}: {profile.waterTypes.join(', ')}</p>}
        <p className="catalog-links">{profile.sources.map((source) => (
          <a key={source.url} href={source.url} rel="noreferrer">{sourceText(source)}</a>
        ))}</p>
      </article>
      {flags.amenities && <GuideAmenitiesLine jurisdiction="US" sourceId={profile.id} listing={profileListing(profile)} />}
      {flags.trips && <CaptainTripCards jurisdiction="US" sourceId={profile.id} />}
      {profile.ownerDetails?.length ? (
        <section aria-label="Details from the operator">
          {profile.ownerDetails.map((detail) => <p key={detail.label}>{detail.label}: {detail.value}</p>)}
        </section>
      ) : null}
      {(pilot || websiteFacts.length > 0) && (
        <section className="directory-panel" aria-label="Advertised trip details">
          <h2>Advertised trip details</h2>
          {pilot ? (
            <>
              <ul>{pilot.details.map(detail => <li key={detail}>{detail}</li>)}</ul>
              <p><a href={pilot.url} rel="noreferrer">Operator website</a> · Checked <time dateTime={pilot.checked}>{pilot.checked}</time></p>
            </>
          ) : (
            <ul>{websiteFacts.map(fact => (
              <li key={fact.key}>{fact.label} · <a href={fact.url} rel="noreferrer" aria-label={`Operator source for ${fact.label}`}>Operator source</a> · <time dateTime={fact.checked}>{fact.checked}</time></li>
            ))}</ul>
          )}
        </section>
      )}
      {flags.photos && <GuidePhotos source={profileSource(profile)} name={profile.name} profilePath={path} />}
      {profile.reviewsSummary ? <p className="reviews-summary"><a href={profile.reviewsSummary.href}>{profile.reviewsSummary.text}</a></p> : null}
      {(profile.species || profile.waterTypes) && <p className="muted">{speciesNote}</p>}
      {showsPlaceNote && <p className="muted">{placeNote}</p>}
      <p className="muted">{inclusionNote}</p>
      <nav className="state-foot" aria-label="Page links">
        <a href={regionHref(data.slug, profile.regionId)}>More in {profile.region}</a>
        <a href={`/${data.slug}`}>All {data.state} listings</a>
        <a href={`/search?scope=${data.slug}`}>Search {data.state} guides</a>
        <a href="/states">All states</a>
      </nav>
    </main>
  );
}
