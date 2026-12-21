import ProfileConfirmationBadge from '@/components/launch/ProfileConfirmationBadge';
import {PublicBookingLink,PremiumBookingEditor} from '@/components/launch/PremiumBooking';
import {premiumProfileControls} from '@/lib/guide-premium/profile-controls';
import {FoundingCaptainClaimDetails} from '@/components/launch/FoundingCaptainOffer';
import {premiumPilotEnabled} from '@/lib/guide-premium/flags';
import {GuidePhotos,GuidePhotoEditor} from '@/components/launch/GuidePhotos';
import CaptainTripCards from '@/components/CaptainTripCards';
import GuideAmenitiesLine from '@/components/GuideAmenitiesLine';
import ReturnToResults from '@/components/ReturnToResults';
import SaveGuideButton from '@/components/SaveGuideButton';
import GuideEnrichmentPanel from '@/components/GuideEnrichmentPanel';
import GuideTrustPanel from '@/components/GuideTrustPanel';
import {ProfileSharing} from '@/components/launch/ProfileSharing';
import {ClaimProfile} from '@/components/launch/ClaimProfile';
import {ClaimCallout} from '@/components/launch/ClaimCallout';
import {CaptainTripsEditor} from '@/components/launch/CaptainTripsEditor';
import {GuideEngagement} from '@/components/launch/GuideEngagement';
import {WashingtonReviewStatus} from '@/components/launch/WashingtonReviewStatus';
import {washingtonReviewSource} from '@/lib/backend-launch/wa-review-source.mjs';
import {washingtonReviewVersion} from '@/lib/wa-listed-review-version';
import {profileShareMetadata} from '@/lib/canonical-share';
import Link from 'next/link';
import {notFound} from 'next/navigation';
import {washingtonGuide,washingtonGuides} from '@/lib/washington';

// Render registry profiles on demand with ISR without prebuilding the directory.
export const revalidate = 600;
export function generateStaticParams(){return [] as {id:string}[];}

export async function generateMetadata({params}:{params:Promise<{id:string}>}){
  const {id}=await params;
  const g=washingtonGuide(id);
  if(!g)notFound();
  if (!washingtonGuides.some(listed => listed.id === id)) return {robots: {index: false, follow: false}};
  return profileShareMetadata(`/washington/${g.id}`,g.name,g.business);
}

export default async function Page({params}:{params:Promise<{id:string}>}){
  const {id}=await params;
  const g=washingtonGuide(id);
  if(!g)notFound();
  const path=`/washington/${g.id}`;
  const reviewSource=process.env.RMG_LAUNCH_ENABLED==='true'
    ? washingtonReviewSource(g.id,process.env,washingtonReviewVersion) : undefined;
  const canCheckReviews=!!reviewSource;
  const legacyClosed=process.env.NEXT_PUBLIC_RMG_LAUNCH_ENABLED!=='true';
  const listed=washingtonGuides.some(guide=>guide.id===g.id);
  const claimsEnabled=listed&&process.env.RMG_CLAIMS_ENABLED==='true'&&process.env.RMG_WA_CLAIMS_ENABLED==='true';
  const tripsEnabled=process.env.RMG_GUIDE_OFFERINGS_ENABLED==='true';
  const amenitiesEnabled=process.env.RMG_GUIDE_AMENITIES_ENABLED==='true';
  const photosEnabled=claimsEnabled&&process.env.RMG_GUIDE_PHOTOS_ENABLED==='true'&&process.env.RMG_WA_GUIDE_PHOTOS_ENABLED==='true';
  const premiumEnabled=claimsEnabled&&process.env.RMG_CLAIMS_ENABLED==='true'&&premiumPilotEnabled();
  const photoSource={jurisdiction:'WA' as const,sourceId:g.id};
  // Only listed guides are on the Saved guides list and in the server's Washington catalog.
  const save=listed?<SaveGuideButton key={`save:${g.id}`} href={path} name={g.name} guide={{jurisdiction:'WA',sourceId:g.id}}/>:undefined;
  const premiumControls=premiumProfileControls(reviewSource?.kind==='catalog');
  const claim=claimsEnabled&&<ClaimProfile key={`claim:${g.id}`} jurisdiction="WA" sourceId={g.id} profilePath={path}
    foundingOffer={premiumEnabled&&premiumControls.checkoutEnabled&&<FoundingCaptainClaimDetails {...premiumControls}/>}
    premiumEditor={premiumEnabled?<PremiumBookingEditor {...photoSource} {...premiumControls}/>:undefined}
    photoEditor={photosEnabled?<GuidePhotoEditor source={photoSource}/>:undefined}
    approvedEditor={tripsEnabled?<CaptainTripsEditor key={g.id} jurisdiction="WA" sourceId={g.id}
      tripFeaturesEnabled={process.env.RMG_TRIP_FEATURES_ENABLED==='true'}/>:undefined}
    amenitiesEnabled={amenitiesEnabled} listing={{businessName:g.business,waters:g.notes?[g.notes]:[]}}/>;

  return <main>
    <ReturnToResults/>
    <div className="profile-hero profile-hero-flow surface-glow">
      <p className="eyebrow">WASHINGTON DIRECTORY LISTING</p>
      <h1>{g.name}</h1>
      <p className="lead">{g.business||'Independent fishing guide'}</p>
      {claimsEnabled&&<ClaimCallout key={`callout:${g.id}`} jurisdiction="WA" sourceId={g.id} profilePath={path} name={g.name}/>}
      {!legacyClosed && listed && <ProfileConfirmationBadge key={g.id} jurisdiction="WA" sourceId={g.id}/>}
    </div>
    {premiumEnabled&&<PublicBookingLink key={photoSource.sourceId} {...photoSource}/>}
    {canCheckReviews
      ? <GuideEngagement key={g.id} compactProfile instantPublication={process.env.RMG_INSTANT_REVIEWS_ENABLED==='true'} legacyLivePublication={process.env.RMG_LEGACY_LIVE_REVIEWS_ENABLED==='true'} tripFeaturesEnabled={process.env.RMG_TRIP_FEATURES_ENABLED==='true'} namedWatersEnabled={process.env.RMG_TRIP_DISCOVERY_ENABLED==='true'} source={{jurisdiction:'WA',sourceId:g.id}} profilePath={path} businessName={g.business} guideName={g.name} saveAction={save}/>
      : <><WashingtonReviewStatus/>
          <ProfileSharing profilePath={path} guideName={g.name} reviewAvailable={false}/>
          {save}
        </>}
    <section className="card">
      <h2>Directory information</h2>
      <p><strong>Source:</strong> {g.source}</p>
      <p><strong>Location / notes:</strong> {g.notes||'Washington (specific area not listed)'}</p>
      <p className="muted">This source listing does not constitute verification of an active guide license.</p>
    </section>
    <GuideTrustPanel jurisdiction="Washington" sourceLabel={g.source}/>
    {claim}
    {!canCheckReviews&&legacyClosed&&!claimsEnabled&&<section className="section card">
        <h2>Are you {g.name}?</h2>
        <Link className="button" href={`/claim/${g.id}`}>Claiming currently unavailable →</Link>
        <p>Captain profile claiming and verification are coming soon. Your independent ratings will remain unaffected by paid features.</p>
      </section>}
    {amenitiesEnabled&&listed&&<GuideAmenitiesLine jurisdiction="WA" sourceId={g.id} listing={{name:g.name,businessName:g.business}}/>}
    {tripsEnabled&&<CaptainTripCards jurisdiction="WA" sourceId={g.id}/>}
    {photosEnabled&&<GuidePhotos source={photoSource} name={g.name} profilePath={path}/>}
    <GuideEnrichmentPanel registration={g.id}/>
  </main>;
}
