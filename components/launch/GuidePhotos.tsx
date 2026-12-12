'use client';

import {useCallback,useEffect,useRef,useState} from 'react';
import AuthPanel,{client} from '@/components/AuthPanel';
import type {GuideSource} from '@/lib/launch-client';
import {prepareUpload,sourceLimit} from '@/lib/photo-upload';

type Photo={slot:number;id:string};
type Flagged=Photo&GuideSource&{reasons:string[]};
const changed='rmg-guide-photos-changed';

function endpoint(source:GuideSource|undefined,fields:Record<string,string>={}) {
  return '/api/guide-photos?'+new URLSearchParams({...source,...fields}).toString();
}
async function token(){return (await client?.auth.getSession())?.data.session?.access_token}
async function mutate(source:GuideSource|undefined,fields:Record<string,string>,method:string,body?:Blob,access?:string|null,signal?:AbortSignal){
  const bearer=access===undefined?await token():access;
  if(!bearer)throw Error('Sign in to continue.');
  const headers:Record<string,string>={Authorization:'Bearer '+bearer};
  if(body){headers['Content-Type']=body.type;headers['X-Photo-Permission']='public-v1'}
  const response=await fetch(endpoint(source,fields),{method,headers,body,cache:'no-store',redirect:'error',signal});
  if(!response.ok){
    if(response.status===401)throw Error('Sign in to continue.');
    if(response.status===409)throw Error('The photos changed. Check the current photos before trying again.');
    if(response.status===403)throw Error('This account does not have access to that action.');
    if([413,415,422].includes(response.status))throw Error('Choose a smaller JPEG, PNG or WebP photo.');
    throw Error('The change could not be confirmed. Check the current photos and try again.');
  }
  return response.json();
}
function usePhotos({jurisdiction,sourceId}:GuideSource){
  const [photos,setPhotos]=useState<Photo[]>([]),[loaded,setLoaded]=useState(false),[failed,setFailed]=useState(false);
  const [version,setVersion]=useState(0);
  const refresh=useCallback(()=>setVersion(v=>v+1),[]);
  useEffect(()=>{
    const controller=new AbortController();setLoaded(false);setFailed(false);
    fetch(endpoint({jurisdiction,sourceId}),{cache:'no-store',signal:controller.signal}).then(async response=>{
      if(!response.ok)throw Error();
      const list=await response.json();
      if(!Array.isArray(list))throw Error();
      if(!controller.signal.aborted){setPhotos(list);setLoaded(true)}
    }).catch(()=>{if(!controller.signal.aborted){setPhotos([]);setFailed(true)}});
    return()=>controller.abort();
  },[jurisdiction,sourceId,version]);
  useEffect(()=>{window.addEventListener(changed,refresh);return()=>window.removeEventListener(changed,refresh)},[refresh]);
  return {photos,loaded,failed,refresh};
}
function PhotoReport({source,photo,profilePath}:{source:GuideSource;photo:Photo;profilePath:string}){
  const [reason,setReason]=useState('permission'),[message,setMessage]=useState(''),[busy,setBusy]=useState(false),[needsSignIn,setNeedsSignIn]=useState(false);
  return <details><summary>Report photo</summary>
    <form onSubmit={async e=>{
      e.preventDefault();setBusy(true);
      try{
        const receipt=await mutate(source,{action:'report',id:photo.id,reason},'POST');
        setMessage(receipt.status==='reviewed'?'Your report for this reason was already reviewed.':
          receipt.status==='open'?'You already have an open report for this photo.':'Your report was received.');
      }
      catch(error){const text=error instanceof Error?error.message:'Please try again.';setMessage(text);setNeedsSignIn(text==='Sign in to continue.')}
      finally{setBusy(false)}
    }}>
      <label>Reason <select value={reason} onChange={e=>setReason(e.target.value)}>
        <option value="permission">Photo used without permission</option><option value="privacy">Privacy concern</option>
        <option value="inappropriate">Inappropriate content</option><option value="other">Other concern</option>
      </select></label>
      <button disabled={busy}>Send photo report</button>
      <p role="status">{message}</p>
      {needsSignIn&&<AuthPanel profilePath={profilePath}/>}
    </form>
  </details>;
}
const photoStyle={display:'block',maxWidth:'100%',maxHeight:320,width:'auto',height:'auto',borderRadius:8} as const;
export function GuidePhotos({source,name,profilePath}:{source:GuideSource;name:string;profilePath:string}){
  const {photos,loaded}=usePhotos(source);
  if(!loaded||!photos.length)return null;
  return <section className="section" aria-label="Guide-shared photos">
    <h2>Photos from {name}</h2>
    <div style={{display:'flex',flexWrap:'wrap',gap:'1rem'}}>{photos.map(photo=><figure key={photo.id} style={{margin:0,maxWidth:'100%'}}>
      <img loading="lazy" src={endpoint(source,{id:photo.id})} alt={photo.slot===0?`Portrait shared by ${name}`:`Trip photo shared by ${name}`} style={photoStyle}/>
      <PhotoReport source={source} photo={photo} profilePath={profilePath}/>
    </figure>)}</div>
  </section>;
}
export function GuidePhotoEditor({source}:{source:GuideSource}){
  const [opened,setOpened]=useState(false);
  return <details id="my-profile-photos" onToggle={event=>{if(event.currentTarget.open)setOpened(true)}}>
    <summary>Manage profile photos</summary>{opened&&<PhotoEditor source={source}/>}
  </details>;
}
function PhotoEditor({source}:{source:GuideSource}){
  const {photos,loaded,failed,refresh}=usePhotos(source);
  const [kind,setKind]=useState('portrait'),[file,setFile]=useState<File|null>(null),[rights,setRights]=useState(false);
  const [busy,setBusy]=useState(false),[message,setMessage]=useState(''),[removeId,setRemoveId]=useState('');
  const input=useRef<HTMLInputElement>(null),attempt=useRef<Record<string,string>|null>(null),active=useRef<AbortController|null>(null);
  useEffect(()=>()=>active.current?.abort(),[]);
  const slot=kind==='portrait'?0:Array.from({length:8},(_,i)=>i+1).find(i=>!photos.some(photo=>photo.slot===i));
  const previous=photos.find(photo=>photo.slot===slot);
  function resetInput(){
    setRights(false);setFile(null);attempt.current=null;if(input.current)input.current.value='';
  }
  useEffect(()=>{
    const outstanding=attempt.current;
    if(loaded&&outstanding&&photos.some(photo=>photo.id===outstanding.id&&String(photo.slot)===outstanding.slot)){
      resetInput();setMessage('Photo published on your guide profile.');window.dispatchEvent(new Event(changed));
    }
  },[loaded,photos]);
  async function save(remove?:Photo){
    if(!loaded||busy)return;
    const controller=new AbortController();active.current=controller;setBusy(true);setMessage('');
    try{
      const access=await token();
      if(!access)throw Error('Sign in to continue.');
      if(remove){await mutate(source,{slot:String(remove.slot),id:remove.id},'DELETE',undefined,access,controller.signal)}
      else{
        if(!file||!rights||slot===undefined)return;
        if(file.size>sourceLimit)throw Error('Choose a photo smaller than 20 MB.');
        const body=await prepareUpload(file);
        attempt.current??={slot:String(slot),id:crypto.randomUUID(),...(previous?{previous:previous.id}:{})};
        await mutate(source,attempt.current,'PUT',body,access,controller.signal);
      }
      if(controller.signal.aborted)return;
      resetInput();setRemoveId('');setMessage(remove?'Photo removed.':'Photo published on your guide profile.');
      window.dispatchEvent(new Event(changed));
    }catch(error){
      if(!controller.signal.aborted){
        const text=error instanceof Error?error.message:'Please try again.';
        if(text.startsWith('The photos changed.'))resetInput();
        setMessage(text);refresh();
      }
    }finally{if(!controller.signal.aborted)setBusy(false)}
  }
  return <div className="card">
    <form onSubmit={e=>{e.preventDefault();void save()}}>
      <label>Photo type <select value={kind} disabled={busy} onChange={e=>{setKind(e.target.value);resetInput();setMessage('')}}>
        <option value="portrait">My guide portrait</option><option value="trip">Guide or customer trip photo</option>
      </select></label>
      {previous&&<p>Publishing this portrait will replace your current one.</p>}
      {loaded&&slot===undefined&&<p>Remove a trip photo below to make room for a new one.</p>}
      <label>Choose a photo <input type="file" ref={input} accept="image/jpeg,image/png,image/webp,image/heic,image/heif" disabled={busy} onChange={e=>{
        setFile(e.target.files?.[0]??null);setRights(false);attempt.current=null;setMessage('');
      }}/></label>
      <label><input type="checkbox" checked={rights} disabled={!file||busy} onChange={e=>setRights(e.target.checked)}/>
        I own this photo or have the photographer’s permission to publish it. Everyone pictured agreed to public display, including a parent or guardian for anyone under 18.</label>
      <button disabled={!loaded||busy||!rights||!file||slot===undefined}>Publish photo</button>
    </form>
    {failed&&<p>Photos could not be loaded. <button type="button" onClick={refresh}>Check current photos</button></p>}
    {photos.map(photo=><div key={photo.id}>
      <img loading="lazy" src={endpoint(source,{id:photo.id})} alt={photo.slot===0?'Your current portrait':`Trip photo ${photo.slot}`} style={{maxWidth:140,maxHeight:110}}/>
      {removeId===photo.id?<><button type="button" disabled={busy||!loaded} onClick={()=>void save(photo)}>Confirm removal</button>
        <button type="button" disabled={busy} onClick={()=>setRemoveId('')}>Cancel</button></>
        :<button type="button" disabled={busy||!loaded} onClick={()=>setRemoveId(photo.id)}>{photo.slot===0?'Remove portrait':`Remove trip photo ${photo.slot}`}</button>}
    </div>)}
    <p role="status">{message}</p>
  </div>;
}
export function GuidePhotoReports({getAccessToken}:{getAccessToken:()=>Promise<string|null>}){
  const [rows,setRows]=useState<Flagged[]>([]),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
  const active=useRef<AbortController|null>(null);
  useEffect(()=>()=>active.current?.abort(),[]);
  async function load(row?:Flagged,action?:'remove'|'dismiss'){
    if(busy)return;
    const controller=new AbortController();active.current=controller;setBusy(true);setMessage('');
    try{
      const access=await getAccessToken();
      if(row&&action)await mutate({jurisdiction:row.jurisdiction,sourceId:row.sourceId},{action,id:row.id},'POST',undefined,access,controller.signal);
      const next=await mutate(undefined,{action:'queue'},'POST',undefined,access,controller.signal);
      if(!controller.signal.aborted){setRows(next);setMessage(next.length?'Reports loaded.':'No open photo reports.')}
    }catch(error){if(!controller.signal.aborted)setMessage(error instanceof Error?error.message:'Please try again.')}
    finally{if(!controller.signal.aborted)setBusy(false)}
  }
  return <section><h2>Reported guide photos</h2><button disabled={busy} onClick={()=>void load()}>Load photo reports</button>
    {rows.map(row=><article key={row.id}><p>{row.jurisdiction} · {row.sourceId} · {row.reasons.join(', ')}</p>
      <img loading="lazy" src={endpoint({jurisdiction:row.jurisdiction,sourceId:row.sourceId},{id:row.id})} alt="Reported guide photo" style={photoStyle}/>
      <button disabled={busy} onClick={()=>void load(row,'dismiss')}>Keep photo and dismiss reports</button>
      <button disabled={busy} onClick={()=>void load(row,'remove')}>Remove reported photo</button>
    </article>)}<p role="status">{message}</p></section>;
}
