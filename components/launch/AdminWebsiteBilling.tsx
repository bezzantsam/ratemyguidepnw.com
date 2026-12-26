'use client';

import {useEffect,useState} from 'react';
import {parseBilling,splitSubscriptions} from '@/lib/admin-website-billing.mjs';

type Plan='starter'|'booked';
type Billing='monthly'|'annual';
type RequestStatus='new'|'contacted'|'building'|'live'|'closed';
type SubStatus='incomplete'|'incomplete_expired'|'trialing'|'active'|'past_due'|'canceled'|'unpaid'|'paused';
type Subscription={id:string;businessName:string;state:string|null;requestStatus:RequestStatus;plan:Plan;billing:Billing;
  status:SubStatus;active:boolean;terminal:boolean;currentPeriodEnd:string|null;paidAt:string|null;foundingGuide:boolean;email:string|null};
type Snapshot={liveMode:boolean;founding:{cap:number;used:number;left:number};subscriptions:Subscription[]};
type Phase={status:'loading'}|{status:'ready';billing:Snapshot}|{status:'unavailable';reason:'not_installed'|'error'};

const when=new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'America/Los_Angeles'});
const date=(value:string|null)=>{const time=value?new Date(value):null;return time&&!Number.isNaN(time.getTime())?when.format(time):''};
const planName=(plan:Plan)=>plan==='booked'?'Booked':'Starter';
const cadence=(billing:Billing)=>billing==='annual'?'yearly':'monthly';
const requestLabel:Record<RequestStatus,string>={new:'New request',contacted:'Contacted',building:'Building',live:'Site live',closed:'Closed'};
const statusLabel:Record<SubStatus,string>={incomplete:'Incomplete',incomplete_expired:'Incomplete expired',trialing:'Trialing',
  active:'Active',past_due:'Past due',canceled:'Canceled',unpaid:'Unpaid',paused:'Paused'};

function followUp(row:Subscription){
  if(row.status==='canceled'||row.status==='incomplete_expired')
    return row.requestStatus==='live'?'Canceled while the site is still marked live — unpublish or follow up.':'Canceled — confirm the site is unpublished.';
  if(row.status==='past_due'||row.status==='unpaid')return 'Payment failed — follow up before the site stays unpaid.';
  if(row.status==='paused')return 'Paused — confirm whether the site should stay published.';
  if(row.status==='incomplete')return 'Checkout never finished — follow up or wait for it to expire.';
  if(!row.active)return 'Access is not confirmed for the current period — check billing before leaving the site live.';
  return '';
}

function periodText(row:Subscription){
  if(!row.currentPeriodEnd)return '';
  if(row.status==='trialing')return `Trial ends ${date(row.currentPeriodEnd)}`;
  if(row.status==='canceled'||row.status==='incomplete_expired')return `Ended ${date(row.currentPeriodEnd)}`;
  return `Renews ${date(row.currentPeriodEnd)}`;
}

function subscriptionCards(rows:Subscription[],attention:boolean){
  if(!rows.length)return <p className="admin-pulse-sub">{attention?'No past-due, canceled, or incomplete subscriptions.':'No active website subscriptions.'}</p>;
  return <ul className="admin-billing-list" aria-label={attention?'Subscriptions that need follow-up':'Active website subscriptions'}>
    {rows.map(row=><li key={row.id} className={'admin-billing-card'+(attention?' needs-attention':'')}>
      <p className="admin-billing-name"><strong>{row.businessName}</strong>{row.state?` · ${row.state}`:''}{row.foundingGuide?' · founding guide':''}</p>
      <p className="admin-billing-meta">{planName(row.plan)} · {cadence(row.billing)} · {statusLabel[row.status]} · {requestLabel[row.requestStatus]}</p>
      <p className="admin-billing-meta">{[periodText(row),row.paidAt?`Paid ${date(row.paidAt)}`:null,row.email].filter(Boolean).join(' · ')}</p>
      {attention&&<p className="admin-billing-follow">{followUp(row)}</p>}
    </li>)}
  </ul>;
}

/** Read-only website subscription health for the site owner. Nothing here charges, cancels, or unpublishes. */
export default function AdminWebsiteBilling({epoch,getAccessToken,refresh=0}:{
  epoch:number;getAccessToken:(epoch:number)=>Promise<string|null>;refresh?:number;
}){
  const [phase,setPhase]=useState<Phase>({status:'loading'});
  useEffect(()=>{
    let live=true;
    void (async()=>{
      try{
        const token=await getAccessToken(epoch);
        if(!token){if(live)setPhase({status:'unavailable',reason:'error'});return}
        const response=await fetch('/api/admin-website-billing',{method:'POST',cache:'no-store',credentials:'same-origin',redirect:'error',
          headers:{authorization:'Bearer '+token}});
        const body=await response.json().catch(()=>null) as {billing?:unknown;error?:unknown}|null;
        const billing=response.ok?parseBilling(body?.billing) as Snapshot|null:null;
        if(live)setPhase(billing?{status:'ready',billing}:{status:'unavailable',reason:body?.error==='not_installed'?'not_installed':'error'});
      }catch{if(live)setPhase({status:'unavailable',reason:'error'})}
    })();
    return()=>{live=false};
  },[epoch,getAccessToken,refresh]);
  const billing=phase.status==='ready'?phase.billing:null;
  const split=billing?splitSubscriptions(billing.subscriptions):null;
  return <section className="admin-billing" aria-labelledby="admin-billing-heading">
    <h2 id="admin-billing-heading">Website billing <span className="admin-dock-talk-private">admin only</span></h2>
    <p className="admin-pulse-sub" role="status">{phase.status==='loading'?'Loading website billing…':
      phase.status==='unavailable'?(phase.reason==='not_installed'?'Turns on once migration 71 is applied.':'Website billing is unavailable right now.'):
      `${billing!.founding.used} of ${billing!.founding.cap} founding spots used · ${billing!.founding.left} remaining · ${split!.active.length} active · ${split!.attention.length} need follow-up.`}</p>
    {billing&&<>
      <div className="admin-billing-stats">
        <div className="admin-pulse-stat">
          <h3 className="admin-pulse-label">Founding spots</h3>
          <p className="admin-pulse-big">{billing.founding.used} / {billing.founding.cap}</p>
          <p className="admin-pulse-sub">{billing.founding.left} remaining</p>
        </div>
        <div className="admin-pulse-stat">
          <h3 className="admin-pulse-label">Active subscriptions</h3>
          <p className="admin-pulse-big">{split!.active.length}</p>
          <p className="admin-pulse-sub">{billing.liveMode?'Live Stripe mode':'Test Stripe mode'}</p>
        </div>
        <div className={'admin-pulse-stat'+(split!.attention.length?' admin-billing-alert':'')}>
          <h3 className="admin-pulse-label">Needs follow-up</h3>
          <p className="admin-pulse-big">{split!.attention.length}</p>
          <p className="admin-pulse-sub">Past due, canceled, or incomplete</p>
        </div>
      </div>
      <h3 className="admin-pulse-label">Needs follow-up</h3>
      {subscriptionCards(split!.attention,true)}
      <h3 className="admin-pulse-label">Active subscriptions</h3>
      {subscriptionCards(split!.active,false)}
    </>}
  </section>;
}
