import { pendingEngagementPaths } from '@/lib/national-profiles/pending-engagement';
import {publicPageMetadata} from '@/lib/canonical-share';
import Link from 'next/link';
import FoundingCaptainOffer, {FoundingCaptainBenefits} from '@/components/launch/FoundingCaptainOffer';
import {directoryEntries} from '@/lib/directory';
import {findGuideIdentities} from '@/lib/directory-query';
import {findNationalProfiles} from '@/lib/national-profiles/search-server';
import {premiumProfileControls} from '@/lib/guide-premium/profile-controls';
import {FOUNDING_PREMIUM_OFFER} from '@/lib/guide-premium/founding-offer.mjs';
import {claimAvailability} from '@/lib/guide-claims';
import {premiumPilotEnabled} from '@/lib/guide-premium/flags';
import {portalLoginUrl} from '@/lib/guide-premium/stripe.mjs';
import WebsitePlans from '@/components/WebsitePlans';
import {GUIDE_SITE_DEMO_URL, OPEN_WEBSITE_PLANS} from '@/lib/website-plans/plans.mjs';

export function generateMetadata() {
  const claimsOpen = claimAvailability().open;
  const title = claimsOpen ? 'Claim your guide listing | Rate Your Guide' : 'Find your guide listing | Rate Your Guide';
  const description = claimsOpen && premiumProfileControls(true).checkoutEnabled
    ? `Claim your listing for free. Rate Your Guide charges no booking fee or commission. Founding Captain Premium adds direct booking links for ${FOUNDING_PREMIUM_OFFER.priceLabel} per verified listing.`
    : 'Find your fishing guide business in the Rate Your Guide directory.';
  return publicPageMetadata('/for-guides', title, description);
}

export default async function ForGuides({searchParams}:{searchParams:Promise<{q?:string|string[]}>}) {
  const {q} = await searchParams;
  const query = typeof q === 'string' ? q.trim().slice(0,120) : '';
  const matches = query ? findGuideIdentities(directoryEntries,query,'All') : [];
  // Patch 22: national cards (every state but Oregon and Washington) are claimed on their own profile page, as Oregon ones are.
  const national = query ? findNationalProfiles(query, null, 12) : [];
  const nationalClaims = process.env.NEXT_PUBLIC_RMG_CLAIMS_ENABLED === 'true';
  const premium = premiumProfileControls(true);
  const claims = claimAvailability();
  const billingLogin = portalLoginUrl(process.env, premiumPilotEnabled());
  const showPremium = claims.open && premium.checkoutEnabled;
  const signInMethod = process.env.NEXT_PUBLIC_RMG_GOOGLE_AUTH_ENABLED === 'true' ? 'Google or an email link' : 'an email link';
  const galleryAvailable = process.env.RMG_GUIDE_PHOTOS_ENABLED === 'true' &&
    (!claims.washington || process.env.RMG_WA_GUIDE_PHOTOS_ENABLED === 'true');
  return <main className="captain-entry launch-controls">
    <h1>{claims.open ? 'Claim your guide listing' : 'Find your guide listing'}</h1>
    <p className="lead">{claims.open ? `Your listing is free to claim. Find your business, sign in with ${signInMethod}, and tell us how we can verify it’s yours.` : 'Search for your name or business to find your profile.'}</p>
    <p>Rate Your Guide charges no booking fee or commission. Anglers book directly with you.</p>
    {!query && <p className="founding-jumps">
      <a className="founding-jump" href="#websites">Need a website? ${Math.min(...OPEN_WEBSITE_PLANS.map(plan=>plan.monthly))} a month</a>
      <a className="founding-jump" href={GUIDE_SITE_DEMO_URL} target="_blank" rel="noopener noreferrer">Preview a live guide site<span className="sr-only"> (opens in a new tab)</span></a>
      {showPremium && <a className="founding-jump" href="#founding-captain">See what Founding Captain includes · {FOUNDING_PREMIUM_OFFER.priceLabel}</a>}
    </p>}
    <div className="captain-entry-columns">
      <section className="captain-entry-find" aria-label="Find your listing">
        <form className="launch-form" action="/for-guides" method="get">
          <label htmlFor="captain-listing-name">Guide or business name
            <input id="captain-listing-name" name="q" type="search" defaultValue={query} maxLength={120} required/>
          </label>
          <button>Find my listing</button>
        </form>
        {query && <section aria-label="Matching listings">
          {matches.length || national.length ? <ul>{matches.slice(0,12).map(guide=><li key={guide.href}>
            <Link href={'/claim/'+encodeURIComponent(guide.id)}>{guide.name}{guide.business ? ' · '+guide.business : ''}</Link>
            {' · '}{guide.states.join(' and ')}
          </li>)}{national.map(card=><li key={card.path}>
            <Link href={nationalClaims && !pendingEngagementPaths.has(card.path) ? `${card.path}?intent=claim#claim-profile` : card.path}>{card.name}{card.captain ? ' · Captain '+card.captain : ''}</Link>
            {' · '}{card.region}, {card.state}
          </li>)}</ul> : <p>No listings matched your search.</p>}
          {(matches.length>12 || national.length>=12) && <p>Showing {Math.min(matches.length,12)+national.length} matches. Enter your full name or business to narrow the list.</p>}
          {process.env.RMG_GUIDE_SUGGESTIONS_ENABLED==='true' &&
            <Link href={'/suggest-guide?'+new URLSearchParams({name:query})}>My guide business isn’t listed</Link>}
        </section>}
        {claims.open && <section aria-labelledby="free-claim">
          <h2 id="free-claim">Your free profile</h2>
          <p>We’ll review your ownership request.{process.env.RMG_GUIDE_OFFERINGS_ENABLED === 'true' && ' Once verified, you can list the trips you run, the species you target, and the gear on board.'}
          {galleryAvailable && ' Add your captain portrait and up to eight trip photos.'} No credit card required.</p>
        </section>}
      </section>
      {showPremium && <section className="captain-entry-premium surface-glow" aria-labelledby="founding-captain">
        <h2 id="founding-captain">Founding Captain Premium</h2>
        <FoundingCaptainOffer/>
        <FoundingCaptainBenefits {...premium}/>
        <p>After we approve your claim, open your profile and select <strong>Start Premium checkout</strong> to subscribe through Stripe.</p>
        <a href="#captain-listing-name">Find my listing to get started ↑</a>
      </section>}
    </div>
    <WebsitePlans/>
    {billingLogin && <p className="captain-billing">Already a subscriber? <a href={billingLogin} rel="noreferrer">Manage your billing</a></p>}
  </main>;
}
