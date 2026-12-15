import ProfileConfirmationBadge from '@/components/launch/ProfileConfirmationBadge';
import {PublicBookingLink,PremiumBookingEditor} from '@/components/launch/PremiumBooking';
import {premiumProfileControls} from '@/lib/guide-premium/profile-controls';
import {FoundingCaptainClaimDetails} from '@/components/launch/FoundingCaptainOffer';
import {premiumPilotEnabled} from '@/lib/guide-premium/flags';
import {GuidePhotos,GuidePhotoEditor} from '@/components/launch/GuidePhotos';
import Link from 'next/link';
import {notFound} from 'next/navigation';
import CaptainTripCards from '@/components/CaptainTripCards';
import GuideAmenitiesLine from '@/components/GuideAmenitiesLine';
import GuideEnrichmentPanel,{ListedTripSummary} from '@/components/GuideEnrichmentPanel';
import {listingDetailsFor} from '@/lib/guide-enrichment';
import ReturnToResults from '@/components/ReturnToResults';
import SaveGuideButton from '@/components/SaveGuideButton';
import {AuthCheck} from '@/components/launch/AuthCheck';
import {ClaimProfile} from '@/components/launch/ClaimProfile';
import {ClaimCallout} from '@/components/launch/ClaimCallout';
import {CaptainTripsEditor} from '@/components/launch/CaptainTripsEditor';
import {GuideEngagement} from '@/components/launch/GuideEngagement';
import {ProfileSharing} from '@/components/launch/ProfileSharing';
import {profileShareMetadata} from '@/lib/canonical-share';
import {findGuide, guideSlug, oregonNameQualifier} from '@/lib/registry';
import {washingtonRecordForOregon} from '@/lib/washington';

// Generate profile pages on first request; avoid thousands of build-time routes.
export const revalidate = 600;
export function generateStaticParams(){return [] as {slug:string}[];}

type ProfileParams = {params: Promise<{slug:string}>};

export async function generateMetadata({params}: ProfileParams) {
  const {slug} = await params;
  const guide = findGuide(slug);
  if (!guide) notFound();
  return profileShareMetadata(`/guides/${guideSlug(guide)}`, guide.publicName ?? guide.name, guide.business, oregonNameQualifier(guide));
}

export default async function Page({params}: ProfileParams) {
  const {slug} = await params;
  const guide = findGuide(slug);
  if (!guide) notFound();
  const path = `/guides/${guideSlug(guide)}`;
  const washington = washingtonRecordForOregon(guide.registration);
  const publicName = guide.publicName ?? guide.name;
  const reviewName = guide.registration === 'OG.0002193' ? 'Rod' : publicName;
  const listing=listingDetailsFor(guide);
  const save=<SaveGuideButton key={`save:${guide.registration}`} href={path} name={publicName} guide={{jurisdiction:'OR',sourceId:guide.registration}}/>;
  const enabled = process.env.NEXT_PUBLIC_RMG_LAUNCH_ENABLED === 'true';
  const claimsEnabled = process.env.NEXT_PUBLIC_RMG_CLAIMS_ENABLED === 'true';
  const tripsEnabled = process.env.RMG_GUIDE_OFFERINGS_ENABLED === 'true';
  const amenitiesEnabled = process.env.RMG_GUIDE_AMENITIES_ENABLED === 'true';
  const tripEditor = tripsEnabled
    ? <CaptainTripsEditor key={guide.registration} sourceId={guide.registration}
        tripFeaturesEnabled={process.env.RMG_TRIP_FEATURES_ENABLED==='true'}
        equipmentUpdatesEnabled={process.env.RMG_OWNER_EQUIPMENT_UPDATES_ENABLED==='true'&&process.env.RMG_TRIP_DISCOVERY_ENABLED==='true'}/> : undefined;
  const photosEnabled=claimsEnabled&&process.env.RMG_CLAIMS_ENABLED==='true'&&process.env.RMG_GUIDE_PHOTOS_ENABLED==='true';
  const premiumEnabled=claimsEnabled&&process.env.RMG_CLAIMS_ENABLED==='true'&&premiumPilotEnabled();
  const photoSource={jurisdiction:'OR' as const,sourceId:guide.registration};
  const premiumControls=premiumProfileControls(enabled);
  const claim = claimsEnabled && <ClaimProfile key={guide.registration} sourceId={guide.registration} profilePath={path}
    foundingOffer={premiumEnabled&&premiumControls.checkoutEnabled&&<FoundingCaptainClaimDetails {...premiumControls}/>}
    premiumEditor={premiumEnabled?<PremiumBookingEditor {...photoSource} {...premiumControls}/>:undefined}
    photoEditor={photosEnabled?<GuidePhotoEditor source={photoSource}/>:undefined}
    approvedEditor={tripEditor} amenitiesEnabled={amenitiesEnabled&&process.env.RMG_CLAIMS_ENABLED==='true'}
    listing={{businessName:guide.business,waters:guide.areas}}/>;

  const registration = (
    <section className="guide-registration" aria-labelledby="registration-heading">
      <h2 id="registration-heading">Registration details</h2>
      <p><strong>Oregon registration {guide.registration}</strong>{guide.activity && <> · {guide.activity}</>}</p>
      <p className="guide-source">Source: Oregon guide registry export. Current license status unconfirmed.</p>
      <details><summary>Registration source and verification</summary>
        {guide.sourceStatus && <p>Status in the historical export: <strong>{guide.sourceStatus}</strong>.</p>}
        <Link href="/guides/verification">How verification works</Link>
        {!claimsEnabled && <p><Link href={`/claim/${guide.registration}`}>About claiming this profile</Link></p>}
      </details>
      {guide.areas.length > 0 && <details><summary>Listed service areas ({guide.areas.length})</summary>
        <ul className="guide-areas">{guide.areas.map(area=><li key={area}>{area}</li>)}</ul>
      </details>}
    </section>
  );

  return <main className="oregon-profile">
    <ReturnToResults/>
    <div className="guide-identity profile-hero surface-glow">
      <p className="eyebrow">Oregon guide listing</p>
      <h1>{publicName}</h1>
      {guide.business && <p className="lead">{guide.business}</p>}
      {claimsEnabled && <ClaimCallout key={`callout:${guide.registration}`} jurisdiction="OR" sourceId={guide.registration} profilePath={path} name={publicName}/>}
      {enabled && <ProfileConfirmationBadge key={guide.registration} jurisdiction="OR" sourceId={guide.registration}/>}
    </div>
    {premiumEnabled&&<PublicBookingLink key={photoSource.sourceId} {...photoSource}/>}
    {enabled
      ? <GuideEngagement key={guide.registration} compactProfile instantPublication={process.env.RMG_INSTANT_REVIEWS_ENABLED==='true'} legacyLivePublication={process.env.RMG_LEGACY_LIVE_REVIEWS_ENABLED==='true'} tripFeaturesEnabled={process.env.RMG_TRIP_FEATURES_ENABLED==='true'} namedWatersEnabled={process.env.RMG_TRIP_DISCOVERY_ENABLED==='true'} source={{jurisdiction:'OR',sourceId:guide.registration}} profilePath={path} businessName={guide.business} guideName={publicName} reviewName={reviewName} saveAction={save} listedTripDetails={listing&&<ListedTripSummary listing={listing}/>}>{claim}{registration}</GuideEngagement>
      : <><section className="guide-actions" aria-label="Profile actions">
          <ProfileSharing profilePath={path} guideName={publicName} reviewAvailable={false}
            primaryAction={<button type="button" className="button guide-rate" disabled aria-describedby="guide-write-status">Rate {reviewName}</button>}/>
          <p className="guide-status" id="guide-write-status">Review submissions are closed.</p>
          {save}
        </section>
        {process.env.NEXT_PUBLIC_RMG_AUTH_CHECK_ENABLED === 'true' && guide.registration === 'OG.0002193' && <section className="section launch-controls" id="write-review">
          <h2>Sign in for {publicName}’s reviews</h2>
          <AuthCheck profilePath={path}/>
        </section>}
        {claim}{registration}</>}
    {washington && <section className="section card"><h2>Also listed in Washington</h2>
      <p>This captain has a matching listing in the supplied Washington directories.</p>
      <p><strong>{washington.source.source}:</strong> {washington.source.business}{washington.source.notes && <> · {washington.source.notes}</>}</p>
    </section>}
    {amenitiesEnabled && <GuideAmenitiesLine jurisdiction="OR" sourceId={guide.registration}
      listing={{name:publicName,businessName:guide.business}}/>}
    {tripsEnabled &&
      <CaptainTripCards jurisdiction="OR" sourceId={guide.registration}/>}
    {photosEnabled&&<GuidePhotos source={photoSource} name={publicName} profilePath={path}/>}
    <GuideEnrichmentPanel registration={guide.registration}/>
  </main>;
}
