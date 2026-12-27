'use client';

import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import AuthPanel,{client as authClient} from '@/components/AuthPanel';
import {notifyGuideRatingChange} from '@/lib/public-guide-ratings';
import {createLaunchClient,LaunchClientError,type OperatorItem,type ReportAction,type SubmissionKind} from '@/lib/launch-client';

import {GuidePhotoReports} from './GuidePhotos';
import LinkedModeratorReview from './LinkedModeratorReview';
import type {LinkedReview} from '@/lib/moderation-link';
import ProfileConfirmationEditor from './ProfileConfirmationEditor';
import type {ConfirmationSearch} from '@/lib/profile-confirmation-client';
import TripProposalQueue from './TripProposalQueue';
import ListingSuggestionQueue from './ListingSuggestionQueue';
import WebsiteRequestQueue from './WebsiteRequestQueue';
import AdminPeople from './AdminPeople';
import ClaimIntakeAnswers from './ClaimIntakeAnswers';
import ClaimEvidenceFacts from './ClaimEvidenceFacts';
import {sitePreviewPathForProfile} from '@/lib/site-preview/paths.mjs';
import ClaimAlertStatus from './ClaimAlertStatus';
import AdminPulse from './AdminPulse';
import AdminDockTalk from './AdminDockTalk';
import AdminTripRequests from './AdminTripRequests';
import AdminWebsiteBilling from './AdminWebsiteBilling';
import {ADMIN_TOOLS,ADMIN_QUEUES,APPROVAL_NOTE_STARTERS,CLAIM_REJECTION_REASONS,REVIEW_NOTE_STARTERS,REVIEW_REJECTION_REASONS,
  REVISION_REJECTION_REASONS,countText,decisionProblem,decisionReason,defaultQueue,isMainQueue,isOverdue,queueFromHash,
  sideQueueCounts,submittedDate,waitingFor,type AdminCounts,type AdminQueue} from '@/lib/admin-attention';

type Access = {status:'loading'|'signed_out'|'denied'|'expired'|'error'} | {status:'operator';epoch:number};
type DecisionFeedback = {
  phase:'invalid'|'saving'|'confirmed'|'uncertain'|'checking'|'absent'|'retry';
  text:string;
};
const rowKey=(item:OperatorItem)=>`${item.kind}:${item.id}`;
const noteId=(item:OperatorItem)=>`decision-note-${item.kind}-${item.id}`;
const isBusy=(feedback:DecisionFeedback|undefined)=>feedback?.phase==='saving'||feedback?.phase==='checking';
const needsQueueCheck='The decision could not be confirmed. Check the pending queue before trying again.';
const queueTitles:Record<SubmissionKind,string>={claim:'Pending claims',review:'Pending reviews',revision:'Review edits',report:'Flagged reviews'};
const emptyQueue:Record<SubmissionKind,string>={claim:'No pending claims.',review:'No pending reviews on this page.',revision:'No pending review edits on this page.',report:'No open flags on this page.'};

/** Access and every operation are independently checked by the server. */
export function AdminConsole({
  claimsOnly=false,claimsEnabled=false,offeringsEnabled=false,suggestionsEnabled=false,guidePhotosEnabled=false,linkedReview=null,confirmationSearch
}:{
  claimsOnly?:boolean;claimsEnabled?:boolean;offeringsEnabled?:boolean;suggestionsEnabled?:boolean;guidePhotosEnabled?:boolean;linkedReview?:LinkedReview|null;confirmationSearch?:ConfirmationSearch
}) {
  const [access,setAccess]=useState<Access>({status:'loading'});
  // Patch 31: tabs replace the submission-type dropdown. null until the attention counts pick a default.
  const [tab,setTab]=useState<AdminQueue|null>(null),[counts,setCounts]=useState<AdminCounts|null>(null);
  const kind:SubmissionKind=isMainQueue(tab)?tab:'report';
  const [offset,setOffset]=useState(0),[items,setItems]=useState<OperatorItem[]|null>(null),[error,setError]=useState(''),[message,setMessage]=useState(''),[notes,setNotes]=useState<Record<string,string>>({});
  const [decisions,setDecisions]=useState<Record<string,DecisionFeedback|undefined>>({});
  // Patch 49: bumping this re-reads the Pulse bar without moving the admin's "last visit" mark.
  const [pulseRefresh,setPulseRefresh]=useState(0);
  const processing=useRef(new Set<string>());
  const authEpoch=useRef(0),queueEpoch=useRef(0);
  const actor=useRef<string|null|undefined>(undefined);
  const getAccessToken=useCallback(async(epoch=authEpoch.current)=>{
    const expected=actor.current;
    const session=(await authClient?.auth.getSession())?.data.session;
    return expected&&session?.user.id===expected&&epoch===authEpoch.current?session.access_token:null;
  },[]);
  const api=useMemo(()=>createLaunchClient({enabled:true,getAccessToken}),[getAccessToken]);
  const verifyAccess=useCallback(async(epoch:number)=>{
    if(epoch!==authEpoch.current)return;
    try{
      const result=await api.session();
      if(epoch===authEpoch.current)setAccess(result.operator?{status:'operator',epoch}:{status:'denied'});
    }catch(error){
      if(epoch===authEpoch.current)setAccess({status:error instanceof LaunchClientError&&error.code==='sign_in_required'?'expired':'error'});
    }
  },[api]);
  function retryAccess(){
    if(!actor.current||access.status==='expired'){
      // The initial provider read failed. Re-entering the page reinitializes that read.
      window.location.reload();
      return;
    }
    setAccess({status:'loading'});setItems(null);
    void verifyAccess(++authEpoch.current);
  }
  const load=useCallback(async()=>{
    if(access.status!=='operator'||access.epoch!==authEpoch.current||!isMainQueue(tab))return;
    const {epoch}=access,queue=++queueEpoch.current;
    setItems(null);setError('');
    try{
      const rows=await api.operatorQueue(kind,offset,50);
      if(epoch===authEpoch.current&&queue===queueEpoch.current)setItems(rows);
    }catch(error){
      if(epoch!==authEpoch.current||queue!==queueEpoch.current)return;
      if(error instanceof LaunchClientError&&error.code==='sign_in_required')setAccess({status:'expired'});
      else if(error instanceof LaunchClientError&&error.code==='forbidden')setAccess({status:'denied'});
      else setError('The moderation queue is temporarily unavailable.');
    }
  },[access,api,kind,offset,tab]);
  const enabledQueues=useMemo(()=>ADMIN_QUEUES.map(queue=>queue.id).filter(id=>
    claimsOnly?id==='claim':id==='claim'?claimsEnabled:id==='suggestions'?suggestionsEnabled:id==='trips'?offeringsEnabled:id==='photos'?guidePhotosEnabled:true),
  [claimsOnly,claimsEnabled,suggestionsEnabled,offeringsEnabled,guidePhotosEnabled]);
  // Counts come from each queue's own endpoint, so the page needs no new database operation.
  const loadCounts=useCallback(async(epoch:number)=>{
    if(epoch!==authEpoch.current)return;
    const main=Promise.all(enabledQueues.filter(isMainQueue).map(async queue=>{
      try{return [queue,(await api.operatorQueue(queue,0,100)).length] as const}catch{return [queue,null] as const}
    }));
    const side=claimsOnly?Promise.resolve({}):sideQueueCounts(()=>getAccessToken(epoch),{suggestions:enabledQueues.includes('suggestions'),trips:enabledQueues.includes('trips'),
      photos:enabledQueues.includes('photos'),websites:true},(input,init)=>fetch(input,init)).catch(()=>({}) as AdminCounts);
    const [mainCounts,sideCounts]=await Promise.all([main,side]);
    if(epoch!==authEpoch.current)return;
    const next:AdminCounts={...Object.fromEntries(mainCounts),...sideCounts};
    setCounts(next);
    // An explicit #claims-style link wins; otherwise open the first queue with something waiting.
    const linked=queueFromHash(typeof window!=='undefined'?window.location?.hash:'');
    // Patch 34: a profile-confirmation search (?confirmGuide=) reopens that tool; tools are never the default otherwise.
    const tool=claimsOnly?null:linked==='people'||linked==='confirm'?linked:confirmationSearch?.query?'confirm':null;
    setTab(previous=>previous??tool??(linked&&enabledQueues.includes(linked)?linked:defaultQueue(enabledQueues,next)));
  },[api,enabledQueues,getAccessToken,confirmationSearch?.query,claimsOnly]);
  useEffect(()=>{
    if(access.status==='operator')void loadCounts(access.epoch);
  },[access,loadCounts]);
  useEffect(()=>{
    if(!authClient){setAccess({status:'error'});return}
    let active=true,timer:number|undefined;
    function observe(id:string|null){
      if(!active||id===actor.current)return;
      actor.current=id;
      const epoch=++authEpoch.current;
      queueEpoch.current++;
      window.clearTimeout(timer);
      processing.current=new Set();
      setDecisions({});
      setItems(null);setNotes({});setError('');setMessage('');
      setTab(null);setCounts(null);setOffset(0);
      setAccess({status:id?'loading':'signed_out'});
      // Auth callbacks run under the provider lock. All API and auth reads run later.
      if(id)timer=window.setTimeout(()=>void verifyAccess(epoch),0);
    }
    const {data:{subscription}}=authClient.auth.onAuthStateChange((_event,session)=>observe(session?.user.id??null));
    void authClient.auth.getSession().then(({data,error})=>{
      if(!active||actor.current!==undefined)return;
      if(error)setAccess({status:'error'});
      else observe(data.session?.user.id??null);
    }).catch(()=>{if(active&&actor.current===undefined)setAccess({status:'error'})});
    return()=>{
      active=false;
      actor.current=undefined;
      authEpoch.current++;queueEpoch.current++;
      window.clearTimeout(timer);
      subscription.unsubscribe();
    };
  },[verifyAccess]);
  useEffect(()=>{void load()},[load]);

  function showDecision(key:string,feedback:DecisionFeedback|undefined){
    setDecisions(previous=>({...previous,[key]:feedback}));
  }
  async function decide(item:OperatorItem,approve:boolean,preset?:string){
    if(access.status!=='operator'||access.epoch!==authEpoch.current||item.kind==='report'||
       (item.kind==='claim'?!claimsEnabled:item.ownSubmission!==false)||(approve&&!item.canApprove))return;
    const {epoch}=access,key=rowKey(item),pending=processing.current;
    const phase=decisions[key]?.phase;
    if(pending.has(key)||(phase&&phase!=='invalid'&&phase!=='retry'))return;
    // Patch 31/36: claims, reviews and review edits approve in one click; the note is optional.
    // A rejection still needs a reason: a one-click preset, the typed note, or both.
    const reason=decisionReason(preset,notes[key]??''),problem=decisionProblem(approve,reason);
    if(problem){
      showDecision(key,{phase:'invalid',text:problem});
      document.getElementById(noteId(item))?.focus();
      return;
    }
    pending.add(key);
    showDecision(key,{phase:'saving',text:approve?'Submitting approval…':'Submitting rejection…'});
    try{
      const receipt=await api.operatorDecide(item.kind,item.id,approve,reason);
      if(approve&&(item.kind==='review'||item.kind==='revision'))notifyGuideRatingChange();
      if(epoch!==authEpoch.current)return;
      setNotes(previous=>{
        const next={...previous};
        delete next[key];
        return next;
      });
      showDecision(key,{phase:'confirmed',text:`Decision confirmed: ${receipt.status}.`});
      setCounts(previous=>previous&&typeof previous[item.kind]==='number'?{...previous,[item.kind]:Math.max(0,previous[item.kind]!-1)}:previous);
    }catch{
      if(epoch===authEpoch.current)showDecision(key,{phase:'uncertain',text:needsQueueCheck});
    }finally{pending.delete(key)}
  }

  async function checkDecision(item:OperatorItem){
    const key=rowKey(item),pending=processing.current;
    if(access.status!=='operator'||access.epoch!==authEpoch.current||pending.has(key)||decisions[key]?.phase!=='uncertain')return;
    const {epoch}=access,queue=queueEpoch.current;
    pending.add(key);
    showDecision(key,{phase:'checking',text:'Checking the pending queue…'});
    try{
      const rows=await api.operatorQueue(kind,offset,50);
      if(epoch!==authEpoch.current)return;
      if(queue!==queueEpoch.current){
        showDecision(key,{phase:'uncertain',text:needsQueueCheck});
        return;
      }
      const fresh=rows.find(row=>rowKey(row)===key);
      if(fresh){
        setItems(previous=>previous?.map(row=>rowKey(row)===key?fresh:row)??null);
        showDecision(key,{phase:'retry',text:item.kind==='report'?'This flag is still open. Review your note before trying again.':'This submission is still pending. Review your note before trying again.'});
      }else{
        showDecision(key,{phase:'absent',text:item.kind==='report'?'This flag is no longer on this queue page. Its outcome could not be confirmed here.':'This submission is no longer on this pending page. Its outcome could not be confirmed here.'});
      }
    }catch(error){
      if(epoch!==authEpoch.current)return;
      showDecision(key,{phase:'uncertain',text:'The pending queue could not be checked. Try checking again.'});
      if(error instanceof LaunchClientError&&error.code==='sign_in_required')setAccess({status:'expired'});
      if(error instanceof LaunchClientError&&error.code==='forbidden')setAccess({status:'denied'});
    }finally{pending.delete(key)}
  }
  async function resolveReport(item:OperatorItem,action:ReportAction){
    if(access.status!=='operator'||access.epoch!==authEpoch.current||item.kind!=='report')return;
    const {epoch}=access,key=rowKey(item),pending=processing.current;
    const phase=decisions[key]?.phase;
    if(pending.has(key)||(phase&&phase!=='invalid'&&phase!=='retry'))return;
    const reason=(notes[key]??'').trim();
    if(action==='remove'&&!reason){
      showDecision(key,{phase:'invalid',text:'Enter a reason before removing this review.'});
      document.getElementById(noteId(item))?.focus();
      return;
    }
    pending.add(key);setError('');setMessage('');
    showDecision(key,{phase:'saving',text:action==='remove'?'Removing review…':'Dismissing flag…'});
    try{
      const receipt=await api.resolveReport(item.id,reason,action);
      if(receipt.reviewId!==item.reviewId)throw new Error('Unconfirmed review identity');
      if(action==='remove'&&receipt.reviewStatus==='removed')notifyGuideRatingChange();
      if(epoch!==authEpoch.current)return;
      setNotes(previous=>{const next={...previous};delete next[key];return next});
      const text=action==='remove'?'Review removed from public view. Flag resolved.':
        receipt.reviewStatus==='published'?'Flag dismissed. The review remains published.':'Flag dismissed. The review’s publication status was unchanged.';
      showDecision(key,{phase:'confirmed',text});
      setCounts(previous=>typeof previous?.report==='number'?{...previous,report:Math.max(0,previous.report-1)}:previous);
    }catch{
      if(epoch===authEpoch.current)showDecision(key,{phase:'uncertain',text:needsQueueCheck});
    }finally{pending.delete(key)}
  }
  const busy=Object.values(decisions).some(isBusy);
  /** Patch 36: the one-click decision controls shared by claims, pending reviews and review edits. */
  function oneClickDecision(item:OperatorItem,{locked,invalid,starters,rejections}:{locked:boolean;invalid:boolean;
    starters:readonly string[];rejections:readonly string[]}){
    const key=rowKey(item),id=noteId(item);
    return <>
      <div className="launch-actions">
        <button type="button" disabled={locked||!item.canApprove} onClick={()=>void decide(item,true)}>Approve</button>
      </div>
      <label htmlFor={id}>Private note (optional)</label>
      <p id={`${id}-help`}>Approving needs no note. A note you add is kept privately with the decision and added to a rejection reason. Maximum 500 characters.</p>
      <div className="admin-note-starters" role="group" aria-label="Approval note starters">
        {starters.map(starter=><button type="button" key={starter} className="admin-quiet" disabled={locked}
          onClick={()=>setNote(key,starter,invalid)}>{starter}</button>)}
      </div>
      <textarea id={id} maxLength={500} readOnly={locked} aria-invalid={invalid||undefined}
        aria-describedby={`${id}-help${invalid?` ${id}-feedback`:''}`} value={notes[key]??''} onChange={e=>setNote(key,e.target.value,invalid)}/>
      <fieldset className="admin-reject" disabled={locked}>
        <legend>Reject in one click</legend>
        <div className="launch-actions">
          {rejections.map(reason=><button type="button" key={reason} className="admin-secondary"
            onClick={()=>void decide(item,false,reason)}>{reason}</button>)}
          <button type="button" className="admin-secondary" onClick={()=>void decide(item,false)}>Reject with my note</button>
        </div>
      </fieldset>
    </>;
  }
  function openQueue(queue:AdminQueue){
    if(busy||queue===tab)return;
    queueEpoch.current++;setItems(null);setOffset(0);setMessage('');setTab(queue);
  }
  const setNote=(key:string,value:string,invalid:boolean)=>{
    setNotes(previous=>({...previous,[key]:value}));
    if(invalid)showDecision(key,undefined);
  };
  // Patch 49: the Pulse bar is the first thing on the page; it now carries the overall waiting-items counter that used
  // to sit under the sign-in panel (patch 31's attention summary), plus published reviews and site visits.
  return <main className="launch-controls">
    {!claimsOnly&&access.status==='operator'&&<AdminPulse key={'pulse-'+access.epoch} epoch={access.epoch} getAccessToken={getAccessToken} counts={counts}
      enabledQueues={enabledQueues} onOpen={openQueue} refresh={pulseRefresh}/>}
    {!claimsOnly&&access.status==='operator'&&<AdminDockTalk key={'dock-'+access.epoch} epoch={access.epoch} getAccessToken={getAccessToken} refresh={pulseRefresh}/>}
    {!claimsOnly&&access.status==='operator'&&<AdminTripRequests key={'trips-'+access.epoch} epoch={access.epoch} getAccessToken={getAccessToken} refresh={pulseRefresh}/>}
    {!claimsOnly&&access.status==='operator'&&<AdminWebsiteBilling key={'billing-'+access.epoch} epoch={access.epoch} getAccessToken={getAccessToken} refresh={pulseRefresh}/>}
    <p className="eyebrow">SITE OPERATIONS</p><h1>Moderation</h1><AuthPanel moderator moderatorReview={linkedReview}/>
    {access.status==='loading'&&<p role="status">Checking operator access…</p>}{access.status==='signed_out'&&<p>Sign in with an authorized operator account.</p>}{access.status==='denied'&&<p role="status">This account does not have operator access. Sign out, then use your authorized moderator email.</p>}
    {access.status==='expired'&&<p role="status">Your moderator session could not be verified. Check access again, or sign out and request a new link.</p>}
    {access.status==='error'&&<p role="status">Operator access is temporarily unavailable.</p>}
    {(access.status==='denied'||access.status==='expired'||access.status==='error')&&<button type="button" onClick={retryAccess}>Check access again</button>}
    {access.status==='operator'&&linkedReview&&<LinkedModeratorReview key={access.epoch+linkedReview.id} link={linkedReview} api={api}/>}
    {access.status==='operator'&&<section className="admin-attention" aria-labelledby="admin-attention-heading">
      <h2 id="admin-attention-heading">Queues</h2>
      <div className="admin-queue-tabs" role="group" aria-label="Moderation queues">
        {ADMIN_QUEUES.filter(queue=>enabledQueues.includes(queue.id)).map(queue=>{
          const count=counts?.[queue.id];
          return <button type="button" key={queue.id} id={'queue-'+queue.anchor} aria-pressed={tab===queue.id} aria-controls="admin-queue-panel"
            className={'admin-queue-tab'+(typeof count==='number'&&count>0?' has-items':'')} disabled={busy}
            onClick={()=>openQueue(queue.id)}>
            <span className="admin-queue-count">{countText(counts?count:undefined,queue.cap)}</span>
            <span className="admin-queue-label">{queue.label}</span>
          </button>;
        })}
      </div>
      <div className="admin-tools" role="group" aria-label="Other admin tools">
        {!claimsOnly&&ADMIN_TOOLS.filter(tool=>tool.id!=='confirm'||confirmationSearch).map(tool=><button type="button" key={tool.id} id={'queue-'+tool.anchor}
          aria-pressed={tab===tool.id} aria-controls="admin-queue-panel" className="admin-quiet" disabled={busy}
          onClick={()=>openQueue(tool.id)}>{tool.label}</button>)}
        <button type="button" className="admin-quiet" disabled={busy} onClick={()=>{void loadCounts(access.epoch);setPulseRefresh(value=>value+1)}}>Refresh counts</button>
      </div>
    </section>}
    {access.status==='operator'&&tab===null&&<p role="status">Opening the queue that needs you first…</p>}
    {access.status==='operator'&&isMainQueue(tab)&&<section id="admin-queue-panel" aria-labelledby="admin-queue-heading"><h2 id="admin-queue-heading">{queueTitles[kind]}</h2>
      {error&&<p role="alert">{error}</p>}{message&&<p role="status">{message}</p>}
      {items===null?!error&&<p role="status">{kind==='report'?'Loading flagged reviews…':kind==='claim'?'Loading pending claims…':'Loading submissions…'}</p>:items.length===0?<p>{emptyQueue[kind]}</p>:items.map(item=>{
        const key=rowKey(item),feedback=decisions[key],id=noteId(item);
        const invalid=feedback?.phase==='invalid';
        const locked=isBusy(feedback)||feedback?.phase==='uncertain';
        const settled=feedback?.phase==='confirmed'||feedback?.phase==='absent';
        const claim=item.kind==='claim'?item.claim:undefined;
        return <article className={'card'+(claim?' admin-claim':'')} key={key}>
          <h3>{claim?(item.guideName??'Listing unavailable'):<>{item.kind==='review'?'Review':item.kind==='claim'?'Claim request':item.kind==='revision'?'Review edit':'Review report'} · {item.guideName??'Listing unavailable'}</>}</h3>
          {!settled&&claim&&claimsEnabled&&<>
            <p className="admin-claim-when">Submitted {submittedDate(item.createdAt)} · <strong className={isOverdue(item.createdAt)?'admin-overdue':undefined}>{waitingFor(item.createdAt)}</strong></p>
            {item.guideProfilePath&&<p><a className="admin-profile-link" href={item.guideProfilePath} target="_blank" rel="noopener noreferrer">Open public profile<span className="sr-only"> (opens in a new tab)</span></a></p>}
            <dl className="admin-claim-facts">
              <dt>Claimant</dt><dd>{claim.claimantName||'Unavailable'}</dd>
              <dt>Business</dt><dd>{claim.businessName||'Not supplied'}</dd>
              <dt>Listing</dt><dd>{claim.jurisdiction==='US'?'National':claim.jurisdiction==='WA'?'Washington':'Oregon'} · {claim.sourceId||'Unavailable'}</dd>
              <ClaimEvidenceFacts evidence={claim.evidence} previewHref={sitePreviewPathForProfile(item.guideProfilePath)}/>
            </dl>
            <ClaimAlertStatus claimId={item.id}/>
            <ClaimIntakeAnswers claimId={item.id}/>
            {claim.proofPending&&<p>Ownership proof has not been verified for this application. Verify it before approving, or reject it.</p>}
            {!item.canApprove&&<p>Required information is unavailable; approval is disabled.</p>}
            {oneClickDecision(item,{locked,invalid,starters:APPROVAL_NOTE_STARTERS,rejections:CLAIM_REJECTION_REASONS})}
          </>}
          {!settled&&!claim&&<>
            {item.guideProfilePath&&<p><a href={item.guideProfilePath}>{item.guideProfilePath.startsWith('/washington/')?'Washington listing':'National listing'} {item.guideProfilePath.split('/').at(-1)}</a></p>}
            {item.reviewId&&<p>Review reference: {item.reviewId}</p>}
            <p>Submitted {submittedDate(item.createdAt)} · {waitingFor(item.createdAt)}</p><p style={{whiteSpace:'pre-wrap'}}>{item.description}</p>
            {item.kind==='claim'&&<ClaimIntakeAnswers claimId={item.id}/>}
            {item.kind==='report'?<>
              <p>Review the flag, then keep the review or remove it from public view.</p>
              <label htmlFor={id}>Private decision note</label>
              <p id={`${id}-help`}>A reason is required to remove a review. A note is optional when dismissing a flag. Maximum 500 characters.</p>
              <textarea id={id} maxLength={500} readOnly={locked} aria-invalid={invalid||undefined}
                aria-describedby={`${id}-help${invalid?` ${id}-feedback`:''}`} value={notes[key]??''} onChange={e=>setNote(key,e.target.value,invalid)}/>
              <div className="launch-actions">
                <button type="button" disabled={locked} onClick={()=>void resolveReport(item,'keep')}>Keep review and dismiss flag</button>
                <button type="button" disabled={locked} onClick={()=>void resolveReport(item,'remove')}>Remove review</button>
              </div>
            </>
              :item.kind==='claim'||item.ownSubmission!==false?<p>{item.kind==='claim'?'Claim decisions are unavailable.':item.ownSubmission===true
                ?'Your submission. Another moderator must make the decision.'
                :'Submission ownership could not be confirmed. Decisions are unavailable.'}</p>
              :<>
                {!item.canApprove&&<p>Required information is unavailable; approval is disabled.</p>}
                {oneClickDecision(item,{locked,invalid,starters:REVIEW_NOTE_STARTERS,
                  rejections:item.kind==='revision'?REVISION_REJECTION_REASONS:REVIEW_REJECTION_REASONS})}
              </>}
          </>}
          <div id={`${id}-feedback`} role="alert">{invalid||feedback?.phase==='uncertain'?feedback?.text:null}</div>
          <div role="status">{feedback&&!invalid&&feedback.phase!=='uncertain'?feedback.text:null}</div>
          {(feedback?.phase==='uncertain'||feedback?.phase==='checking')&&
            <button type="button" disabled={feedback.phase==='checking'} onClick={()=>void checkDecision(item)}>Check pending queue</button>}
        </article>;
      })}
      <div className="launch-actions">
        {offset>0&&<button type="button" disabled={busy} onClick={()=>setOffset(Math.max(0,offset-50))}>Previous page</button>}
        {items?.length===50&&<button type="button" disabled={busy} onClick={()=>setOffset(offset+50)}>Next page</button>}
        <button type="button" disabled={busy} onClick={()=>{void load();void loadCounts(access.epoch)}}>Refresh queue</button>
      </div>
    </section>}
    {access.status==='operator'&&tab==='photos'&&guidePhotosEnabled&&<div id="admin-queue-panel"><GuidePhotoReports key={'guide-photos-'+access.epoch} getAccessToken={()=>getAccessToken(access.epoch)}/></div>}
    {access.status==='operator'&&tab==='suggestions'&&suggestionsEnabled&&<div id="admin-queue-panel"><ListingSuggestionQueue key={'listing-suggestions-'+access.epoch} epoch={access.epoch} getAccessToken={getAccessToken}/></div>}
    {access.status==='operator'&&tab==='trips'&&offeringsEnabled&&<div id="admin-queue-panel"><TripProposalQueue key={access.epoch}/></div>}
    {access.status==='operator'&&tab==='people'&&<div id="admin-queue-panel"><AdminPeople key={'people-'+access.epoch} epoch={access.epoch} getAccessToken={getAccessToken}/></div>}
    {access.status==='operator'&&tab==='confirm'&&confirmationSearch&&<div id="admin-queue-panel"><ProfileConfirmationEditor key={access.epoch+':'+confirmationSearch.query}
      search={confirmationSearch} epoch={access.epoch} getAccessToken={getAccessToken}/></div>}
    {access.status==='operator'&&tab==='websites'&&<div id="admin-queue-panel"><WebsiteRequestQueue key={'website-requests-'+access.epoch} epoch={access.epoch} getAccessToken={getAccessToken}/></div>}
  </main>;
}
