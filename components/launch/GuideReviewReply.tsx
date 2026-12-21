'use client';

import {createContext,useCallback,useContext,useEffect,useId,useRef,useState,type ReactNode} from 'react';
import {client as authClient} from '@/components/AuthPanel';

type Reply={reviewId:string;body:string};
type ReplyPage={items:Reply[];canReply:boolean};
type Access={key:string;actor:string|null;page:ReplyPage};
type Replies={access:Access|null;change:(reviewId:string,body:string|null,signal:AbortSignal)=>Promise<void>};

const Context=createContext<Replies|null>(null);
const empty:ReplyPage={items:[],canReply:false};

function sourceFor(key:string){
 const split=key.indexOf(':');
 return {jurisdiction:key.slice(0,split),sourceId:key.slice(split+1)};
}

async function request(input:object,token:string|null,signal:AbortSignal){
 const response=await fetch('/api/guide-review-replies',{method:'POST',cache:'no-store',credentials:'same-origin',redirect:'error',signal,
  headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},body:JSON.stringify(input)});
 if(!response.ok){
  const messages:Record<number,string>={
   400:'Use plain text, up to 1,200 characters.',
   401:'Sign in again before changing this reply.',
   403:'This account no longer has permission to reply.',
   404:'This review is no longer available for a reply.',
  };
  throw new Error(messages[response.status]??'The reply could not be confirmed. Try again.');
 }
 return response.json();
}

function EnabledReplies({guideKey,reviewIds,children}:{guideKey:string;reviewIds:readonly string[];children:ReactNode}){
 const ids=[...new Set(reviewIds)].sort().join(',');
 const key=guideKey+'|'+ids;
 const [access,setAccess]=useState<Access|null>(null);
 const read=useRef<AbortController|null>(null);
 const generation=useRef(0);
 const accountId=useRef<string|null|undefined>(undefined);
 useEffect(()=>{
  let timer:number|undefined;
  async function refresh(){
   read.current?.abort();
   const controller=new AbortController();
   read.current=controller;
   try{
    const session=(await authClient?.auth.getSession())?.data.session;
    const operation={operation:'read',...sourceFor(guideKey),reviewIds:ids.split(',')};
    let page:ReplyPage;
    try{page=await request(operation,session?.access_token??null,controller.signal);}
    catch(error){
     if(!session||controller.signal.aborted)throw error;
     page=await request(operation,null,controller.signal);
    }
    if(!controller.signal.aborted){
     accountId.current=session?.user.id??null;
     setAccess({key,actor:accountId.current,page});
    }
   }catch{
    if(!controller.signal.aborted)setAccess({key,actor:null,page:empty});
   }
  }
  if(!ids)return;
  const subscription=authClient?.auth.onAuthStateChange((_event,session)=>{
   const next=session?.user.id??null;
   if(next===accountId.current)return;
   accountId.current=next;
   generation.current++;
   read.current?.abort();
   setAccess(previous=>previous?.page.canReply?{...previous,actor:null,page:{...previous.page,canReply:false}}:previous);
   window.clearTimeout(timer);
   timer=window.setTimeout(()=>void refresh(),0);
  }).data.subscription;
  void refresh();
  return ()=>{
   generation.current++;
   window.clearTimeout(timer);
   read.current?.abort();
   subscription?.unsubscribe();
  };
 },[guideKey,ids,key]);

 const change=useCallback(async(reviewId:string,body:string|null,signal:AbortSignal)=>{
  const creation=generation.current;
  const session=(await authClient?.auth.getSession())?.data.session;
  if(!session||access?.actor!==session.user.id||generation.current!==creation)
   throw new Error('Sign in again before changing this reply.');
  const input={...sourceFor(guideKey),reviewId,...(body===null?{operation:'remove'}:{operation:'save',body})};
  const receipt:Reply|{reviewId:string;body:null}=await request(input,session.access_token,signal);
  if(receipt.reviewId!==reviewId||!(receipt.body===null||typeof receipt.body==='string'))throw new Error('The reply could not be confirmed. Try again.');
  if(signal.aborted||generation.current!==creation)return;
  setAccess(previous=>{
   if(previous?.key!==key||previous.actor!==session.user.id)return previous;
   const items=previous.page.items.filter(item=>item.reviewId!==reviewId);
   if(receipt.body!==null)items.push({reviewId,body:receipt.body});
   return {...previous,page:{...previous.page,items}};
  });
 },[access?.actor,guideKey,key]);
 return <Context.Provider value={{access:access?.key===key?access:null,change}}>{children}</Context.Provider>;
}

export function GuideReviewReplies({guideKey,reviewIds,children}:{guideKey:string;reviewIds:readonly string[];children:ReactNode}){
 return process.env.NEXT_PUBLIC_RMG_PREMIUM_REPLIES_ENABLED==='true'
  ?<EnabledReplies guideKey={guideKey} reviewIds={reviewIds}>{children}</EnabledReplies>:children;
}

function ReplyEditor({reviewId,body,change}:{reviewId:string;body:string|undefined;change:Replies['change']}){
 const [editing,setEditing]=useState(false),[draft,setDraft]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
 const active=useRef<AbortController|null>(null);
 const fieldId=useId();
 useEffect(()=>()=>active.current?.abort(),[]);
 async function submit(remove:boolean){
  if(active.current)return;
  const controller=new AbortController();
  active.current=controller;
  setBusy(true);setMessage('');
  try{
   await change(reviewId,remove?null:draft.trim(),controller.signal);
   if(controller.signal.aborted)return;
   setEditing(false);setMessage(remove?'Reply removed.':'Reply published.');
  }catch(error){
   if(!controller.signal.aborted)setMessage(error instanceof Error?error.message:'The reply could not be confirmed.');
  }finally{
   active.current=null;
   if(!controller.signal.aborted)setBusy(false);
  }
 }
 return <div>
  {editing?<form onSubmit={event=>{event.preventDefault();void submit(false);}}>
   <label htmlFor={fieldId}>Public reply from the guide</label>
   <p id={fieldId+'-help'}>Up to 1,200 characters.</p>
   <textarea id={fieldId} aria-describedby={fieldId+'-help'} value={draft} onChange={event=>setDraft(event.target.value)} required disabled={busy}/>
   <div className="launch-actions">
    <button type="submit" disabled={busy||!draft.trim()||Array.from(draft.trim()).length>1200}>{busy?'Saving…':'Publish reply'}</button>
    <button type="button" disabled={busy} onClick={()=>setEditing(false)}>Cancel</button>
   </div>
  </form>:<div className="launch-actions">
   <button type="button" disabled={busy} onClick={()=>{setDraft(body??'');setMessage('');setEditing(true);}}>{body?'Edit guide reply':'Reply as guide'}</button>
   {body&&<button type="button" disabled={busy} onClick={()=>void submit(true)}>Remove guide reply</button>}
  </div>}
  {message&&<p role="status">{message}</p>}
 </div>;
}

export function GuideReviewReply({reviewId}:{reviewId:string}){
 const replies=useContext(Context);
 const access=replies?.access;
 const body=access?.page.items.find(item=>item.reviewId===reviewId)?.body;
 if(!body&&!access?.page.canReply)return null;
 return <div>
  {body&&<div><p><strong>Reply from the guide</strong></p><p style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{body}</p></div>}
  {access?.page.canReply&&replies&&<ReplyEditor key={access.actor} reviewId={reviewId} body={body} change={replies.change}/>}
 </div>;
}
