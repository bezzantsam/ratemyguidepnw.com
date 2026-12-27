'use client';

import {useEffect,useId,useRef,useState,type FormEvent} from 'react';
import AuthPanel from './AuthPanel';
import {countOffer} from './offerCount';
import {useAccountScope,type AccountScope} from './useAccountScope';
import {AD_RETURN,WEBSITE_RETURN,adRequest} from '@/lib/website-plans/ad.mjs';
import {FOUNDING_OFFER,GUIDE_SITE_EXAMPLE_URL,OPEN_WEBSITE_PLANS,US_STATES,isOpenPlan,isStateCode} from '@/lib/website-plans/plans.mjs';

type Fields={plan:string;billing:string;businessName:string;state:string;currentWebsite:string;phone:string;notes:string};
type Draft=Fields&{requestId:string;savedAt:number};
const legacyKey='ryg:website-request:v1';
const lifetime=7*24*60*60*1000;
const empty:Fields={plan:'starter',billing:'monthly',businessName:'',state:'',currentWebsite:'',phone:'',notes:''};

function load(draftKey:string|null):Draft{
  if(draftKey)try{
    const item=JSON.parse(window.localStorage.getItem(draftKey)??'null');
    if(item&&typeof item.requestId==='string'&&typeof item.savedAt==='number'&&item.savedAt>Date.now()-lifetime&&
      Object.keys(empty).every(key=>typeof item[key]==='string'))return isOpenPlan(item.plan)?item:{...item,plan:empty.plan,requestId:crypto.randomUUID()};
  }catch{/* Storage is optional. */}
  return {...empty,...previewPrefill(window.location.search),requestId:crypto.randomUUID(),savedAt:Date.now()};
}
/** Patch 43: "Get this website" on a website preview opens this form as /guide-websites?business=…&state=…#website-request. */
export function previewPrefill(search:string):Partial<Fields>{
  const params=new URLSearchParams(search);
  const business=(params.get('business')??'').replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/gu,' ').trim().slice(0,120);
  const state=params.get('state')??'';
  if(Array.from(business).length<2)return {};
  return {businessName:business,...(isStateCode(state)?{state}:{}),notes:'I saw my website preview.'};
}
function restoreWebsiteReturn(){
  if(window.location.pathname!=='/guide-websites'||![WEBSITE_RETURN,AD_RETURN].includes(window.location.search)||window.location.hash)return;
  window.history.replaceState(window.history.state,'','/guide-websites#website-request');
  document.getElementById('website-request')?.scrollIntoView();
}
function save(draftKey:string|null,draft:Draft){if(draftKey)try{window.localStorage.setItem(draftKey,JSON.stringify(draft))}catch{/* Fields stay in this tab. */}}
function clear(draftKey:string|null){if(draftKey)try{window.localStorage.removeItem(draftKey)}catch{/* Storage is optional. */}}

function normalized(d:Fields){
  let site=d.currentWebsite.trim();
  if(site&&!/^https?:\/\//i.test(site))site='https://'+site;
  return {plan:d.plan,billing:d.billing,businessName:d.businessName.trim(),state:d.state,
    currentWebsite:site||null,phone:d.phone.trim()||null,notes:d.notes.trim()||null};
}

function issue(d:Fields):{field:keyof Fields;message:string}|null{
  const v=normalized(d);
  const n=Array.from(v.businessName).length;
  if(n<2||n>120)return {field:'businessName',message:'Enter your business name (2 to 120 characters).'};
  if(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(v.businessName))return {field:'businessName',message:'Use a single line of plain text for the business name.'};
  if(!v.state)return {field:'state',message:'Choose your state.'};
  if(v.currentWebsite){
    try{const url=new URL(v.currentWebsite);if(url.username||url.password||/[\s<>"\\]/.test(v.currentWebsite)||v.currentWebsite.length>500)throw new Error()}
    catch{return {field:'currentWebsite',message:'Enter your current website like example.com, or leave it blank.'};}
  }
  if(v.phone&&(!/^[0-9+(). -]{7,30}$/.test(v.phone)||(v.phone.match(/[0-9]/g)??[]).length<7))return {field:'phone',message:'Enter at least 7 digits, or leave the phone number blank. Spaces, +, parentheses, dots and hyphens are allowed.'};
  if(v.notes&&Array.from(v.notes).length>1000)return {field:'notes',message:'Shorten your notes to 1,000 characters.'};
  return null;
}

export function websiteRequestError(d:Fields):string{
  return issue(d)?.message??'';
}

export default function WebsiteRequestForm(){
  const account=useAccountScope({verifyDraftOwner:true});
  useEffect(()=>{clear(legacyKey)},[]);
  if(!account)return <p role="status">Checking sign-in…</p>;
  return <RequestDraft key={account.generation} account={account}/>;
}

function RequestDraft({account}:{account:AccountScope}){
  const draftKey=account.id?'ryg:website-request:v2:'+account.id:null;
  const [draft,setDraft]=useState<Draft|null>(null);
  const session=account.id?'in':'out';
  const [busy,setBusy]=useState(false);
  const [sent,setSent]=useState(false);
  const [error,setError]=useState('');
  const prefix=useId();
  const [invalid,setInvalid]=useState<keyof Fields>();
  function validation(field:keyof Fields){
    return {id:`${prefix}-${field}`,'aria-invalid':invalid===field||undefined,
      'aria-describedby':invalid===field?`${prefix}-error`:undefined};
  }
  const sending=useRef(false);

  useEffect(()=>{
    setDraft(load(draftKey));
    if(!draftKey)return;
    const timer=window.setTimeout(restoreWebsiteReturn,0);
    return ()=>window.clearTimeout(timer);
  },[draftKey]);

  function edit(update:Partial<Fields>){
    if(!account.current()||!draft||sending.current)return;
    const next={...draft,...update,savedAt:Date.now(),requestId:crypto.randomUUID()};
    setDraft(next);
    if(!invalid||Object.hasOwn(update,invalid)){setInvalid(undefined);setError('');}
    save(draftKey,next);
  }

  async function submit(event:FormEvent){
    event.preventDefault();
    if(!account.id||!account.current()||!draft||sending.current)return;
    const problem=issue(draft);
    if(problem){
      setInvalid(problem.field);setError(problem.message);
      document.getElementById(`${prefix}-${problem.field}`)?.focus();
      return;
    }
    setInvalid(undefined);
    sending.current=true;setBusy(true);setError('');
    try{
      const token=await account.token();
      if(!account.current())return;
      if(!token){account.expire();setError('Sign in to send your request.');return}
      const response=await fetch('/api/website-requests',{method:'POST',cache:'no-store',
        headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
        body:JSON.stringify({operation:'submit',requestId:draft.requestId,...normalized(draft)})});
      if(!account.current())return;
      if(response.status===401){account.expire();setError('Sign in again to send your request.');return}
      if(response.status===400){setError('Check your details and try again.');return}
      if(response.status===429){setError('You’ve sent several requests today. We’ll be in touch about the ones we have.');return}
      if(response.status===409){const next={...draft,requestId:crypto.randomUUID()};setDraft(next);save(draftKey,next);setError('Your details changed. Send again to confirm.');return}
      if(response.status===503&&(await response.clone().json().catch(()=>null))?.error==='paused'){setError('Website requests are paused right now. Your details are still in this tab.');return}
      if(!response.ok)throw new Error();
      const result=await response.json();
      if(!account.current())return;
      if(typeof result?.id!=='string'||result.status!=='new')throw new Error();
      clear(draftKey);setSent(true);
      try{if(adRequest(window.sessionStorage))countOffer('ad-request')}catch{/* Not counted. */}
    }catch{setError('We couldn’t confirm your request. Your details are still in this tab, so try again.')}
    finally{sending.current=false;setBusy(false)}
  }

  if(sent)return <div className="website-request-done" role="status">
    <h4>Request received</h4>
    <p>Thanks. We’ll personally review your request and email you a checkout link. Nothing is charged until you approve it.</p>
    <p>If a founding spot is still open when you check out, your card is saved but not charged for {FOUNDING_OFFER.trialDays} days.
      Cancel before then and you pay nothing.</p>
    <p><a className="website-example-link" href={GUIDE_SITE_EXAMPLE_URL} target="_blank" rel="noopener noreferrer">See an example site<span className="sr-only"> (opens in a new tab)</span></a></p>
  </div>;
  if(!draft)return <p role="status">Loading…</p>;
  return <>
    {session==='out'&&<p>Sign in before entering details. Signing in clears unsigned edits on this device.</p>}
    <form className="launch-form website-request-form" onSubmit={submit}>
      <fieldset><legend>Plan</legend>
        {OPEN_WEBSITE_PLANS.map(plan=><label key={plan.id} className="website-choice"><input type="radio" name="plan" value={plan.id}
          checked={draft.plan===plan.id} disabled={busy} onChange={()=>edit({plan:plan.id})}/> {plan.name} (${plan.monthly}/month)</label>)}
      </fieldset>
      <fieldset><legend>Billing</legend>
        <label className="website-choice"><input type="radio" name="billing" value="monthly" checked={draft.billing==='monthly'} disabled={busy} onChange={()=>edit({billing:'monthly'})}/> Monthly</label>
        <label className="website-choice"><input type="radio" name="billing" value="annual" checked={draft.billing==='annual'} disabled={busy} onChange={()=>edit({billing:'annual'})}/> Yearly (two months free)</label>
      </fieldset>
      <label>Business name<input required type="text" maxLength={120} {...validation('businessName')} value={draft.businessName} disabled={busy} onChange={e=>edit({businessName:e.target.value})}/></label>
      <label>State<select required {...validation('state')} value={draft.state} disabled={busy} onChange={e=>edit({state:e.target.value})}>
        <option value="">Choose a state</option>{US_STATES.map(([code,name])=><option key={code} value={code}>{name}</option>)}
      </select></label>
      <label>Current website (optional)<input type="text" inputMode="url" placeholder="example.com" autoCapitalize="none" spellCheck={false}
        maxLength={500} {...validation('currentWebsite')} value={draft.currentWebsite} disabled={busy} onChange={e=>edit({currentWebsite:e.target.value})}/></label>
      <label>Phone (optional)<input type="tel" maxLength={30} {...validation('phone')} value={draft.phone} disabled={busy} onChange={e=>edit({phone:e.target.value})}/></label>
      <label>Anything we should know? (optional)<textarea rows={4} maxLength={1000} {...validation('notes')} value={draft.notes} disabled={busy}
        placeholder="Trips you run, the look you like, a site you admire…" onChange={e=>edit({notes:e.target.value})}/></label>
      {error&&<p id={`${prefix}-error`} role="alert">{error}</p>}
      {session==='in'&&<button type="submit" disabled={busy}>{busy?'Sending…':'Send my request'}</button>}
    </form>
    {session==='out'&&<section>
      <h4>Sign in to send your request</h4>
      <p>We use your sign-in email to reply.</p>
      <AuthPanel emailOnly authCheck returnPath="/guide-websites"/>
    </section>}
  </>;
}
