'use client';

import {useCallback,useEffect,useMemo,useRef,useState,type ReactNode} from 'react';
import AuthPanel,{client as authClient} from '@/components/AuthPanel';
import ReturnToResults from '@/components/ReturnToResults';
import {createLaunchClient,LaunchClientError,type GuideSource,type OwnStatus,type OwnSubmission,type OwnerDetails,type ReportReason} from '@/lib/launch-client';
import {notifyGuideRatingChange} from '@/lib/public-guide-ratings';
import {publishedReviewIdFromHash} from '@/lib/canonical-share';
import {CatchPhotoEditor} from './CatchPhoto';
import {ProfileSharing} from './ProfileSharing';
import {WashingtonReviewStatus} from './WashingtonReviewStatus';
import {useHelpfulVotes} from './HelpfulVotes';
import {GuideReviewReplies} from './GuideReviewReply';
import {PublishedReviews,validReviewPage,type PublishedReview,type ReviewLoadState} from './PublishedReviews';
import {ReviewSubmission} from './SubmissionViews';
import OverallRating from './OverallRating';
import RatingBreakdown from './RatingBreakdown';
import {clearReviewDraft,clearReviewDraftsForAccount,clearStarterRating} from './review-draft-storage';
import type {ReviewDraft} from './submission-model';

type DetailsState={status:'loading'|'error'}|{status:'ready';value:OwnerDetails|null};
type OwnReviewState={status:'loading'|'error'}|{status:'ready';review:OwnStatus|null};
type RevisionWrite={epoch:number;accountId:string;editorId:number};
// A rejected review stays in the author's history but does not use up their one review for this guide.
function blocksNewReview(review:OwnStatus|null):review is OwnStatus {
  return review!==null&&review.status!=='rejected';
}
function latestEdit(items:readonly OwnSubmission[],reviewId:string) {
  return items.find(item=>item.kind==='revision'&&item.reviewId===reviewId);
}
function nextSteps(item:OwnSubmission):string {
  if(item.kind==='claim')return item.status==='pending'?'Your request is awaiting review. Editing is not available yet.':item.status==='approved'?'Your ownership request was approved. Open your profile to add your trips, boat and business details.':'Your ownership request was not approved.';
  if(item.kind==='revision')return item.status==='pending'?'This older edit is private. The published review is unchanged.':item.status==='approved'?'Your changes have been published.':'Your changes were not published.';
  return item.status==='pending'?'Your review is private and has not been published.':item.status==='published'?'Your review is published.':item.status==='removed'?'Your review is no longer published.':'Your review was not published.';
}

export function GuideEngagement({source,profilePath,guideName,businessName,reviewName=guideName,saveAction,listedTripDetails,compactProfile=false,instantPublication=false,legacyLivePublication=false,tripFeaturesEnabled=false,namedWatersEnabled=false,smokingQuestionEnabled=false,children}:{source:GuideSource;profilePath:string;guideName:string;businessName?:string|null;reviewName?:string;saveAction?:ReactNode;listedTripDetails?:ReactNode;compactProfile?:boolean;instantPublication?:boolean;legacyLivePublication?:boolean;tripFeaturesEnabled?:boolean;namedWatersEnabled?:boolean;smokingQuestionEnabled?:boolean;children?:ReactNode}) {
  const charter=/\b(?:charters?|offshore|deep[ -]sea|headboats?|party[ -]boats?)\b/i.test(businessName??'');
  const guideKey=`${source.jurisdiction}:${source.sourceId}`;
  const stableSource=useMemo(()=>({jurisdiction:source.jurisdiction,sourceId:source.sourceId}),[source.jurisdiction,source.sourceId]);
  const api=useMemo(()=>createLaunchClient({enabled:true,getAccessToken:async()=>{const result=await authClient?.auth.getSession();return result?.data.session?.access_token??null}}),[]);
  const [reviews,setReviews]=useState<ReviewLoadState>({status:'loading'}),[details,setDetails]=useState<DetailsState>({status:'loading'});
  const [publishedVersion,setPublishedVersion]=useState(0);
  const [session,setSession]=useState<'loading'|'signed_out'|'signed_in'|'error'>('loading');
  const [reviewAccount,setReviewAccount]=useState<string|null>(null);
  const reviewAccountRef=useRef<string|null>(null);
  const reviewApi=useMemo(()=>createLaunchClient({enabled:true,getAccessToken:async()=>{
    const session=(await authClient?.auth.getSession())?.data.session;
    return reviewAccount && session?.user.id===reviewAccount ? session.access_token : null;
  }}),[reviewAccount]);
  const [starterRating,setStarterRating]=useState('');
  useEffect(()=>{clearStarterRating(stableSource);setStarterRating('')},[stableSource]);
  const [ownReview,setOwnReview]=useState<OwnReviewState>({status:'loading'});
  const [writeReady,setWriteReady]=useState<boolean|'error'|null>(null),[formActivated,setFormActivated]=useState(false);
  const [submissions,setSubmissions]=useState<OwnSubmission[]|null>(null),[nextOffset,setNextOffset]=useState(0),[more,setMore]=useState(false),[statusError,setStatusError]=useState(false);
  const [revision,setRevision]=useState<{id:string;initial:ReviewDraft;editorId:number;epoch:number;priorRevisionId:string|null}|null>(null),[revisionError,setRevisionError]=useState('');
  const [revisionWrite,setRevisionWrite]=useState<RevisionWrite|null>(null);
  const revisionWriteRef=useRef<RevisionWrite|null>(null);
  const alignedReview=useRef<string|null>(null);
  const [selected,setSelected]=useState<{status:'loading'|'error';id:string}|{status:'ready';review:PublishedReview}|null>(null);
  const authEpoch=useRef(0),availabilityEpoch=useRef(0),reviewLoadEpoch=useRef(0);
  const revisionEditorId=useRef(0);
  const pendingPublication=useRef<{key:string;requestId:string;busy:boolean}|null>(null);
  const [pendingBusy,setPendingBusy]=useState(false);
  const [pendingError,setPendingError]=useState('');
  const revisionBusy=revisionWrite!==null&&revisionWrite.epoch===authEpoch.current&&revisionWrite.accountId===reviewAccount;
  const washington=source.jurisdiction==='WA';
  const canReview=writeReady===true;
  const showReviewTools=!washington||canReview;
  const page = showReviewTools && compactProfile && reviews.status==='ready' && validReviewPage(guideKey,reviews.page) ? reviews.page : null;
  const canReadAccount = !washington || page !== null;
  const loadReviews=useCallback(async()=>{
    const epoch=++reviewLoadEpoch.current;
    try{
      const result=await api.publicReviews(stableSource);
      if(epoch!==reviewLoadEpoch.current)return;
      setReviews({status:'ready',page:{guideKey,catchPhotosEnabled:result.catchPhotosEnabled,total:result.count,average:result.averageQuality,
        bookAgain:result.bookAgain,reviews:result.reviews.map(r=>({...r,guideKey,status:'published' as const,rating:r.quality}))}});
    }catch(error){
      if(epoch!==reviewLoadEpoch.current)return;
      if(washington&&error instanceof LaunchClientError&&['forbidden','not_found'].includes(error.code))setWriteReady(false);
      setReviews({status:'error'});
    }
  },[api,guideKey,stableSource,washington]);
  const loadDetails=useCallback(async()=>{try{setDetails({status:'ready',value:await api.profileDetails(stableSource)})}catch{setDetails({status:'error'})}},[api,stableSource]);
  const loadWriteReady=useCallback(async()=>{
    const epoch=++availabilityEpoch.current;
    if(washington){
      reviewLoadEpoch.current++;
      setReviews({status:'loading'});
    }
    setWriteReady(null);
    try{
      const available=await api.reviewWriteAvailability(stableSource);
      if(epoch===availabilityEpoch.current)setWriteReady(available);
    }catch{
      if(epoch===availabilityEpoch.current)setWriteReady('error');
    }
  },[api,stableSource,washington]);
  const loadOwnReview=useCallback(async(epoch=authEpoch.current)=>{setOwnReview({status:'loading'});try{const review=await api.ownReviewForGuide(stableSource);if(epoch===authEpoch.current){if(blocksNewReview(review)&&reviewAccountRef.current){clearReviewDraft({...stableSource,accountId:reviewAccountRef.current});clearStarterRating(stableSource);setStarterRating('');}setOwnReview({status:'ready',review})}}catch{if(epoch===authEpoch.current)setOwnReview({status:'error'})}},[api,stableSource]);
  function recordWriteFailure(error:unknown){
    if(!(error instanceof LaunchClientError))return;
    const closed=error.code==='launch_unavailable'||
      error.code==='forbidden';
    if(closed){availabilityEpoch.current++;setWriteReady(false)}
  }
  async function reportReview(id:string,reason:ReportReason){try{return await api.reportReview(stableSource,id,reason)}catch(error){recordWriteFailure(error);throw error}}
  const loadSubmissions=useCallback(async(offset=0,epoch=authEpoch.current)=>{try{const rows=await api.mySubmissions(offset,50);if(epoch!==authEpoch.current)return;setSubmissions(previous=>offset===0?rows:[...(previous??[]),...rows]);setNextOffset(offset+rows.length);setMore(rows.length===50);setStatusError(false)}catch{if(epoch===authEpoch.current)setStatusError(true)}},[api]);
  const refreshSession=useCallback(async()=>{
    const epoch=++authEpoch.current;
    try{const result=await authClient?.auth.getSession();if(epoch!==authEpoch.current)return;if(!result?.data.session){reviewAccountRef.current=null;setSession('signed_out');setReviewAccount(null);setSubmissions(null);setOwnReview({status:'loading'});return}await api.session();if(epoch!==authEpoch.current)return;reviewAccountRef.current=result.data.session.user.id;setReviewAccount(result.data.session.user.id);setSession('signed_in');await Promise.all([loadSubmissions(0,epoch),loadOwnReview(epoch)])}
    catch{if(epoch===authEpoch.current){reviewAccountRef.current=null;setSession('error');setReviewAccount(null);setSubmissions(null);setOwnReview({status:'error'})}}
  },[api,loadSubmissions,loadOwnReview]);
  useEffect(()=>{setFormActivated(false);setWriteReady(null);void loadWriteReady();return()=>{availabilityEpoch.current++}},[loadWriteReady]);
  useEffect(()=>{if(writeReady===true)setFormActivated(true)},[writeReady]);
  useEffect(()=>{if(showReviewTools)void loadReviews()},[showReviewTools,loadReviews,publishedVersion]);
  useEffect(()=>{if(!washington)void loadDetails()},[washington,loadDetails]);
  useEffect(()=>{
    if(!canReadAccount)return;
    let refreshTimer: number | undefined;
    void refreshSession();
    const subscription=authClient?.auth.onAuthStateChange((event,next)=>{
      // Supabase also announces SIGNED_IN when an existing tab regains focus.
      // The current account already passed the session check; its new token is
      // read on each API call. Keep the mounted form and in-flight work intact.
      if(next?.user.id&&next.user.id===reviewAccountRef.current)return;
      setStarterRating('');
      clearStarterRating(stableSource);
      if(event==='SIGNED_OUT'&&reviewAccountRef.current)clearReviewDraftsForAccount(reviewAccountRef.current);
      reviewAccountRef.current=null;
      authEpoch.current++;
      setSession(next?'loading':'signed_out');
      setReviewAccount(null);
      setSubmissions(null);
      setOwnReview({status:'loading'});
      setRevision(null);
      setPendingBusy(false);setPendingError('');pendingPublication.current=null;
      window.clearTimeout(refreshTimer);
      refreshTimer=window.setTimeout(()=>void refreshSession(),0);
    }).data.subscription;
    return()=>{
      authEpoch.current++;
      window.clearTimeout(refreshTimer);
      subscription?.unsubscribe();
    };
  },[canReadAccount,refreshSession,stableSource]);
  useEffect(()=>{if(!canReadAccount)return;let generation=0;function openReview(){const id=publishedReviewIdFromHash(window.location.hash),current=++generation;if(!id){alignedReview.current=null;setSelected(null);return}setSelected({status:'loading',id});void api.publicReview(stableSource,id).then(r=>{if(current===generation)setSelected({status:'ready',review:{...r,guideKey,status:'published',rating:r.quality}})}).catch(()=>{if(current===generation)setSelected({status:'error',id})})}window.addEventListener('hashchange',openReview);openReview();return()=>{generation++;window.removeEventListener('hashchange',openReview)}},[api,guideKey,stableSource,canReadAccount,publishedVersion]);
  const linkedReview=selected?.status==='ready' && selected.review.guideKey===guideKey ? selected.review : undefined;
  const reviewIds=[...(reviews.status==='ready'?reviews.page.reviews.map(review=>review.id):[]),...(linkedReview?[linkedReview.id]:[])];
  const helpful=useHelpfulVotes(stableSource,reviewApi,reviewAccount,session==='signed_out'||session==='signed_in',reviewIds,profilePath);
  const linkedId=linkedReview?.id;
  const listReady=reviews.status==='ready' && (!washington || !!page);
  useEffect(()=>{
    const hash=window.location.hash;
    const targetId=hash==='#reviews' && listReady ? 'reviews' :
      reviews.status!=='loading' && linkedId && publishedReviewIdFromHash(hash)===linkedId ? 'review-'+linkedId : null;
    if(!targetId || alignedReview.current===targetId)return;
    // Native fragment navigation can run before the asynchronous list exists.
    const target=document.getElementById(targetId);
    if(!target)return;
    alignedReview.current=targetId;
    if(document.activeElement===document.body)target.scrollIntoView({block:'start'});
  },[linkedId,listReady,guideKey,reviews.status]);
  const own=(submissions??[]).filter(item=>item.identities.some(identity=>identity.jurisdiction===source.jurisdiction&&identity.sourceId===source.sourceId));
  const existingReview=ownReview.status==='ready'?ownReview.review:null;
  const hasActiveReview=blocksNewReview(existingReview);
  const history=own.filter(item=>item.kind!=='review'||(item.status==='rejected'&&item.id!==existingReview?.id));
  const pendingRevision=existingReview&&own.some(item=>item.kind==='revision'&&item.reviewId===existingReview.id&&item.status==='pending');
  const availabilityError=writeReady==='error'||reviews.status==='error';
  const availabilityMessage=writeReady===null||reviews.status==='loading'
    ? 'Checking review availability…'
    : availabilityError
      ? 'We couldn’t check review availability.'
      : 'Review submissions are unavailable for this guide right now.';
  async function editReview(id:string){
    if(!reviewAccount||reviewAccount!==reviewAccountRef.current||revisionWriteRef.current?.epoch===authEpoch.current)return;
    const epoch=authEpoch.current,account=reviewAccount,editorId=++revisionEditorId.current;
    setRevisionError('');
    try{
      const detail=await reviewApi.reviewDetail(stableSource,id,true);
      const equipmentTrip=existingReview?.id===id?existingReview.equipmentTrip:undefined;
      const initial=equipmentTrip===undefined?detail:{...detail,equipmentTrip};
      if(epoch===authEpoch.current&&account===reviewAccountRef.current&&editorId===revisionEditorId.current)setRevision({id,initial,editorId,epoch,priorRevisionId:latestEdit(own,id)?.id??null});
    }catch{
      if(epoch===authEpoch.current&&account===reviewAccountRef.current)setRevisionError('This review cannot be edited right now. Its published version has not changed.');
    }
  }
  const offerReview = canReview && !!page;
  const inviteFirst = offerReview && (session==='signed_out' || (session==='signed_in' && ownReview.status==='ready' && !hasActiveReview));
  function refreshPublication(epoch=authEpoch.current){
    if(epoch===authEpoch.current)setPublishedVersion(version=>version+1);
    notifyGuideRatingChange(stableSource);
  }

  async function submitFirstReview(draft:ReviewDraft,requestId?:string) {
    const epoch=authEpoch.current;
    try {
      const receipt=await reviewApi.submitReview(stableSource,draft,requestId);
      if(receipt.status==='published')refreshPublication(epoch);
      if(epoch!==authEpoch.current||reviewAccount!==reviewAccountRef.current)throw new Error('Review account changed');
      if(reviewAccount)clearReviewDraft({...stableSource,accountId:reviewAccount});
      if(epoch===authEpoch.current){
        setOwnReview({status:'ready',review:receipt});
        void loadSubmissions(0,epoch);
      }
      return receipt;
    } catch(error) {
      if(epoch===authEpoch.current)recordWriteFailure(error);
      throw error;
    }
  }

  async function submitRevision(draft:ReviewDraft,requestId?:string){
    if(!revision||!reviewAccount||revision.epoch!==authEpoch.current||reviewAccount!==reviewAccountRef.current||revision.editorId!==revisionEditorId.current)throw new Error('Review editor is unavailable');
    if(revisionWriteRef.current?.epoch===authEpoch.current)throw new Error('Your review changes are already being saved');
    const epoch=authEpoch.current;
    const write={epoch,accountId:reviewAccount,editorId:revision.editorId};
    revisionWriteRef.current=write;
    setRevisionWrite(write);
    try{
      const receipt=await reviewApi.submitRevision(revision.id,draft,requestId);
      if(receipt.status==='approved')refreshPublication(epoch);
      // An old session must not clear a newer draft, including in the form's
      // own receipt handler after this promise resolves.
      if(revisionWriteRef.current!==write||epoch!==authEpoch.current||reviewAccount!==reviewAccountRef.current)throw new Error('Review account changed');
      clearReviewDraft({...stableSource,accountId:reviewAccount,reviewId:revision.id},'revision');
      if(epoch===authEpoch.current)void loadSubmissions(0,epoch);
      return receipt;
    }catch(error){
      if(epoch===authEpoch.current)recordWriteFailure(error);
      throw error;
    }finally{
      if(revisionWriteRef.current===write){revisionWriteRef.current=null;setRevisionWrite(null)}
    }
  }

  async function publishPendingReview(id:string) {
    if(!instantPublication||!canReview||!reviewAccount||reviewAccount!==reviewAccountRef.current||existingReview?.id!==id||existingReview.status!=='pending')return;
    const epoch=authEpoch.current,key=`${guideKey}:${reviewAccount}:${id}`;
    if(pendingPublication.current?.busy)return;
    let attempt:typeof pendingPublication.current=null;
    try {
      const requestId=pendingPublication.current?.key===key?pendingPublication.current.requestId:crypto.randomUUID();
      attempt={key,requestId,busy:true};
      pendingPublication.current=attempt;
      setPendingBusy(true);setPendingError('');
      const receipt=await reviewApi.publishPendingReview(stableSource,id,requestId);
      refreshPublication(epoch);
      if(epoch!==authEpoch.current||reviewAccount!==reviewAccountRef.current)return;
      setOwnReview({status:'ready',review:receipt});
      void loadSubmissions(0,epoch);
    }catch(error){
      if(epoch===authEpoch.current){
        recordWriteFailure(error);
        setPendingError('We couldn’t confirm publication. Check your review status before trying again.');
      }
    }finally{
      if(attempt&&pendingPublication.current===attempt){attempt.busy=false;setPendingBusy(false);}
    }
  }

  async function checkRevisionBeforeRetry(priorRevisionId?:string|null) {
    if(!revision||revision.epoch!==authEpoch.current||!reviewAccount||reviewAccount!==reviewAccountRef.current)
      throw new Error('Review editor is unavailable');
    const {id,epoch,editorId}=revision;
    const [current,rows,ready]=await Promise.all([
      reviewApi.ownReviewForGuide(stableSource),reviewApi.mySubmissions(0,50),api.reviewWriteAvailability(stableSource),
    ]);
    if(epoch!==authEpoch.current||reviewAccount!==reviewAccountRef.current||editorId!==revisionEditorId.current)
      throw new Error('Review account changed');
    setOwnReview({status:'ready',review:current});
    setWriteReady(ready);
    setSubmissions(rows);setNextOffset(rows.length);setMore(rows.length===50);setStatusError(false);
    if(current?.id!==id||current.status!=='published'){
      setRevision(null);
      return 'closed' as const;
    }
    const latest=latestEdit(rows.filter(item=>item.identities.some(identity=>identity.jurisdiction===stableSource.jurisdiction&&identity.sourceId===stableSource.sourceId)),id);
    if(latest?.status==='pending'||(latest&&latest.id!==priorRevisionId)){
      if(latest.status==='approved')refreshPublication();
      return 'submitted' as const;
    }
    // With no stored baseline or an incomplete page, absence cannot confirm a safe retry.
    if(priorRevisionId===undefined||(rows.length===50&&!latest)||(priorRevisionId!==null&&!latest))
      throw new Error('Your edit could not be confirmed');
    return ready?'ready' as const:'closed' as const;
  }

  async function checkBeforeRetry() {
    const epoch=authEpoch.current;
    const existing=await reviewApi.ownReviewForGuide(stableSource);
    if(epoch!==authEpoch.current)throw new Error('Review account changed');
    if(blocksNewReview(existing)){
      if(reviewAccount)clearReviewDraft({...stableSource,accountId:reviewAccount});
      setOwnReview({status:'ready',review:existing});
      void loadSubmissions(0,epoch);
      if(existing.status==='published')refreshPublication();
      return 'submitted' as const;
    }
    const availability=++availabilityEpoch.current;
    const ready=await api.reviewWriteAvailability(stableSource);
    if(epoch!==authEpoch.current || availability!==availabilityEpoch.current)throw new Error('Review availability changed');
    setWriteReady(ready);
    return ready ? 'ready' as const : 'closed' as const;
  }

  const retryAvailability = () => {void loadWriteReady();if(showReviewTools&&!washington)void loadReviews()};
  // AuthPanel receives the same focus/token notifications. Its callback must
  // not restart the account lookup and unmount a form for an accepted account.
  const onSignedIn = () => {if(!reviewAccountRef.current)void refreshSession()};
  const compactError = (showReviewTools && (reviews.status==='error' || (reviews.status==='ready' && !page))) || writeReady==='error';
  const compactStatus = compactError ? 'Couldn’t load review information.' :
    writeReady===false ? 'Review submissions are closed.' :
    writeReady===null || reviews.status==='loading' ? 'Loading review information…' : '';
  const historyOnly = !washington && compactProfile && page && !canReview && !formActivated && session==='signed_out';
  if(washington && !page)return <>
    <WashingtonReviewStatus
      status={writeReady===false?'held':compactError?'error':'checking'}
      onRetry={retryAvailability}/>
    <ProfileSharing profilePath={profilePath} guideName={guideName} reviewAvailable={false}/>
    {saveAction}
  </>;

  return <>
    {compactProfile ? <section className="guide-actions" aria-label="Profile actions">
      <ProfileSharing profilePath={profilePath} guideName={guideName} reviewAvailable={offerReview}
        primaryAction={page && hasActiveReview
          ? <a className="button guide-rate" href="#your-submissions">View your review status</a>
          : offerReview
          ? <a className="button guide-rate" href="#write-review">Rate {reviewName}</a>
          : <button type="button" className="button guide-rate" disabled aria-describedby="guide-write-status">Rate {reviewName}</button>}/>
      {compactStatus && <p id="guide-write-status" className="guide-status" role="status">{compactStatus}
        {compactError && <button type="button" className="guide-retry" onClick={retryAvailability}>Retry</button>}</p>}
      {page && <p className="guide-rating">{page.total>0
        ? <a href="#reviews"><strong>{page.average?.toFixed(1)} / 5</strong> · {page.total} {page.total===1?'review':'reviews'}</a>
        : 'No published reviews yet.'}</p>}
      {page&&page.total>0&&<RatingBreakdown key={guideKey+':'+publishedVersion} source={stableSource} bookAgain={page.bookAgain} load={api.publicRatingBreakdown}/>}
      {saveAction}
    </section> : <section className="section" aria-label={`Rate ${reviewName}`}>
      {canReview&&reviews.status==='ready'
        ? hasActiveReview
          ? <a className="button" href="#your-submissions">View your review status</a>
          : <a className="button" href="#write-review">Rate {reviewName}</a>
        : <><h2>Rate {reviewName}</h2><p role="status">{availabilityMessage}</p>{availabilityError&&<button type="button" onClick={()=>{void loadWriteReady();if(reviews.status==='error')void loadReviews()}}>Retry review availability</button>}</>}
    </section>}
    {showReviewTools&&<GuideReviewReplies guideKey={guideKey} reviewIds={reviewIds}><section className="section" id="reviews">
      {selected?.status==='loading'&&<p role="status">Loading the linked review…</p>}{selected?.status==='error'&&<p role="status">The linked review is unavailable.</p>}
      <PublishedReviews helpfulButton={helpful.button} compactProfile={compactProfile} inviteFirst={inviteFirst} guideKey={guideKey} state={reviews} linkedReview={linkedReview} profilePath={profilePath} guideName={guideName} allowSignIn={canReview&&session==='signed_out'} onReport={canReview&&session==='signed_in'?reportReview:undefined}/>
      {helpful.retry}
    </section></GuideReviewReplies>}
    {children}
    {details.status==='ready'&&details.value&&<section className="card"><h2>Captain-declared details</h2><p>These details were supplied by the approved captain and are not independently verified.</p>{details.value.boat&&<p><strong>Boat:</strong> {details.value.boat}</p>}{details.value.gear&&<p><strong>Gear:</strong> {details.value.gear}</p>}{details.value.yearsExperience!==null&&<p><strong>Years of experience:</strong> {details.value.yearsExperience}</p>}{details.value.expertise&&<p><strong>Expertise:</strong> {details.value.expertise}</p>}{details.value.species&&<p><strong>Species:</strong> {details.value.species}</p>}</section>}
    {showReviewTools&&<section className="section launch-controls" id="write-review">
      {historyOnly ? <details><summary>Check a previous submission</summary>
        <AuthPanel emailOnly profilePath={profilePath} onSignedIn={onSignedIn}/>
      </details> : (!compactProfile || (page && (canReview || formActivated || session==='signed_in'))) && <>
      <h2>Rate {reviewName}</h2>
      {reviews.status==='ready'?<>{session==='signed_out'&&<>
        {canReview&&<OverallRating alignOnEntry name={guideKey+'-starter'} value={starterRating} onChange={setStarterRating}/>}
        {canReview&&starterRating&&<p>Choose your stars again after signing in. Unsigned ratings aren’t saved.</p>}
        <p>{canReview?'Sign in to share a firsthand experience with this guide.':'Sign in to check your existing submissions.'}</p>
      </>}
        {session==='loading'&&<p role="status">Checking your account…</p>}{session==='error'&&<p role="status">Your account status is temporarily unavailable.</p>}
        {session==='signed_in'&&<>{ownReview.status==='loading'&&<p role="status">Checking your review for this guide…</p>}{ownReview.status==='error'&&<><p role="status">Your review status is temporarily unavailable.</p><button type="button" onClick={()=>void loadOwnReview()}>Retry review status</button></>}
          {reviewAccount&&ownReview.status==='ready'&&!hasActiveReview&&(canReview||formActivated)&&<ReviewSubmission charter={charter} allowSmokingQuestion={smokingQuestionEnabled} key={`${guideKey}:${reviewAccount}`} draftScope={{...stableSource,accountId:reviewAccount}} {...(listedTripDetails?{listedTripDetails}:{})} allowTripResponses allowTripFeatures={tripFeaturesEnabled&&instantPublication} allowNamedWater={namedWatersEnabled&&instantPublication} instantPublication={instantPublication} legacyLivePublication={legacyLivePublication} writeAvailable={canReview} onCheckBeforeRetry={checkBeforeRetry} onSubmit={submitFirstReview}/>}
          {!compactProfile&&writeReady===false&&<><p role="status">Reviews aren’t available for this guide right now.</p>{source.jurisdiction!=='WA'&&<button type="button" onClick={()=>void loadWriteReady()}>Check review availability</button>}</>}
          {!compactProfile&&writeReady==='error'&&<p role="status">We couldn’t check review availability. Try again before submitting.</p>}
          <section id="your-submissions"><h3>Your submissions</h3>{existingReview&&<div><p>Review: <strong>{existingReview.status}</strong></p><p>{existingReview.status==='pending'?'Your review is private and has not been published.':existingReview.status==='published'?'Your review is published.':existingReview.status==='removed'?'Your review is no longer published.':'Your review was not published.'}</p>{instantPublication&&canReview&&existingReview.status==='pending'&&<details>
              <summary>Publish your earlier review</summary>
              <p>This makes your earlier rating, any write-up and optional answers public. Continue only if you want to publish the entire review.</p>
              <button type="button" disabled={pendingBusy||!!pendingError} onClick={()=>void publishPendingReview(existingReview.id)}>Confirm I took this trip and publish</button>
              {pendingError&&<><p role="alert">{pendingError}</p><button type="button" onClick={()=>{void checkBeforeRetry().then(()=>setPendingError('')).catch(()=>setPendingError('We couldn’t check your review status. Try again shortly.'));}}>Check review status</button></>}
            </details>}{
            canReview&&existingReview.status==='published'&&reviewAccount&&reviews.page.catchPhotosEnabled&&
            <CatchPhotoEditor key={reviewAccount+':'+existingReview.id} source={stableSource} reviewId={existingReview.id}
              hasPhoto={reviews.page.reviews.some(r=>r.id===existingReview.id&&!!r.catchPhotoId)}
              readPhotoId={async()=>(await reviewApi.publicReview(stableSource,existingReview.id)).catchPhotoId??null}
              getToken={async()=>{
                const current=(await authClient?.auth.getSession())?.data.session;
                return current?.user.id===reviewAccount?current.access_token:null;
              }} onChanged={()=>setPublishedVersion(version=>version+1)}/>
          }{canReview&&existingReview.status==='published'&&!pendingRevision&&!more&&submissions!==null&&!statusError&&<button type="button" disabled={revisionBusy} onClick={()=>void editReview(existingReview.id)}>Edit your review</button>}{existingReview.status==='published'&&<p><a href={`#review-${existingReview.id}`}>View your published review</a></p>}{existingReview.status==='published'&&pendingRevision&&<p>Your earlier edit is private. The published review is unchanged.</p>}</div>}{statusError?<><p role="status">Your submission status is temporarily unavailable.</p><button type="button" onClick={()=>void loadSubmissions()}>Retry status</button></>:submissions===null?<p role="status">Loading your submissions…</p>:<>{history.map(item=><div key={`${item.kind}:${item.id}`}><p>{item.kind==='review'?'Earlier review':item.kind==='revision'?'Review edit':'Claim request'}: <strong>{item.status}</strong></p><p>{nextSteps(item)}</p></div>)}{more&&<><p>Load the remaining submissions to check your full review history.</p><button type="button" onClick={()=>void loadSubmissions(nextOffset)}>Load more submissions</button></>}</>}
            {revisionError&&<p role="alert">{revisionError}</p>}{revision&&reviewAccount&&<ReviewSubmission charter={charter} allowSmokingQuestion={smokingQuestionEnabled} key={`${guideKey}:${reviewAccount}:${revision.id}:${revision.editorId}`} draftScope={{...stableSource,accountId:reviewAccount,reviewId:revision.id}} initial={revision.initial} mode="revision" {...(listedTripDetails?{listedTripDetails}:{})} allowTripResponses allowTripFeatures={tripFeaturesEnabled&&instantPublication} allowNamedWater={namedWatersEnabled&&instantPublication} instantPublication={instantPublication} legacyLivePublication={legacyLivePublication} writeAvailable={canReview} priorRevisionId={revision.priorRevisionId} onCheckBeforeRetry={checkRevisionBeforeRetry} onClose={()=>setRevision(null)} onSubmit={submitRevision}/>}
          </section>
        </>}
        <AuthPanel profilePath={profilePath} onSignedIn={onSignedIn}/>
      </>:<p role="status">Review tools are temporarily unavailable for this listing.</p>}
      {washington&&<ReturnToResults fallback="/"/>}
    </>}
    </section>}
    {!compactProfile&&<ProfileSharing profilePath={profilePath} guideName={guideName} reviewAvailable={reviews.status==='ready'&&canReview}/>}
  </>;
}
