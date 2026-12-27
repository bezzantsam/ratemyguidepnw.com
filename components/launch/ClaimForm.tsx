'use client';

// Patch 38: the claim request as a short guided flow, one submit at the end.
//   Step 1  Do you have a website?  Yes -> web address · Not yet -> website offer (optional "contact me" checkbox)
//   Step 2  Help anglers find you (optional; the parent's checklist, when the intake is on)
//   Step 3  Show it's you: your name (the only required answer) and anything else, then Submit.
// Next never blocks on an empty step. Nothing in the evidence area is required (migration 38).
import {useEffect,useId,useRef,useState,type ReactNode} from 'react';
import {claimWebsite,composeClaimEvidence,noteRoom,type ClaimWebsiteAnswer} from '@/lib/claim-evidence.mjs';
import {FOUNDING_OFFER,WEBSITE_PLANS} from '@/lib/website-plans/plans.mjs';
import {INTAKE_INTRO} from './AmenitiesChecklist';
import {SubmissionStatus} from './SubmissionViews';
import {isSubmissionReceipt,validateClaimDraft,type ClaimDraft,type SubmissionReceipt} from './submission-model';
import type {FoundingSpots} from './website-request-client';

export type ClaimFormDraft=ClaimDraft&{website:ClaimWebsiteAnswer};
type Step='website'|'intake'|'you';

const STARTER_PRICE=WEBSITE_PLANS[0].monthly;
/** The offer card's wording: the founding line only while spots are left. */
export function websiteOfferText(spots:FoundingSpots|null|undefined):string {
  return spots&&spots.left>0
    ?`We build websites for guides. $${STARTER_PRICE}/month, and as one of our first ${spots.cap} founding guides your first ${FOUNDING_OFFER.trialDays} days are free. Cancel before then and you pay nothing.`
    :`We build websites for guides. $${STARTER_PRICE}/month.`;
}
export const PREVIEW_LINK_LABEL='See a free preview of your site';
export const WEBSITE_INTEREST_LABEL='Yes, I’m interested — contact me about a website';

/**
 * intake: the optional "Help anglers find you" questions (owned by the parent, saved with the claim). businessName:
 * with an intake, the business name the guide gave there (sent with the claim); without one, the listing's name,
 * which prefills this form's own business field. initialWebsite: the listing's website, prefilled under "Yes".
 */
export function ClaimForm({onSubmit,intake,businessName='',initialWebsite='',foundingSpots,previewHref}:{
  onSubmit:(draft:ClaimFormDraft)=>Promise<SubmissionReceipt>;intake?:ReactNode;businessName?:string;initialWebsite?:string;
  /** Patch 43: this listing's website preview, linked from the "Not yet" answer. */
  previewHref?:string|null;
  foundingSpots?:FoundingSpots|null;
}) {
  const prefix=useId();
  const steps:Step[]=intake?['website','intake','you']:['website','you'];
  const [step,setStep]=useState(0);
  const [hasWebsite,setHasWebsite]=useState<'yes'|'no'|''>(initialWebsite?'yes':'');
  const [url,setUrl]=useState(initialWebsite);
  const [wantsWebsite,setWantsWebsite]=useState(false);
  const [claimantName,setClaimantName]=useState('');
  const [ownBusiness,setOwnBusiness]=useState(businessName);
  const [note,setNote]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [invalid,setInvalid]=useState<'website'|'claimant'|'claim'>();
  function fieldError(field:NonNullable<typeof invalid>,message:string){
    setInvalid(field);setError(message);
    if(invalid===field)document.getElementById(`${prefix}-${field}`)?.focus();
  }
  useEffect(()=>{
    if(invalid)document.getElementById(`${prefix}-${invalid}`)?.focus();
  },[invalid,prefix]);
  function clearFieldError(){
    if(invalid){setInvalid(undefined);setError('');}
  }
  function validation(field:NonNullable<typeof invalid>,help?:string){
    const failed=invalid===field;
    return {'aria-invalid':failed||undefined,'aria-describedby':failed?[help,`${prefix}-error`].filter(Boolean).join(' '):help};
  }
  const [receipt,setReceipt]=useState<SubmissionReceipt|null>(null);
  const submitting=useRef(false);
  const heading=useRef<HTMLHeadingElement>(null);
  const moved=useRef(false);
  useEffect(()=>{if(moved.current)heading.current?.focus();},[step]);

  const current=steps[Math.min(step,steps.length-1)];
  const last=step>=steps.length-1;
  function website():ClaimWebsiteAnswer|null {
    if(hasWebsite==='no')return {kind:'none',wantsWebsite};
    if(hasWebsite!=='yes')return {kind:'unanswered'};
    const normalized=claimWebsite(url);
    if(normalized===undefined)return null;
    return normalized?{kind:'yes',url:normalized}:{kind:'unanswered'};
  }
  function go(next:number){moved.current=true;setInvalid(undefined);setError('');setStep(next);}
  function next(){
    if(current==='website'&&!website()){fieldError('website','Check your web address, for example yourguideservice.com.');return;}
    go(step+1);
  }
  async function submit(event:React.FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!last){next();return;}
    if(submitting.current)return;
    const answer=website();
    if(!answer){go(0);fieldError('website','Check your web address, for example yourguideservice.com.');return;}
    const draft:ClaimFormDraft={claimantName:claimantName.trim(),businessName:(intake?businessName:ownBusiness).trim().slice(0,160),
      evidence:composeClaimEvidence(answer,note),website:answer};
    const problem=validateClaimDraft(draft);
    if(problem){
      fieldError(Array.from(draft.claimantName).length<2||draft.claimantName.length>120?'claimant':'claim',problem);
      return;
    }
    submitting.current=true;setBusy(true);setInvalid(undefined);setError('');
    try{const result=await onSubmit(draft);if(!isSubmissionReceipt(result,'claim'))throw new Error('Invalid receipt');setReceipt(result);}
    catch{setError('We could not confirm your submission. Check your claim status before trying again.');}
    finally{submitting.current=false;setBusy(false);}
  }
  if(receipt)return <SubmissionStatus kind="claim" receipt={receipt}/>;
  const titles:Record<Step,string>={website:'Do you have a website?',intake:'Help anglers find you',you:'Show it’s you'};
  const answer=website();
  const room=noteRoom(answer??{kind:'unanswered'});
  return <form onSubmit={submit} className="card launch-form claim-flow" noValidate>
    <h3>Request this listing</h3>
    {intake&&<p className="claim-flow-intro">{INTAKE_INTRO}</p>}
    <p className="claim-flow-progress" aria-live="polite">Step {step+1} of {steps.length} · about 2 minutes</p>
    <h4 ref={heading} tabIndex={-1} className="claim-flow-step">{titles[current]}
      {current==='intake'&&<> <span className="optional-tag">Optional</span></>}</h4>

    {current==='website'&&<>
      <fieldset className="claim-website-choice">
        <legend className="sr-only">Do you have a website?</legend>
        <label><input type="radio" name={`${prefix}-has-website`} checked={hasWebsite==='yes'} disabled={busy}
          onChange={()=>setHasWebsite('yes')}/> Yes</label>
        <label><input type="radio" name={`${prefix}-has-website`} checked={hasWebsite==='no'} disabled={busy}
          onChange={()=>{clearFieldError();setHasWebsite('no')}}/> Not yet</label>
      </fieldset>
      {hasWebsite==='yes'&&<>
        <label htmlFor={`${prefix}-website`}>Your website</label>
        <input id={`${prefix}-website`} type="text" inputMode="url" autoCapitalize="none" {...validation('website')} autoComplete="url" placeholder="yourguideservice.com"
          maxLength={200} value={url} disabled={busy} onChange={event=>{clearFieldError();setUrl(event.target.value)}}/>
      </>}
      {hasWebsite==='no'&&<div className="claim-website-offer">
        <p>{websiteOfferText(foundingSpots)}</p>
        {previewHref&&<p><a href={previewHref} target="_blank" rel="noopener">{PREVIEW_LINK_LABEL}<span className="sr-only"> (opens in a new tab)</span></a></p>}
        <label><input type="checkbox" checked={wantsWebsite} disabled={busy} onChange={event=>setWantsWebsite(event.target.checked)}/>
          {' '}{WEBSITE_INTEREST_LABEL}</label>
      </div>}
    </>}

    {current==='intake'&&intake}

    {current==='you'&&<>
      <label htmlFor={`${prefix}-claimant`}>Your name</label>
      <input id={`${prefix}-claimant`} autoComplete="name" {...validation('claimant')} value={claimantName} disabled={busy}
        onChange={event=>{if(invalid==='claimant')clearFieldError();setClaimantName(event.target.value)}} minLength={2} maxLength={120} required/>
      {!intake&&<>
        <label htmlFor={`${prefix}-business`}>Business name, if applicable</label>
        <input id={`${prefix}-business`} value={ownBusiness} disabled={busy} onChange={event=>setOwnBusiness(event.target.value)} maxLength={160}/>
      </>}
      <label htmlFor={`${prefix}-claim`}>Anything else that shows it’s you <span className="optional-tag">Optional</span></label>
      <p id={`${prefix}-claim-help`} className="muted">A Facebook or Instagram page, the phone number on your boat, or anything
        else we can check. Do not include passwords, identity documents, or payment details.</p>
      <textarea id={`${prefix}-claim`} {...validation('claim',`${prefix}-claim-help`)} value={note} disabled={busy}
        onChange={event=>{if(invalid==='claim')clearFieldError();setNote(event.target.value)}} maxLength={room}/>
      <p className="muted">A claim does not give control over angler reviews.</p>
    </>}

    {error&&<p id={`${prefix}-error`} role="alert">{error}</p>}
    <p className="claim-flow-nav">
      {step>0&&<button type="button" className="claim-flow-back" disabled={busy} onClick={()=>go(step-1)}>Back</button>}
      {/* Separate keys: without them React turns Next into Submit during the click, and the browser submits the form. */}
      {last
        ?<button key="submit" type="submit" disabled={busy}>{busy?'Submitting…':'Submit claim request'}</button>
        :<button key="next" type="button" disabled={busy} onClick={next}>Next</button>}
    </p>
  </form>;
}
