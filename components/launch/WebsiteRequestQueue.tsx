'use client';

import {useCallback,useEffect,useState} from 'react';
import {sitePreviewPathForRequestNotes} from '@/lib/site-preview/paths.mjs';
import PreviewSiteLink from './PreviewSiteLink';

type Plan='starter'|'booked';type Billing='monthly'|'annual';
type Item={id:string;plan:Plan;billing:Billing;businessName:string;state:string;
  currentWebsite:string|null;phone:string|null;notes:string|null;email:string|null;status:Status;createdAt:string;
  offer?:{plan:Plan;billing:Billing;expiresAt:string}|null;subscriptionStatus?:string|null;subscriptionActive?:boolean;foundingGuide?:boolean};
type Sent={link:string;plan:Plan;billing:Billing;expiresAt:string};
const checkoutErrors:Record<number,string>={403:'Only site admins can send checkout links.',
  409:'This request is closed, already subscribed, or has a checkout open right now. Try again later.',
  503:'Checkout is unavailable. Refresh to check whether the offer was saved.'};
type Status='new'|'contacted'|'building'|'live'|'closed';
const statuses:Status[]=['new','contacted','building','live','closed'];
const labels:Record<Status,string>={new:'New',contacted:'Contacted',building:'Building',live:'Live',closed:'Closed'};

export default function WebsiteRequestQueue({epoch,getAccessToken}:{epoch:number;getAccessToken:(epoch?:number)=>Promise<string|null|undefined>}){
  const [items,setItems]=useState<Item[]|null>(null);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [terms,setTerms]=useState<Record<string,{plan:Plan;billing:Billing}>>({});
  const [sent,setSent]=useState<Record<string,Sent>>({});

  const call=useCallback(async(body:object)=>{
    const token=await getAccessToken(epoch);
    if(!token)throw new Error('Sign in again.');
    const response=await fetch('/api/website-requests',{method:'POST',cache:'no-store',
      headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});
    if(response.status===409)throw new Error('Resolve the existing checkout before closing this request.');
    if(response.status===403)throw new Error('This account cannot see website requests.');
    if(!response.ok)throw new Error('Website requests are unavailable right now.');
    return response.json();
  },[epoch,getAccessToken]);

  const [more,setMore]=useState(false);
  const load=useCallback(async(append=false,offset=0)=>{
    setBusy(true);setError('');
    try{
      const data=await call({operation:'queue',limit:50,offset});
      const page:Item[]=Array.isArray(data?.items)?data.items:[];
      setItems(list=>append&&list?[...list,...page.filter(row=>!list.some(old=>old.id===row.id))]:page);
      setMore(page.length===50);
    }
    catch(e){setError(e instanceof Error?e.message:'Unavailable.')}
    finally{setBusy(false)}
  },[call]);

  useEffect(()=>{void load()},[load]);

  async function setStatus(item:Item,status:Status){
    setBusy(true);setError('');
    try{
      const data=await call({operation:'status',id:item.id,status});
      if(data?.id!==item.id||data.status!==status)throw new Error('The change was not confirmed.');
      setItems(list=>list?.flatMap(row=>row.id!==item.id?[row]:status==='live'||status==='closed'?[]:[{...row,status}])??null);
    }catch(e){setError(e instanceof Error?e.message:'Unavailable.')}
    finally{setBusy(false)}
  }

  async function sendCheckout(item:Item){
    setSent(map=>{const next={...map};delete next[item.id];return next});
    const chosen=terms[item.id]??{plan:item.plan,billing:item.billing};
    setBusy(true);setError('');
    try{
      const token=await getAccessToken(epoch);
      if(!token)throw new Error('Sign in again.');
      const response=await fetch('/api/website-checkout',{method:'POST',cache:'no-store',
        headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
        body:JSON.stringify({operation:'offer',id:item.id,plan:chosen.plan,billing:chosen.billing})});
      if(!response.ok)throw new Error(checkoutErrors[response.status]??'Checkout links are unavailable right now.');
      const data=await response.json();
      if(typeof data?.link!=='string'||data.plan!==chosen.plan||data.billing!==chosen.billing)throw new Error('The checkout link was not confirmed.');
      setSent(map=>({...map,[item.id]:data}));
      setItems(list=>list?.map(row=>row.id===item.id?{...row,offer:{plan:data.plan,billing:data.billing,expiresAt:data.expiresAt}}:row)??null);
    }catch(e){setError(e instanceof Error?e.message:'Unavailable.')}
    finally{setBusy(false)}
  }

  return <section aria-labelledby="website-requests-title">
    <h2 id="website-requests-title">Website requests</h2>
    {error&&<p role="alert">{error}</p>}
    {items===null?<p role="status">Loading website requests…</p>:items.length===0?<p>No open website requests.</p>:
      items.map(item=><article key={item.id}>
        <h3>{item.businessName} · {item.state}</h3>
        <p>{item.plan==='booked'?'Booked':'Starter'}, {item.billing==='annual'?'yearly':'monthly'} · {labels[item.status]} · {new Date(item.createdAt).toLocaleDateString()}</p>
        {item.email&&<p>Email: <a href={'mailto:'+item.email}>{item.email}</a></p>}
        {item.phone&&<p>Phone: {item.phone}</p>}
        {item.currentWebsite&&<p>Current site: <a href={item.currentWebsite} rel="noreferrer nofollow" target="_blank">{item.currentWebsite}</a></p>}
        {item.notes&&<p style={{whiteSpace:'pre-wrap'}}>{item.notes}</p>}
        {!item.currentWebsite&&sitePreviewPathForRequestNotes(item.notes)&&<p><PreviewSiteLink href={sitePreviewPathForRequestNotes(item.notes)!}/></p>}
        <label>Status <select value={item.status} disabled={busy} onChange={e=>void setStatus(item,e.target.value as Status)}>
          {statuses.map(s=><option key={s} value={s}>{labels[s]}</option>)}
        </select></label>
        <p>Billing: {item.subscriptionStatus?`subscription ${item.subscriptionStatus}${item.subscriptionActive?(item.subscriptionStatus==='trialing'?' (free trial, card on file)':' (paid)'):['active','trialing'].includes(item.subscriptionStatus)?' (access not confirmed)':''}${item.foundingGuide?' · founding guide':''}`:
          item.offer?`checkout link ready for ${item.offer.plan==='booked'?'Booked':'Starter'}, ${item.offer.billing==='annual'?'yearly':'monthly'} (open until ${new Date(item.offer.expiresAt).toLocaleDateString()})`:'no current checkout link'}</p>
        {!(item.subscriptionStatus&&!['canceled','incomplete_expired'].includes(item.subscriptionStatus))&&<fieldset disabled={busy}>
          <legend>Send checkout link</legend>
          <label>Plan <select value={(terms[item.id]??item).plan} onChange={e=>{const plan=e.target.value as Plan;setTerms(map=>({...map,[item.id]:{...(map[item.id]??{plan:item.plan,billing:item.billing}),plan}}))}}>
            <option value="starter">Starter</option><option value="booked" disabled>Booked (coming soon)</option>
          </select></label>
          <label>Billing <select value={(terms[item.id]??item).billing} onChange={e=>{const billing=e.target.value as Billing;setTerms(map=>({...map,[item.id]:{...(map[item.id]??{plan:item.plan,billing:item.billing}),billing}}))}}>
            <option value="monthly">Monthly</option><option value="annual">Yearly</option>
          </select></label>
          <button type="button" onClick={()=>void sendCheckout(item)}>Send checkout link</button>
          {sent[item.id]&&<p role="status">Send this link to the guide (only their signed-in account can open it): <a href={sent[item.id].link}>{sent[item.id].link}</a>{' '}
            <button type="button" onClick={()=>void navigator.clipboard?.writeText(sent[item.id].link)}>Copy link</button></p>}
        </fieldset>}
      </article>)}
    {more&&items&&<button type="button" disabled={busy} onClick={()=>void load(true,items.length)}>Load more requests</button>}
    <button type="button" disabled={busy} onClick={()=>void load()}>Refresh website requests</button>
  </section>;
}
