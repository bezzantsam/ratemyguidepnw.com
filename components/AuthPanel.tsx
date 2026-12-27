'use client';
import type {LinkedReview} from '@/lib/moderation-link';
import {useEffect,useRef,useState} from 'react';
import {createClient} from '@supabase/supabase-js';
import {BRAND_NAME,guideAuthRedirectPath,guideAuthRestoredPath} from '@/lib/canonical-share';
import {websiteReturn} from '@/lib/website-plans/ad.mjs';
import {rememberReviewSearch,takeReviewSearch} from '@/lib/review-search-return';
import {beginEmailRequest,clearFailedRequest,emailRetryAfter,endEmailRequest,forgetRecentMailbox,mailboxAddress,recentEmailRequest,recentMailbox,rememberEmailRequest,type EmailRequestState} from '@/lib/auth-email-request';
function emailNotice(state:EmailRequestState|undefined,mailbox:string) {
 if(state==='requested')return `Check your email for your ${BRAND_NAME} sign-in link. Request accepted for ${mailbox}. Check your spam folder if needed.`;
 if(state==='email_limit')return `Email sending is temporarily limited. Check ${mailbox} for a recent link before trying again.`;
 if(state==='request_limit')return `Too many sign-in requests right now. Wait before trying again, or use the newest link in ${mailbox}.`;
 if(state==='pending'||state==='unconfirmed')return `We couldn’t confirm a new link. Check ${mailbox} before retrying.`;
 return '';
}

const url=process.env.NEXT_PUBLIC_SUPABASE_URL,key=process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
export const client=url&&key?createClient(url,key):null;
const googleAuthEnabled=process.env.NEXT_PUBLIC_RMG_GOOGLE_AUTH_ENABLED==='true';
const googleFailure='Couldn’t complete Google sign-in. Try again or use email.';
const callbackErrorKeys=['error','error_code','error_description'];

function restoreProfileReturn(profilePath:string,claimIntent:boolean,acceptedToken?:string) {
 const {pathname,search,hash}=window.location;
 // A late history update can restore the initial fragment after Auth has consumed it.
 // Only clear a credential fragment when it belongs to the session the SDK accepted.
 const consumedReview=acceptedToken && search==='?intent=review' &&
  new URLSearchParams(hash.slice(1)).get('access_token')===acceptedToken;
 const restored=guideAuthRestoredPath(pathname,search,consumedReview?'':hash,profilePath,claimIntent);
 if(!restored)return;
 const target=search==='?intent=review'?takeReviewSearch(profilePath):null;
 const next=target
  ? `${pathname}?intent=review&returnTo=${encodeURIComponent(target)}#write-review`
  : restored;
 window.history.replaceState(window.history.state,'',next);
 window.dispatchEvent(new Event('hashchange'));
 if(search==='?intent=review'&&hash!=='#write-review')document.getElementById('write-review')?.scrollIntoView();
 if(search==='?intent=claim'&&hash!=='#claim-profile')document.getElementById('claim-profile')?.scrollIntoView();
}

export default function AuthPanel({moderatorReview,onSignedIn,profilePath,returnPath,claimIntent=false,moderator=false,authCheck=false,emailOnly=false}:{moderatorReview?:LinkedReview|null;onSignedIn?:()=>void;profilePath?:string;returnPath?:'/suggest-guide'|'/guide-websites'|`/website-checkout/${string}`;claimIntent?:boolean;moderator?:boolean;authCheck?:boolean;emailOnly?:boolean}){
 const allowGoogle=googleAuthEnabled&&!moderator&&!authCheck&&!emailOnly;
 const[email,setEmail]=useState(''),[message,setMessage]=useState(''),[user,setUser]=useState<{email?:string}|null>(null),[ready,setReady]=useState(false),[busy,setBusy]=useState(false),[googlePending,setGooglePending]=useState(false);
 const onSignedInRef=useRef(onSignedIn);onSignedInRef.current=onSignedIn;
 const sending=useRef(false);
 const mailbox=mailboxAddress(email);
 const validMailbox=/^[^\s@]+@[^\s@]+$/.test(mailbox);
 const [receipt,setReceipt]=useState<{mailbox:string;hold:boolean;state?:EmailRequestState}|null>(null);
 const hold=receipt?.mailbox===mailbox&&receipt.hold;
 const requestState=receipt?.mailbox===mailbox?receipt.state:undefined;
 useEffect(()=>{
  if(moderator)setEmail(recentMailbox());
 },[moderator]);
 useEffect(()=>{
  const delay=emailRetryAfter(mailbox);
  const state=recentEmailRequest(mailbox)?.state;
  setReceipt({mailbox,hold:delay>0,state});
  if(!delay)return;
  const timer=window.setTimeout(()=>setReceipt({mailbox,hold:false,state}),delay+10);
  return()=>window.clearTimeout(timer);
 },[mailbox,busy]);

 useEffect(()=>{
  const {origin,pathname,search,hash}=window.location;
  const query=new URLSearchParams(search);
  if(profilePath&&claimIntent!==(query.get('intent')==='claim'||hash==='#claim-profile'))return;
  const fragment=new URLSearchParams(hash.slice(1));
  const queryError=callbackErrorKeys.some(key=>query.has(key));
  const fragmentError=callbackErrorKeys.some(key=>fragment.has(key));
  if(!queryError&&!fragmentError)return;
  const code=query.get('error_code')??fragment.get('error_code');
  const canceled=[code,query.get('error'),fragment.get('error')].includes('access_denied');
  setMessage(allowGoogle&&canceled?'Google sign-in was canceled. Try again or use email.'
   :allowGoogle&&!code?.startsWith('otp_')?'Couldn’t complete sign-in. Try again or use email.'
   :'This sign-in link could not be used. Request a new link below.');
  for(const key of callbackErrorKeys){query.delete(key);fragment.delete(key);}
  const nextQuery=query.toString(),nextFragment=fragment.toString();
  window.history.replaceState(window.history.state,'',origin+pathname+
   (nextQuery?'?'+nextQuery:'')+(fragmentError?(nextFragment?'#'+nextFragment:''):hash));
  if(profilePath)restoreProfileReturn(profilePath,claimIntent);
 },[allowGoogle,claimIntent,profilePath]);
 useEffect(()=>{
  if(!allowGoogle)return;
  // Browser Back may restore the page from its back/forward cache instead of remounting it.
  const resume=()=>setGooglePending(false);
  window.addEventListener('pageshow',resume);
  return()=>window.removeEventListener('pageshow',resume);
 },[allowGoogle]);
 useEffect(()=>{
  if(!client)return;
  let active=true,observedSession=false;
  let callbackTimer:number|undefined;
  function signedIn(acceptedToken?:string){
   if(profilePath)restoreProfileReturn(profilePath,claimIntent,acceptedToken);
   onSignedInRef.current?.();
  }
  function sync(user:{email?:string}|null,acceptedToken?:string){
   window.clearTimeout(callbackTimer);
   setUser(user);setReady(true);
   if(user)setGooglePending(false);
   // Route restoration can lead to an auth read in a parent. Run it after the provider releases its event lock.
   if(user)callbackTimer=window.setTimeout(()=>{if(active)signedIn(acceptedToken)},0);
  }
  const {data:{subscription}}=client.auth.onAuthStateChange((_event,session)=>{
   if(!active)return;
   observedSession=true;
   sync(session?.user??null,session?.access_token);
  });
  void client.auth.getSession().then(result=>{
   if(active&&!observedSession)sync(result.data.session?.user??null,result.data.session?.access_token);
  }).catch(()=>{if(active&&!observedSession)setReady(true)});
  return()=>{active=false;window.clearTimeout(callbackTimer);subscription.unsubscribe()};
 },[claimIntent,profilePath]);
 function redirectTo(){
  const {origin,pathname,search,hash}=window.location;
  if(moderator)return origin+'/admin'+(moderatorReview?'?source='+encodeURIComponent(moderatorReview.source.sourceId)+'&review='+encodeURIComponent(moderatorReview.id):'');
  if(returnPath==='/suggest-guide')return origin+returnPath;
  // Auth appends its response as a fragment, so the return carries no fragment of its own.
  if(returnPath==='/guide-websites')return origin+websiteReturn(()=>window.sessionStorage); // /guide-websites?intent=website, plus the ad mark
  if(returnPath&&/^\/website-checkout\/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}(?:\?checkout=return)?$/.test(returnPath))return origin+returnPath;
  if(claimIntent&&profilePath)return origin+guideAuthRedirectPath(`${profilePath}?intent=claim`,profilePath,true);
  const params=new URLSearchParams(search);
  params.delete('returnTo');
  const query=params.toString();
  const path=profilePath?guideAuthRedirectPath(pathname+(query?'?'+query:'')+hash,profilePath):pathname==='/saved'?'/saved':'/';
  if(profilePath&&path===profilePath+'?intent=review')rememberReviewSearch(profilePath,search);
  return origin+path;
 }
 async function google(){
  if(!client||!allowGoogle||user||busy||sending.current||googlePending)return;
  setMessage('');setGooglePending(true);
  try{
   const {data,error}=await client.auth.signInWithOAuth({provider:'google',options:{redirectTo:redirectTo()}});
   if(error||!data?.url)throw new Error('Google redirect unavailable');
  }catch{
   setMessage(googleFailure);setGooglePending(false);
  }
 }
 async function magic(){
  if(!client||user||busy||googlePending||sending.current||!validMailbox)return;
  if(!beginEmailRequest(mailbox)){
   setReceipt({mailbox,hold:emailRetryAfter(mailbox)>0,state:recentEmailRequest(mailbox)?.state});
   return;
  }
  sending.current=true;setBusy(true);setMessage('');
  try{
   const {data,error:sessionError}=await client.auth.getSession();
   if(data.session?.user){setUser(data.session.user);return}
   if(sessionError){setMessage('Couldn’t check your current sign-in. Try again.');return}
   rememberEmailRequest(mailbox,'pending');
   const {error}=await client.auth.signInWithOtp({
    email:mailbox,
    options:{emailRedirectTo:redirectTo(),...(moderator?{shouldCreateUser:false}:{})},
   });
   if(!error)rememberEmailRequest(mailbox,'requested');
   else if(error.code==='over_email_send_rate_limit')rememberEmailRequest(mailbox,'email_limit');
   else if(error.status===429||error.code==='over_request_rate_limit')rememberEmailRequest(mailbox,'request_limit');
   else if(!error.status||error.status>=500)rememberEmailRequest(mailbox,'unconfirmed');
   else{
    clearFailedRequest(mailbox);
    setMessage('Couldn’t request a sign-in link. Check the mailbox address and try again.');
   }
  }catch{
   if(recentEmailRequest(mailbox)?.state==='pending')rememberEmailRequest(mailbox,'unconfirmed');
   else setMessage('Couldn’t check your current sign-in. Try again.');
  }finally{
   endEmailRequest(mailbox);sending.current=false;
   setReceipt({mailbox,hold:emailRetryAfter(mailbox)>0,state:recentEmailRequest(mailbox)?.state});
   setBusy(false);
  }
 }
 async function signOut(){
  if(!client||busy)return;
  setBusy(true);setMessage('');
  try{
   const {error}=moderator?await client.auth.signOut({scope:'local'}):await client.auth.signOut();
   if(error)throw error;
   forgetRecentMailbox();setEmail('');
  }catch{
   setMessage('Couldn’t sign out. Try again before switching accounts.');
  }finally{setBusy(false)}
 }
 if(!client)return <p>Sign-in configuration is unavailable.</p>;
 if(moderator&&!ready)return <p role="status">Checking sign-in…</p>;
 return <div className="auth-panel">
  {user?<>{!authCheck&&<p>Signed in{user.email?<> as <strong>{user.email}</strong></>:'.'}</p>}<button type="button" disabled={busy} onClick={()=>void signOut()}>Sign out</button></>:<>
   {allowGoogle&&<button type="button" disabled={busy||googlePending} onClick={()=>void google()}>Continue with Google</button>}
   <p>{moderator?'Use your moderator email to request a sign-in link.':allowGoogle?'Or use your email to request a sign-in link.':'Use your email to request a sign-in link.'}</p>
   <label>Email<input type="email" autoComplete="email" value={email} disabled={busy||googlePending} onChange={e=>{setEmail(e.target.value);setMessage('')}} placeholder="you@example.com"/></label>
   <button type="button" disabled={busy||googlePending||hold||!validMailbox} onClick={()=>void magic()}>
    {busy?'Checking or requesting a link…':requestState?'Resend sign-in link':'Email me a sign-in link'}
   </button>
   {hold&&<p>Wait a minute between requests for this mailbox.</p>}
  </>}
  {(message||!user&&emailNotice(requestState,mailbox))&&<p role="status">{message||emailNotice(requestState,mailbox)}</p>}
 </div>
}
