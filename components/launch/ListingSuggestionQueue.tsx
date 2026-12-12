'use client';

import {useCallback,useEffect,useRef,useState} from 'react';
import {canonicalProfileUrl,PUBLIC_ORIGIN} from '@/lib/canonical-share';

type State='OR'|'WA';
type Suggestion={id:string;name:string;state:State;area?:string|null;website?:string|null};
type Decision={id:string} & (
  {action:'publish';name:string;state:State;area:string} |
  {action:'link';existingPath:string} |
  {action:'reject'}
);
type Phase='initial'|'loading'|'ready'|'saving'|'failed'|'forbidden';
const limit=10;
const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const receipts={publish:'published',link:'linked',reject:'rejected'} as const;
const confirmation={publish:'Listing published.',link:'Suggestion linked to the existing listing.',reject:'Suggestion rejected.'};

function safeWebsite(value:Suggestion['website']){
  if(!value||!/^https?:\/\//i.test(value)||/[\s\\]/.test(value))return null;
  try{
    const url=new URL(value);
    return !url.username&&!url.password?url:null;
  }catch{return null;}
}

function existingProfile(value:string){
  const input=value.trim();
  try{
    if(!/^(?:\/(?!\/)|https?:\/\/)/i.test(input)||input.includes('\\'))return null;
    const url=new URL(input,window.location.origin);
    if(![window.location.origin,PUBLIC_ORIGIN,'https://ratemyguidepnw.vercel.app'].includes(url.origin)||url.username||url.password)return null;
    // A result opened from search carries returnTo. Only its canonical path goes to the server.
    const path=url.pathname;
    if(path.startsWith('/listings/')&&uuid.test(path.slice('/listings/'.length)))return path;
    canonicalProfileUrl(path);
    return path;
  }catch{return null;}
}

function queueItems(value:unknown):Suggestion[]{
  if(!Array.isArray(value)||value.length>limit||!value.every(item=>
    item&&typeof item.id==='string'&&uuid.test(item.id)&&typeof item.name==='string'&&
    (item.state==='OR'||item.state==='WA')&&(item.area==null||typeof item.area==='string')&&
    (item.website==null||typeof item.website==='string')&&(item.status===undefined||item.status==='pending')
  )||new Set(value.map(item=>item.id)).size!==value.length)throw new Error('Invalid pending queue');
  return value;
}

function SuggestionCard({item,locked,onDecide}:{item:Suggestion;locked:boolean;onDecide:(decision:Decision)=>void}){
  const [name,setName]=useState(item.name),[state,setState]=useState(item.state),[area,setArea]=useState(item.area??'');
  const [path,setPath]=useState(''),[error,setError]=useState('');
  const site=safeWebsite(item.website);
  function publish(){
    const cleanedName=name.trim(),cleanedArea=area.trim();
    if([...cleanedName].length<2||[...cleanedName].length>120||[...cleanedArea].length>100){
      setError('Enter a listing name of 2–120 characters and an area of up to 100 characters.');return;
    }
    setError('');onDecide({id:item.id,action:'publish',name:cleanedName,state,area:cleanedArea});
  }
  function link(){
    const existingPath=existingProfile(path);
    if(!existingPath){setError('Enter the exact path or URL of an existing guide profile or published community listing.');return;}
    setError('');onDecide({id:item.id,action:'link',existingPath});
  }
  return <article className="card" aria-label={item.name}>
    <h3>{item.name}</h3>
    <p>Submitted for {item.state==='OR'?'Oregon':'Washington'}{item.area?' · '+item.area:''}</p>
    {item.website&&<p>Submitted website<br/>{site
      ?<a href={site.href} target="_blank" rel="noopener noreferrer">{site.href}</a>
      :item.website}</p>}
    <p><a href={'/guides?'+new URLSearchParams({q:item.name})} target="_blank" rel="noopener noreferrer">Search the directory for {item.name}</a></p>
    <details><summary>Publish a new listing</summary>
      <div className="launch-form">
        <p>Confirm the guide’s identity and check for an existing listing. These three fields will be public.</p>
        <label>Public listing name<input value={name} disabled={locked} onChange={event=>setName(event.target.value)}/></label>
        <label>Public state<select value={state} disabled={locked} onChange={event=>setState(event.target.value as State)}>
          <option value="OR">Oregon</option><option value="WA">Washington</option>
        </select></label>
        <label>Public area (optional)<input value={area} disabled={locked} onChange={event=>setArea(event.target.value)}/></label>
        <div className="launch-actions"><button type="button" disabled={locked} onClick={publish}>Publish listing</button></div>
      </div>
    </details>
    <details><summary>Link to an existing listing</summary>
      <div className="launch-form">
        <label>Existing directory profile path or URL<input value={path} disabled={locked} autoCapitalize="none" spellCheck={false}
          placeholder="/guides/og-0000047" onChange={event=>setPath(event.target.value)}/></label>
        <div className="launch-actions"><button type="button" disabled={locked} onClick={link}>Link existing listing</button></div>
      </div>
    </details>
    <button type="button" disabled={locked} onClick={()=>{setError('');onDecide({id:item.id,action:'reject'});}}>Reject suggestion</button>
    {error&&<p role="alert">{error}</p>}
  </article>;
}

class RequestError extends Error{
  constructor(readonly status:number){super('Listing suggestion request failed');}
}

export default function ListingSuggestionQueue({epoch,getAccessToken}:{epoch:number;getAccessToken:(epoch:number)=>Promise<string|null>}){
  const [items,setItems]=useState<Suggestion[]>([]),[offset,setOffset]=useState(0);
  const [phase,setPhase]=useState<Phase>('initial'),[notice,setNotice]=useState('');
  const active=useRef<AbortController|null>(null);
  const refresh=useCallback(async(nextOffset:number,decision?:Decision)=>{
    if(active.current)return;
    const controller=new AbortController();
    active.current=controller;
    async function post(body:object){
      const token=await getAccessToken(epoch);
      controller.signal.throwIfAborted();
      if(!token)throw new RequestError(401);
      const response=await fetch('/api/listing-suggestions',{method:'POST',headers:{
        'Content-Type':'application/json',Authorization:'Bearer '+token
      },body:JSON.stringify(body),cache:'no-store',credentials:'same-origin',redirect:'error',signal:controller.signal});
      if(!response.ok)throw new RequestError(response.status);
      return response.json();
    }
    try{
      if(decision){
        setPhase('saving');setNotice('');
        try{
          const result=await post({operation:'decide',...decision});
          controller.signal.throwIfAborted();
          if(result?.id!==decision.id||result?.status!==receipts[decision.action])throw new Error('Unconfirmed decision');
          setItems(previous=>previous.filter(item=>item.id!==decision.id));
          setNotice(confirmation[decision.action]);
        }catch(error){
          if(controller.signal.aborted||error instanceof RequestError&&[401,403].includes(error.status))throw error;
          if(error instanceof RequestError&&[400,404,422].includes(error.status)){
            setNotice(decision.action==='link'?'The profile could not be linked. Check the exact directory path.':'Check the listing details and try again.');
          }else if(error instanceof RequestError&&error.status===409){
            setNotice('The suggestion changed or a matching listing already exists. Check the directory and the refreshed pending queue.');
          }else setNotice('The decision could not be confirmed. Check the refreshed pending queue before trying again.');
        }
      }
      setPhase(previous=>previous==='initial'?'initial':'loading');
      const result=await post({operation:'queue',offset:nextOffset,limit});
      const pending=queueItems(result?.items);
      controller.signal.throwIfAborted();
      setItems(pending);setOffset(nextOffset);setPhase('ready');
    }catch(error){
      if(controller.signal.aborted)return;
      if(error instanceof RequestError&&(error.status===401||error.status===403)){
        setItems([]);setNotice('');
      }
      setPhase(error instanceof RequestError&&error.status===403?'forbidden':'failed');
    }finally{if(active.current===controller)active.current=null;}
  },[epoch,getAccessToken]);
  useEffect(()=>{
    void refresh(0);
    return ()=>{active.current?.abort();active.current=null;};
  },[refresh]);
  if(phase==='initial'||phase==='forbidden')return null;
  const busy=phase==='loading'||phase==='saving';
  return <section aria-labelledby="listing-suggestions-heading" className="section">
    <h2 id="listing-suggestions-heading">Missing guide suggestions</h2>
    {notice&&<p role="status">{notice}</p>}
    {phase==='failed'&&<p role="alert">The pending suggestions could not be loaded. Refresh to try again.</p>}
    {busy&&<p role="status">{phase==='saving'?'Sending decision…':'Loading pending suggestions…'}</p>}
    {phase==='ready'&&!items.length&&<p>No pending suggestions on this page.</p>}
    {items.map(item=><SuggestionCard key={item.id} item={item} locked={phase!=='ready'} onDecide={decision=>void refresh(offset,decision)}/>)}
    <div className="launch-actions">
      {offset>0&&<button type="button" disabled={busy} onClick={()=>void refresh(offset-limit)}>Previous suggestions</button>}
      {items.length===limit&&offset<10000&&<button type="button" disabled={busy} onClick={()=>void refresh(offset+limit)}>Next suggestions</button>}
      <button type="button" disabled={busy} onClick={()=>void refresh(offset)}>Refresh suggestions</button>
    </div>
  </section>;
}
