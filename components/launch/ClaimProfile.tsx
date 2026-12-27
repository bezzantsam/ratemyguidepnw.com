'use client';

import {useCallback,useEffect,useMemo,useRef,useState,type ReactNode} from 'react';
import AuthPanel from '@/components/AuthPanel';
import WebsiteOfferCard from '@/components/WebsiteOfferCard';
import {useAccountScope,type AccountScope} from '../useAccountScope';
import {createLaunchClient,LaunchClientError,type ClaimStatus,type GuideSource} from '@/lib/launch-client';
import {ClaimForm,type ClaimFormDraft} from './ClaimForm';
import {AmenitiesChecklist,amenitiesFromDraft,draftFromListing,type AmenityDraft,type ClaimListing} from './AmenitiesChecklist';
import {quickPickRegion} from '@/lib/guide-amenities/quick-picks.mjs';
import {readFoundingSpots,sendClaimWebsiteRequest,type ClaimWebsiteRequest,type FoundingSpots} from './website-request-client';
import {GuideAmenitiesEditor} from './GuideAmenitiesEditor';
import {TripRequestSettings} from './TripRequestSettings';
import {sitePreviewPath} from '@/lib/site-preview/paths.mjs';
import {createAmenitiesClient} from './guide-amenities-client';

/**
 * amenitiesEnabled: offer the optional claim intake (business & waters, boat & comfort; migrations 28 and 32) in the claim
 * form, and its editor to the claimant. listing: what the page already shows, used only to prefill the claim form
 * (business name, website, waters, species).
 */
export const OWNER_PREVIEW_LABEL='See your website preview';

type ProfileProps={
  jurisdiction?:GuideSource['jurisdiction'];sourceId:string;profilePath:string;approvedEditor?:ReactNode;photoEditor?:ReactNode;premiumEditor?:ReactNode;foundingOffer?:ReactNode;
  amenitiesEnabled?:boolean;listing?:Omit<ClaimListing,'jurisdiction'>;
};

export function ClaimProfile(props:ProfileProps){
  const account=useAccountScope();
  if(!account)return <section id="claim-profile" aria-label="Profile ownership" aria-busy="true"/>;
  return <ClaimForAccount key={JSON.stringify([account.generation,props.jurisdiction,props.sourceId])} {...props} account={account}/>;
}

function ClaimForAccount({account,jurisdiction='OR',sourceId,profilePath,approvedEditor,photoEditor,premiumEditor,foundingOffer,amenitiesEnabled=false,listing}:ProfileProps&{account:AccountScope}) {
  const source=useMemo<GuideSource>(()=>({jurisdiction,sourceId}),[jurisdiction,sourceId]);
  const accessToken=account.token;
  const api=useMemo(()=>createLaunchClient({enabled:true,getAccessToken:accessToken}),[accessToken]);
  const [open,setOpen]=useState(false);
  const [status,setStatus]=useState<ClaimStatus|'loading'|'signed_out'|'error'>('loading');
  // Answers volunteered in the claim form; kept here only until they are saved with the new claim.
  const [claimAmenities,setClaimAmenities]=useState<AmenityDraft>(()=>draftFromListing({...listing,jurisdiction}));
  const [foundingSpots,setFoundingSpots]=useState<FoundingSpots|null>(null);
  // Patch 38: the "contact me about a website" request sent after the claim; kept for a retry when it fails.
  const [websiteRequest,setWebsiteRequest]=useState<{request:ClaimWebsiteRequest;state:'sending'|'sent'|'failed'}|null>(null);
  // Patch 71: the website offer on the confirmation, set when a claim is sent by a guide with no website on the listing or in the claim.
  const [offerWebsite,setOfferWebsite]=useState(false);
  const [unsavedAmenities,setUnsavedAmenities]=useState<AmenityDraft|null>(null);
  const section=useRef<HTMLElement>(null);
  const epoch=useRef(0);
  const refresh=useCallback(async()=>{
    const current=++epoch.current;
    try {
      const available=await api.claimAvailability(source);
      const next=!available?'unavailable':account.id?await api.claimStatus(source):'signed_out';
      if(current===epoch.current&&account.current())setStatus(next);
    }catch(error){
      if(current!==epoch.current)return;
      if(error instanceof LaunchClientError&&error.code==='sign_in_required')setStatus('signed_out');
      else if(error instanceof LaunchClientError&&['forbidden','launch_unavailable'].includes(error.code))setStatus('unavailable');
      else setStatus('error');
    }
  },[api,source,account]);
  useEffect(()=>{
    const readIntent=()=>{
      const intents=new URLSearchParams(window.location.search).getAll('intent');
      setOpen((intents.length===1&&intents[0]==='claim')||window.location.hash==='#claim-profile');
    };
    readIntent();
    window.addEventListener('hashchange',readIntent);
    window.addEventListener('popstate',readIntent);
    void refresh();
    return()=>{
      epoch.current++;
      window.removeEventListener('hashchange',readIntent);
      window.removeEventListener('popstate',readIntent);
    };
  },[refresh]);

  const enteringClaim=open && (status==='signed_out' || status==='none');
  useEffect(()=>{
    const target=section.current;
    const main=target?.closest('main');
    if(!enteringClaim || !target || !main) return;
    // Reviews and trip details above the claim can finish loading after navigation.
    const align=()=>{
      const url=new URL(window.location.href);
      if(url.pathname!==profilePath || (url.hash && url.hash!=='#claim-profile') ||
        !(url.searchParams.get('intent')==='claim'||url.hash==='#claim-profile')) return;
      if(Math.abs(target.getBoundingClientRect().top)>16) target.scrollIntoView({block:'start',behavior:'instant'});
    };
    const observer=new ResizeObserver(align);
    const interaction=new AbortController();
    const release=()=>{ observer.disconnect(); interaction.abort(); };
    for(const event of ['pointerdown','touchstart','wheel','keydown','focusin']){
      window.addEventListener(event,release,{capture:true,passive:true,signal:interaction.signal});
    }
    observer.observe(main);
    align();
    return release;
  },[enteringClaim,profilePath]);

  const offerOpen=open&&status==='none';
  useEffect(()=>{
    if(!offerOpen)return;
    const controller=new AbortController();
    void readFoundingSpots(accessToken,controller.signal).then(spots=>{if(!controller.signal.aborted)setFoundingSpots(spots);});
    return()=>controller.abort();
  },[offerOpen,accessToken]);

  async function sendWebsiteRequest(request:ClaimWebsiteRequest){
    setWebsiteRequest({request,state:'sending'});
    const result=await sendClaimWebsiteRequest(accessToken,request);
    setWebsiteRequest(current=>current?.request===request?{request,state:result}:current);
  }

  // The claim is filed first; the checklist is then stored with it (private until approval). A failed save
  // never fails the claim: the answers prefill the claimant's editor below instead.
  async function saveClaimAmenities(draft:AmenityDraft){
    const {amenities}=amenitiesFromDraft(draft);
    // An out-of-range answer is not sent; the editor shows it, with the reason, when the claimant saves.
    if(!amenities){setUnsavedAmenities(draft);return;}
    if(!Object.keys(amenities).length)return;
    try{
      await createAmenitiesClient(source,accessToken).save(0,amenities);
      setUnsavedAmenities(null);
    }catch{setUnsavedAmenities(draft);}
  }
  // Step 2 of the claim form: nothing in it is required. The website is asked in step 1.
  const amenitiesChecklist=amenitiesEnabled&&<section className="claim-intake" aria-label="Help anglers find you">
    <p className="muted">Shown on your profile as “From the captain” once your claim is approved. You can change it later.</p>
    <AmenitiesChecklist value={claimAmenities} onChange={setClaimAmenities} omit={['website']}
      region={quickPickRegion(source)} listingSpecies={listing?.species??[]}/>
  </section>;
  const intakeBusiness=typeof claimAmenities.businessName==='string'?claimAmenities.businessName:'';
  const amenitiesEditor=amenitiesEnabled&&(status==='pending'||status==='approved')&&
    <GuideAmenitiesEditor key={`amenities:${account.id}`} source={source} unsaved={unsavedAmenities} getToken={accessToken}/>;

  const washington=jurisdiction==='WA';
  // Patch 43: the free website preview of this listing (claim form "Not yet"; the approved owner's own link).
  const previewHref=sitePreviewPath(source);
  const ownerPreview=status==='approved'&&previewHref&&<p className="owner-site-preview"><a href={previewHref} target="_blank" rel="noopener">{OWNER_PREVIEW_LABEL}<span className="sr-only"> (opens in a new tab)</span></a></p>;
  const applicationStatus=status==='pending'||status==='approved'||status==='denied';
  const applicationLabel=washington?'Apply to claim this profile':'Claim this profile';
  const actionLabel=washington&&applicationStatus?'View my application':
    status==='approved'||status==='pending'?'My profile claim':applicationLabel;

  return <section ref={section} id="claim-profile" className={open?'section claim-pitch surface-glow':'section'} aria-label="Profile ownership">
    {!open && washington && status==='unavailable' && <p>Claims are unavailable for this profile.</p>}
    {!open && status==='approved' && amenitiesEditor && <><a href="#boat-comfort">Your profile details</a>{' '}</>}
    {!open && status==='approved' && approvedEditor && <a href="#my-trips">Manage my trips</a>}
    {!open && !(status==='approved' && approvedEditor) && status!=='unavailable' && status!=='loading' && <a href={`${profilePath}?intent=claim#claim-profile`}>{actionLabel}</a>}
    {open && <>
      <h2>{status==='approved'?'Your guide profile':washington&&applicationStatus?'Your claim application':applicationLabel}</h2>
      {(status==='signed_out'||status==='none'||status==='pending')&&<>
        <p>Claiming your listing is free. No payment details are required.</p>
        {foundingOffer}
      </>}
      {status==='loading'&&<p role="status">Checking claim availability…</p>}
      {status==='error'&&<><p role="status">We couldn’t check this claim. Try again before submitting.</p><button type="button" onClick={()=>void refresh()}>Check claim status</button></>}
      {status==='unavailable'&&<p role="status">Claims are unavailable for this profile.</p>}
      {status==='signed_out'&&<p>{washington?'Sign in to submit a private claim application for this listing.':'Sign in to submit a private ownership request for this listing.'}</p>}
      {status!=='unavailable'&&status!=='loading'&&status!=='error'&&<AuthPanel claimIntent profilePath={profilePath}/>}
      {washington&&status==='none'&&<p>Applications are private. Editing opens after ownership is independently verified and a moderator approves your application.</p>}
      {status==='none'&&<ClaimForm intake={amenitiesChecklist||undefined} foundingSpots={foundingSpots} previewHref={previewHref}
        businessName={amenitiesEnabled?intakeBusiness:listing?.businessName??''}
        initialWebsite={typeof claimAmenities.website==='string'?claimAmenities.website:listing?.website??''}
        onSubmit={async(draft:ClaimFormDraft)=>{
        const current=epoch.current;
        try {
          const receipt=await api.submitClaim(source,draft);
          if(!account.current())return receipt;
          // The claim stands whatever happens next: answers that fail to save wait in the editor below with a
          // "not saved yet" notice, and a failed website request gets its own "Send again" button.
          if(amenitiesEnabled){
            // The listing's website is a prefill. Only the guide's final answer can confirm it.
            const answers={...claimAmenities,website:draft.website.kind==='yes'?draft.website.url:undefined};
            await saveClaimAmenities(answers);
            if(!account.current())return receipt;
          }
          if(draft.website.kind==='none'&&draft.website.wantsWebsite){
            const business=draft.businessName.trim();
            void sendWebsiteRequest({claimId:receipt.id,source,profilePath,
              businessName:Array.from(business).length>=2&&Array.from(business).length<=120?business:draft.claimantName});
          }
          // Someone who just asked us to contact them about a website is not pitched the same thing again.
          setOfferWebsite(!listing?.website&&draft.website.kind!=='yes'&&!(draft.website.kind==='none'&&draft.website.wantsWebsite));
          if(current===epoch.current)setStatus('pending');
          return receipt;
        }catch(error){if(current===epoch.current)void refresh();throw error}
      }}/>}
      {status==='pending'&&<p role="status">{washington?'Your private application was submitted and is pending review. Editing opens after ownership is verified and a moderator approves it.':'Your claim request is pending review. Your evidence is private.'}</p>}
      {status==='approved'&&<p role="status">{washington?'Your ownership has been verified and your application approved for this listing.':'Your claim has been approved for this profile.'}</p>}
      {status==='denied'&&<p role="status">{washington?'Your application was not approved. Editing remains unavailable.':'Your claim was not approved. You do not have editing access.'}</p>}
      {(status==='pending'||status==='approved'||status==='denied')&&<button type="button" onClick={()=>void refresh()}>Check claim status</button>}
      {websiteRequest?.state==='sending'&&<p role="status">Sending your website request…</p>}
      {websiteRequest?.state==='sent'&&<p role="status">Thanks. We’ll personally review your website request and email you a checkout link. Nothing is charged until you approve it.</p>}
      {websiteRequest?.state==='failed'&&<p role="status">Your claim was sent, but we couldn’t send your website request.{' '}
        <button type="button" onClick={()=>void sendWebsiteRequest(websiteRequest.request)}>Send website request again</button></p>}
      {status==='pending'&&offerWebsite&&<WebsiteOfferCard from="claim"/>}
      {status==='pending'&&amenitiesEditor}
    </>}
    {status==='approved'&&amenitiesEditor}
    {ownerPreview}
    {status==='approved'&&approvedEditor}
    {status==='approved'&&<TripRequestSettings key={`trip-requests:${account.id}`} source={source} getToken={accessToken}/>}
    {status==='approved'&&premiumEditor&&<div key={`premium:${account.id}`}>{premiumEditor}</div>}
    {status==='approved'&&photoEditor&&<div key={account.id}>{photoEditor}</div>}
  </section>;
}
