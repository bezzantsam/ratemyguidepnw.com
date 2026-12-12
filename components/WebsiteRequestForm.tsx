'use client';

import {useEffect,useRef,useState,type FormEvent} from 'react';
import AuthPanel,{client} from './AuthPanel';
import {US_STATES,WEBSITE_PLANS,isStateCode} from '@/lib/website-plans/plans.mjs';

type Fields={plan:string;billing:string;businessName:string;state:string;currentWebsite:string;phone:string;notes:string};
type Draft=Fields&{requestId:string;savedAt:number};
const draftKey='ryg:website-request:v1';
const lifetime=7*24*60*60*1000;
const empty:Fields={plan:'starter',billing:'monthly',businessName:'',state:'',currentWebsite:'',phone:'',notes:''};

function load():Draft{
  try{
    const item=JSON.parse(window.localStorage.getItem(draftKey)??'null');
    if(item&&typeof item.requestId==='string'&&typeof item.savedAt==='number'&&item.savedAt>Date.now()-lifetime&&
      Object.keys(empty).every(key=>typeof item[key]==='string'))return item;
  }catch{/* Storage is optional. */}
  return {...empty,...previewPrefill(window.location.search),requestId:crypto.randomUUID(),savedAt:Date.now()};
}
/** Patch 43: "Get this website" on a website preview opens this form as /for-guides?business=…&state=…#website-request. */
export function previewPrefill(search:string):Partial<Fields>{
  const params=new URLSearchParams(search);
  const business=(params.get('business')??'').replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/gu,' ').trim().slice(0,120);
  const state=params.get('state')??'';
  if(Array.from(business).length<2)return {};
  return {businessName:business,...(isStateCode(state)?{state}:{}),notes:'I saw my website preview.'};
}
function restoreWebsiteReturn(){
  if(window.location.pathname!=='/for-guides'||window.location.search!=='?intent=website'||window.location.hash)return;
  window.history.replaceState(window.history.state,'','/for-guides#websites');
  document.getElementById('websites')?.scrollIntoView();
}
function save(draft:Draft){try{window.localStorage.setItem(draftKey,JSON.stringify(draft))}catch{/* Fields stay in this tab. */}}
function clear(){try{window.localStorage.removeItem(draftKey)}catch{/* Storage is optional. */}}

function normalized(d:Fields){
  let site=d.currentWebsite.trim();
  if(site&&!/^https?:\/\//i.test(site))site='https://'+site;
  return {plan:d.plan,billing:d.billing,businessName:d.businessName.trim(),state:d.state,
    currentWebsite:site||null,phone:d.phone.trim()||null,notes:d.notes.trim()||null};
}

export function websiteRequestError(d:Fields):string{
  const v=normalized(d);
  const n=Array.from(v.businessName).length;
  if(n<2||n>120)return 'Enter your business name (2 to 120 characters).';
  if(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(v.businessName))return 'Use a single line of plain text for the business name.';
  if(!v.state)return 'Choose your state.';
  if(v.currentWebsite){
    try{const url=new URL(v.currentWebsite);if(url.username||url.password||/[\s<>"\\]/.test(v.currentWebsite)||v.currentWebsite.length>500)throw new Error()}
    catch{return 'Enter your current website like example.com, or leave it blank.'}
  }
  if(v.phone&&(!/^[0-9+(). -]{7,30}$/.test(v.phone)||(v.phone.match(/[0-9]/g)??[]).length<7))return 'Enter a phone number with digits only, or leave it blank.';
  if(v.notes&&Array.from(v.notes).length>1000)return 'Shorten your notes to 1,000 characters.';
  return '';
}

export default function WebsiteRequestForm(){
  const [draft,setDraft]=useState<Draft|null>(null);
  const [session,setSession]=useState<'checking'|'in'|'out'>('checking');
  const [busy,setBusy]=useState(false);
  const [sent,setSent]=useState(false);
  const [error,setError]=useState('');
  const sending=useRef(false);

  useEffect(()=>{setDraft(load())},[]);
  useEffect(()=>{
    if(!client){setSession('out');return}
    let active=true;
    const {data:{subscription}}=client.auth.onAuthStateChange((_e,value)=>{
      if(!active)return;
      setSession(value?'in':'out');
      // Runs after auth-js has read the token fragment.
      if(value)window.setTimeout(()=>{if(active)restoreWebsiteReturn()},0);
    });
    void client.auth.getSession().then(({data})=>{if(active)setSession(data.session?'in':'out')}).catch(()=>{if(active)setSession('out')});
    return()=>{active=false;subscription.unsubscribe()};
  },[]);

  function edit(update:Partial<Fields>){
    if(!draft||sending.current)return;
    const next={...draft,...update,savedAt:Date.now(),requestId:crypto.randomUUID()};
    setDraft(next);setError('');save(next);
  }

  async function submit(event:FormEvent){
    event.preventDefault();
    if(!draft||sending.current)return;
    const invalid=websiteRequestError(draft);
    if(invalid){setError(invalid);return}
    sending.current=true;setBusy(true);setError('');
    try{
      const token=(await client?.auth.getSession())?.data.session?.access_token;
      if(!token){setSession('out');setError('Sign in to send your request.');return}
      const response=await fetch('/api/website-requests',{method:'POST',cache:'no-store',
        headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
        body:JSON.stringify({operation:'submit',requestId:draft.requestId,...normalized(draft)})});
      if(response.status===401){setSession('out');setError('Sign in again to send your request.');return}
      if(response.status===400){setError('Check your details and try again.');return}
      if(response.status===429){setError('You’ve sent several requests today. We’ll be in touch about the ones we have.');return}
      if(response.status===409){const next={...draft,requestId:crypto.randomUUID()};setDraft(next);save(next);setError('Your details changed. Send again to confirm.');return}
      if(response.status===503&&(await response.clone().json().catch(()=>null))?.error==='paused'){setError('Website requests are paused right now. Your details are saved here.');return}
      if(!response.ok)throw new Error();
      const result=await response.json();
      if(typeof result?.id!=='string'||result.status!=='new')throw new Error();
      clear();setSent(true);
    }catch{setError('We couldn’t confirm your request. Your details are saved here, so try again.')}
    finally{sending.current=false;setBusy(false)}
  }

  if(sent)return <div className="website-request-done" role="status">
    <h4>Request received</h4>
    <p>Thanks. We’ll email you with a plan and a quote. Nothing is charged until you approve it.</p>
  </div>;
  if(!draft)return <p role="status">Loading…</p>;
  return <>
    <form className="launch-form website-request-form" onSubmit={submit}>
      <fieldset><legend>Plan</legend>
        {WEBSITE_PLANS.map(plan=><label key={plan.id} className="website-choice"><input type="radio" name="plan" value={plan.id}
          checked={draft.plan===plan.id} disabled={busy} onChange={()=>edit({plan:plan.id})}/> {plan.name} (${plan.monthly}/month)</label>)}
      </fieldset>
      <fieldset><legend>Billing</legend>
        <label className="website-choice"><input type="radio" name="billing" value="monthly" checked={draft.billing==='monthly'} disabled={busy} onChange={()=>edit({billing:'monthly'})}/> Monthly</label>
        <label className="website-choice"><input type="radio" name="billing" value="annual" checked={draft.billing==='annual'} disabled={busy} onChange={()=>edit({billing:'annual'})}/> Yearly (two months free)</label>
      </fieldset>
      <label>Business name<input required type="text" maxLength={120} value={draft.businessName} disabled={busy} onChange={e=>edit({businessName:e.target.value})}/></label>
      <label>State<select required value={draft.state} disabled={busy} onChange={e=>edit({state:e.target.value})}>
        <option value="">Choose a state</option>{US_STATES.map(([code,name])=><option key={code} value={code}>{name}</option>)}
      </select></label>
      <label>Current website (optional)<input type="text" inputMode="url" placeholder="example.com" autoCapitalize="none" spellCheck={false}
        maxLength={500} value={draft.currentWebsite} disabled={busy} onChange={e=>edit({currentWebsite:e.target.value})}/></label>
      <label>Phone (optional)<input type="tel" maxLength={30} value={draft.phone} disabled={busy} onChange={e=>edit({phone:e.target.value})}/></label>
      <label>Anything we should know? (optional)<textarea rows={4} maxLength={1000} value={draft.notes} disabled={busy}
        placeholder="Trips you run, the look you like, a site you admire…" onChange={e=>edit({notes:e.target.value})}/></label>
      {error&&<p role="alert">{error}</p>}
      {session==='in'&&<button type="submit" disabled={busy}>{busy?'Sending…':'Send my request'}</button>}
    </form>
    {session==='checking'&&<p role="status">Checking sign-in…</p>}
    {session==='out'&&<section>
      <h4>Sign in to send your request</h4>
      <p>We use your sign-in email to reply. Your details are saved on this device while you sign in.</p>
      <AuthPanel emailOnly authCheck returnPath="/for-guides"/>
    </section>}
  </>;
}
