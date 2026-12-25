'use client';

import {useEffect,useState} from 'react';
import AuthPanel,{client} from './AuthPanel';
import {FOUNDING_OFFER,WEBSITE_PLANS} from '@/lib/website-plans/plans.mjs';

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
  const [refresh,setRefresh]=useState(0);

  useEffect(()=>{
    if(!client){setScreen({requestId,status:'out'});return}
    const {auth}=client;
    let mounted=true,observed=false,generation=0;
    let owner:string|null|undefined;
    let timer:number|undefined;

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
          headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({operation,requestId})})
          .catch(()=>{throw new Error('Connection lost. Check your billing status before trying again.')});
        if(!current())return;
        if(response.status===401){observe(null);return}
        if(response.status===403)throw new Error('This link belongs to a different account. Sign in with the email you used to request your website.');
        if(response.status===404)throw new Error('This offer or billing account is unavailable. Refresh or contact support.');
        if(response.status===409)throw new Error('Checkout could not continue. Check your billing status before trying again.');
        if(!response.ok)throw new Error('We couldn’t check billing. If you submitted payment, check Stripe or contact support before trying again.');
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
      // Back from Stripe, look again a few times: the webhook can arrive a moment after the guide does.
      function load(remaining:number){
        if(!current())return;
        void call('view').then(view=>{
          if(!current())return;
          if(!view||(view.requestId!==undefined&&view.requestId!==requestId)){
            throw new Error('Please refresh and try again.');
          }
          setScreen({requestId,status:'ready',view,busy:false,go});
          if(result==='return'&&(!view.subscription||view.offer)&&remaining>0)timer=window.setTimeout(()=>load(remaining-1),3000);
        }).catch(fail);
      }
      queueMicrotask(()=>load(5));
    }

    const {data:{subscription}}=auth.onAuthStateChange((_event,session)=>{
      observed=true;
      observe(session?.user.id??null);
    });
    void auth.getSession().then(({data})=>{
      if(!observed)observe(data.session?.user.id??null);
    }).catch(()=>{if(!observed)observe(null)});
    return()=>{mounted=false;window.clearTimeout(timer);subscription.unsubscribe()};
  },[requestId,result,refresh]);

  if(screen?.requestId!==requestId)return <p role="status">Checking sign-in…</p>;
  if(screen.status==='out')return <section>
    <p>Sign in with the email you used to request your website to review your plan.</p>
    <AuthPanel emailOnly authCheck returnPath={`/website-checkout/${requestId}${result==='return'?'?checkout=return':''}`}/>
  </section>;
  const again=()=>{setScreen({requestId,status:'loading'});setRefresh(n=>n+1)};
  if(screen.status==='error')return <section className="website-checkout"><p role="alert">{screen.error}</p>
    <button type="button" onClick={again}>Refresh billing status</button></section>;
  const ready=screen.status==='ready'?screen:null;
  const view=ready?.view;
  const pending=Boolean(view)&&result==='return'&&(!view?.subscription||Boolean(view.offer));
  const unconfirmed=Boolean(view?.subscription&&!view.subscription.active&&['active','trialing'].includes(view.subscription.status));
  return <section className="website-checkout">
    {pending&&<p role="status">We haven’t confirmed a new subscription yet. Don’t pay again. Refresh in a minute or contact support if this continues.</p>}
    {result==='cancelled'&&<p role="status">You returned from checkout. Check your billing status before trying again.</p>}
    {(pending||unconfirmed)&&<button type="button" disabled={ready?.busy} onClick={again}>Refresh billing status</button>}
    {!view&&<p role="status">Loading your plan…</p>}
    {view&&<>
      {view.businessName&&<h2>{view.businessName}</h2>}
      {view.subscription&&<div>
        <p><strong>{planName(view.subscription.plan)}</strong>, billed {view.subscription.billing==='annual'?'yearly':'monthly'} · {unconfirmed?'Not confirmed yet. Check Manage billing or contact support.':statusText[view.subscription.status]??view.subscription.status}</p>
        {view.subscription.active&&view.subscription.currentPeriodEnd&&view.subscription.status==='trialing'&&
          <p>Your free trial ends {new Date(view.subscription.currentPeriodEnd).toLocaleDateString()}. Check Manage billing for
            the next charge, or to cancel before then.</p>}
        {view.subscription.currentPeriodEnd&&!['canceled','trialing'].includes(view.subscription.status)&&
          <p>Current period ends {new Date(view.subscription.currentPeriodEnd).toLocaleDateString()}.</p>}
      </div>}
      {!pending&&view.offer&&<div>
        <p>Your plan: <strong>{planName(view.offer.plan)}</strong>, billed {view.offer.billing==='annual'?'yearly':'monthly'}.</p>
        <ul>
          <li>{dollars(view.offer.amounts.recurring)} per {view.offer.billing==='annual'?'year':'month'}</li>
          <li>No setup fee</li>
        </ul>
        {view.canPay&&(view.founding.reserved||view.founding.spotsLeft>0)&&<p className="website-founding">
          {view.founding.reserved?'A founding spot is held for this checkout.':`${view.founding.spotsLeft} of ${view.founding.cap} founding spots left.`}{' '}
          If Stripe shows a trial, your first {FOUNDING_OFFER.trialDays} days are free. Your card is then charged automatically unless you cancel first.
        </p>}
        <p>Check the amount due today and the renewal terms in Stripe before approving. Cancel any time from Manage billing.</p>
        <p>This offer is open until {new Date(view.offer.expiresAt).toLocaleDateString()}.</p>
        {view.canPay?<button type="button" disabled={ready.busy} onClick={()=>ready.go('checkout')}>{ready.busy?'Opening secure checkout…':'Approve and pay'}</button>:
          <p>Online payment isn’t open right now. We’ll be in touch.</p>}
      </div>}
      {!pending&&!view.offer&&!view.subscription&&<p>No current offer. If your link expired, contact us for a new one.</p>}
      {view.canManage&&<p><button type="button" disabled={ready.busy} onClick={()=>ready.go('portal')}>Manage billing</button></p>}
    </>}
  </section>;
}
