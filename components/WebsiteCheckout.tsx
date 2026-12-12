'use client';

import {useCallback,useEffect,useState} from 'react';
import AuthPanel,{client} from './AuthPanel';
import {WEBSITE_PLANS} from '@/lib/website-plans/plans.mjs';

type Amounts={recurring:number;currency:string};
type Founding={reserved:boolean;spotsLeft:number;cap:number;months:number};
type View={requestId:string;businessName:string;
  offer:{plan:string;billing:'monthly'|'annual';expiresAt:string;amounts:Amounts}|null;founding:Founding;
  subscription:{plan:string;billing:'monthly'|'annual';status:string;active:boolean;currentPeriodEnd:string|null}|null;
  canPay:boolean;canManage:boolean};

const dollars=(cents:number)=>'$'+(cents/100).toLocaleString('en-US',{minimumFractionDigits:cents%100?2:0});
const planName=(id:string)=>WEBSITE_PLANS.find(plan=>plan.id===id)?.name??'Website';
const statusText:Record<string,string>={active:'Active',past_due:'Payment due',unpaid:'Unpaid',canceled:'Cancelled',
  incomplete:'Waiting for payment',incomplete_expired:'Payment not completed',trialing:'Free trial',paused:'Paused'};

export default function WebsiteCheckout({requestId,result}:{requestId:string;result:'return'|'cancelled'|null}){
  const [session,setSession]=useState<'checking'|'in'|'out'>('checking');
  const [view,setView]=useState<View|null>(null);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);

  useEffect(()=>{
    if(!client){setSession('out');return}
    let active=true;
    const {data:{subscription}}=client.auth.onAuthStateChange((_e,value)=>{if(active)setSession(value?'in':'out')});
    void client.auth.getSession().then(({data})=>{if(active)setSession(data.session?'in':'out')}).catch(()=>{if(active)setSession('out')});
    return()=>{active=false;subscription.unsubscribe()};
  },[]);

  const call=useCallback(async(operation:'view'|'checkout'|'portal')=>{
    const token=(await client?.auth.getSession())?.data.session?.access_token;
    if(!token){setSession('out');throw new Error('Sign in again.')}
    const response=await fetch('/api/website-checkout',{method:'POST',cache:'no-store',
      headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({operation,requestId})});
    if(response.status===401){setSession('out');throw new Error('Sign in again to continue.')}
    if(response.status===403)throw new Error('This link belongs to a different account. Sign in with the email you used to request your website.');
    if(response.status===404)throw new Error('There is no plan ready to approve yet. We’ll email you when it is.');
    if(response.status===409)throw new Error(operation==='checkout'?'A payment for this plan is already in progress or complete. Refresh in a minute.':'Please refresh and try again.');
    if(!response.ok)throw new Error('Payments are unavailable right now. Nothing has been charged. Please try again later.');
    return response.json();
  },[requestId]);

  const load=useCallback(async()=>{
    setError('');
    try{setView(await call('view'))}catch(e){setError(e instanceof Error?e.message:'Unavailable.')}
  },[call]);

  useEffect(()=>{if(session==='in')void load()},[session,load]);

  async function go(operation:'checkout'|'portal'){
    setBusy(true);setError('');
    try{
      const data=await call(operation);
      const url=new URL(String(data?.url));
      const host=operation==='checkout'?'checkout.stripe.com':'billing.stripe.com';
      if(url.protocol!=='https:'||url.host!==host)throw new Error('Payments are unavailable right now.');
      window.location.assign(url.href);
    }catch(e){setError(e instanceof Error?e.message:'Unavailable.');setBusy(false)}
  }

  if(session==='checking')return <p role="status">Checking sign-in…</p>;
  if(session==='out')return <section>
    <p>Sign in with the email you used to request your website to review your plan.</p>
    <AuthPanel emailOnly authCheck returnPath={`/website-checkout/${requestId}`}/>
  </section>;
  return <section className="website-checkout">
    {result==='return'&&<p role="status">Thanks. Your payment is being confirmed; this page updates once Stripe tells us it went through.</p>}
    {result==='cancelled'&&<p role="status">Checkout was cancelled. Nothing was charged.</p>}
    {error&&<p role="alert">{error}</p>}
    {!view&&!error&&<p role="status">Loading your plan…</p>}
    {view&&<>
      {view.businessName&&<h2>{view.businessName}</h2>}
      {view.subscription&&<div>
        <p><strong>{planName(view.subscription.plan)}</strong>, billed {view.subscription.billing==='annual'?'yearly':'monthly'} · {statusText[view.subscription.status]??view.subscription.status}</p>
        {view.subscription.currentPeriodEnd&&view.subscription.status==='trialing'&&
          <p>Your free months end {new Date(view.subscription.currentPeriodEnd).toLocaleDateString()}. Billing then starts
            on the card you saved. Cancel from Manage billing before then and you pay nothing.</p>}
        {view.subscription.currentPeriodEnd&&!['canceled','trialing'].includes(view.subscription.status)&&
          <p>Current period ends {new Date(view.subscription.currentPeriodEnd).toLocaleDateString()}.</p>}
      </div>}
      {view.offer&&<div>
        <p>Your plan: <strong>{planName(view.offer.plan)}</strong>, billed {view.offer.billing==='annual'?'yearly':'monthly'}.</p>
        <ul>
          <li>{dollars(view.offer.amounts.recurring)} per {view.offer.billing==='annual'?'year':'month'}</li>
          <li>No setup fee</li>
        </ul>
        {view.founding.reserved?<p className="website-founding"><strong>Founding guide offer reserved: first {view.founding.months} months
          free.</strong> Your card is saved at checkout but not charged today. Then {dollars(view.offer.amounts.recurring)}/{view.offer.billing==='annual'?'year':'month'}.
          Cancel any time before then and you pay nothing.</p>:
          view.founding.spotsLeft>0&&<p className="website-founding"><strong>Founding guide offer: first {view.founding.months} months
          free — {view.founding.spotsLeft} of {view.founding.cap} spots left.</strong> If a spot is still open when you continue to
          checkout, it’s yours: your card is saved but not charged for {view.founding.months} months, then {dollars(view.offer.amounts.recurring)}/{view.offer.billing==='annual'?'year':'month'}.
          Cancel any time before then and you pay nothing. Stripe checkout shows exactly what is due today.</p>}
        <p>You’re only charged when you approve and pay below. Cancel any time from Manage billing.</p>
        <p>This offer is open until {new Date(view.offer.expiresAt).toLocaleDateString()}.</p>
        {view.canPay?<button type="button" disabled={busy} onClick={()=>void go('checkout')}>{busy?'Opening secure checkout…':'Approve and pay'}</button>:
          <p>Online payment isn’t open right now. We’ll be in touch.</p>}
      </div>}
      {!view.offer&&!view.subscription&&<p>Your plan isn’t ready to approve yet. We’ll email you when it is.</p>}
      {view.canManage&&<p><button type="button" disabled={busy} onClick={()=>void go('portal')}>Manage billing</button></p>}
    </>}
  </section>;
}
