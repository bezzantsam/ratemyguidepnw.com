'use client';

import {useEffect,useState} from 'react';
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

type Action='checkout'|'portal';
type Screen={requestId:string} & (
  | {status:'out'|'loading'}
  | {status:'error';error:string}
  | {status:'ready';view:View;busy:boolean;go:(operation:Action)=>void}
);

export default function WebsiteCheckout({requestId,result}:{requestId:string;result:'return'|'cancelled'|null}){
  const [screen,setScreen]=useState<Screen|null>(null);

  useEffect(()=>{
    if(!client){setScreen({requestId,status:'out'});return}
    const {auth}=client;
    let mounted=true,observed=false,generation=0;
    let owner:string|null|undefined;

    function observe(id:string|null){
      if(!mounted||owner===id)return;
      owner=id;
      // Invalidate pending work synchronously, even across a batched A → out → A.
      const version=++generation;
      const current=()=>mounted&&version===generation;
      setScreen({requestId,status:id?'loading':'out'});
      if(!id)return;

      async function call(operation:'view'|Action){
        const {data:{session}}=await auth.getSession();
        if(!current())return;
        if(!session?.access_token||session.user.id!==id){observe(null);return}
        const token=session.access_token;
        const response=await fetch('/api/website-checkout',{method:'POST',cache:'no-store',
          headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({operation,requestId})});
        if(!current())return;
        if(response.status===401){observe(null);return}
        if(response.status===403)throw new Error('This link belongs to a different account. Sign in with the email you used to request your website.');
        if(response.status===404)throw new Error('There is no plan ready to approve yet. We’ll email you when it is.');
        if(response.status===409)throw new Error(operation==='checkout'?'A payment for this plan is already in progress or complete. Refresh in a minute.':'Please refresh and try again.');
        if(!response.ok)throw new Error('Payments are unavailable right now. Nothing has been charged. Please try again later.');
        const data=await response.json();
        if(!current())return;
        const latest=await auth.getSession();
        if(!current())return;
        if(latest.data.session?.user.id!==id){observe(null);return}
        return data;
      }

      function fail(e:unknown){
        if(current())setScreen({requestId,status:'error',error:e instanceof Error?e.message:'Unavailable.'});
      }

      let opening=false;
      async function go(operation:Action){
        if(!current()||opening)return;
        opening=true;
        setScreen(prev=>prev?.status==='ready'?{...prev,busy:true}:prev);
        try{
          const data=await call(operation);
          if(!current())return;
          const url=new URL(String(data?.url));
          const host=operation==='checkout'?'checkout.stripe.com':'billing.stripe.com';
          if(url.protocol!=='https:'||url.host!==host)throw new Error('Payments are unavailable right now.');
          window.location.assign(url.href);
        }catch(e){fail(e)}
      }

      // Leave the auth notification before asking the client for another session.
      queueMicrotask(()=>{
        if(!current())return;
        void call('view').then(view=>{
          if(!current())return;
          if(!view||(view.requestId!==undefined&&view.requestId!==requestId)){
            throw new Error('Please refresh and try again.');
          }
          setScreen({requestId,status:'ready',view,busy:false,go});
        }).catch(fail);
      });
    }

    const {data:{subscription}}=auth.onAuthStateChange((_event,session)=>{
      observed=true;
      observe(session?.user.id??null);
    });
    void auth.getSession().then(({data})=>{
      if(!observed)observe(data.session?.user.id??null);
    }).catch(()=>{if(!observed)observe(null)});
    return()=>{mounted=false;subscription.unsubscribe()};
  },[requestId]);

  if(screen?.requestId!==requestId)return <p role="status">Checking sign-in…</p>;
  if(screen.status==='out')return <section>
    <p>Sign in with the email you used to request your website to review your plan.</p>
    <AuthPanel emailOnly authCheck returnPath={`/website-checkout/${requestId}`}/>
  </section>;
  if(screen.status==='error')return <section className="website-checkout"><p role="alert">{screen.error}</p></section>;
  const ready=screen.status==='ready'?screen:null;
  const view=ready?.view;
  return <section className="website-checkout">
    {result==='return'&&<p role="status">Thanks. Your payment is being confirmed; this page updates once Stripe tells us it went through.</p>}
    {result==='cancelled'&&<p role="status">Checkout was cancelled. Nothing was charged.</p>}
    {!view&&<p role="status">Loading your plan…</p>}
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
        {view.canPay?<button type="button" disabled={ready.busy} onClick={()=>ready.go('checkout')}>{ready.busy?'Opening secure checkout…':'Approve and pay'}</button>:
          <p>Online payment isn’t open right now. We’ll be in touch.</p>}
      </div>}
      {!view.offer&&!view.subscription&&<p>Your plan isn’t ready to approve yet. We’ll email you when it is.</p>}
      {view.canManage&&<p><button type="button" disabled={ready.busy} onClick={()=>ready.go('portal')}>Manage billing</button></p>}
    </>}
  </section>;
}
