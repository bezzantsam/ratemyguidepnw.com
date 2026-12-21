'use client';
import {sourceLimit,prepareUpload} from '@/lib/photo-upload';
import {useEffect,useRef,useState} from 'react';
import type {GuideSource} from '@/lib/launch-client';

function photoUrl(source:GuideSource,review:string,photo?:string|null) {
  const params=new URLSearchParams({...source,review});
  if(photo)params.set('photo',photo);
  return '/api/catch-photo?'+params.toString();
}

export function CatchPhoto({guideKey,reviewId,photoId}:{guideKey:string;reviewId:string;photoId:string}) {
  const imageRegion=useRef<HTMLDivElement>(null);
  const [image,setImage]=useState('');
  const [failed,setFailed]=useState(false);
  useEffect(()=>{
    const controller=new AbortController();
    let objectUrl:string|undefined;
    setImage('');setFailed(false);
    async function load() {
      try {
        const split=guideKey.indexOf(':');
        const source={jurisdiction:guideKey.slice(0,split) as GuideSource['jurisdiction'],sourceId:guideKey.slice(split+1)};
        const response=await fetch(photoUrl(source,reviewId,photoId),{method:'POST',cache:'no-store',redirect:'error',signal:controller.signal});
        if(response.status===404)return;
        if(!response.ok||response.headers.get('content-type')!=='image/webp')throw Error();
        const blob=await response.blob();
        if(controller.signal.aborted)return;
        objectUrl=URL.createObjectURL(blob);setImage(objectUrl);
      } catch {if(!controller.signal.aborted)setFailed(true)}
    }
    let observer:IntersectionObserver|undefined;
    if(typeof IntersectionObserver==='function'&&imageRegion.current){
      observer=new IntersectionObserver(entries=>{
        if(entries.some(entry=>entry.isIntersecting)){observer?.disconnect();void load()}
      },{rootMargin:'300px'});
      observer.observe(imageRegion.current);
    }else void load();
    return ()=>{controller.abort();observer?.disconnect();if(objectUrl)URL.revokeObjectURL(objectUrl)};
  },[guideKey,reviewId,photoId]);
  return <div ref={imageRegion} style={{minHeight:1}}>
    {image&&<img src={image} alt="Catch photo shared with this review" style={{display:'block',maxWidth:'100%',width:'auto',maxHeight:420,borderRadius:8}}/>}
    {failed&&<p role="status">The catch photo is temporarily unavailable.</p>}
  </div>;
}

type EditorProps={
  source:GuideSource;reviewId:string;hasPhoto:boolean;
  readPhotoId:()=>Promise<string|null>;getToken:()=>Promise<string|null>;onChanged:()=>void;
};

export function CatchPhotoEditor({source,reviewId,hasPhoto,readPhotoId,getToken,onChanged}:EditorProps) {
  const [open,setOpen]=useState(false),[photoId,setPhotoId]=useState<string|null|undefined>(undefined);
  const [file,setFile]=useState<File|null>(null),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
  const input=useRef<HTMLInputElement>(null),active=useRef<AbortController|null>(null);
  const readVersion=useRef(0);
  useEffect(()=>()=>{readVersion.current++;active.current?.abort()},[]);
  async function check() {
    const version=++readVersion.current;
    setPhotoId(undefined);
    try {const id=await readPhotoId();if(version===readVersion.current)setPhotoId(id)}
    catch {if(version===readVersion.current)setMessage('Couldn’t check your photo. Try again.')}
  }
  async function save(remove:boolean) {
    if(active.current||photoId===undefined||(!remove&&!file))return;
    const controller=new AbortController();active.current=controller;setBusy(true);setMessage('');
    try {
      const token=await getToken();
      if(!token)throw Error('Sign in again to change your photo.');
      const headers:Record<string,string>={Authorization:'Bearer '+token};
      const upload=!remove&&file?await prepareUpload(file):undefined;
      if(upload)headers['Content-Type']=upload.type;
      const response=await fetch(photoUrl(source,reviewId,photoId),{method:remove?'DELETE':'PUT',headers,
        body:upload,cache:'no-store',redirect:'error',signal:controller.signal});
      if(!response.ok){
        if(response.status===409){await check();throw Error('Your photo changed. Check it before trying again.')}
        if(response.status===413)throw Error('Choose a photo smaller than 4 MiB.');
        if([415,422].includes(response.status))throw Error('Choose a readable JPEG, PNG or WebP photo up to 36 megapixels.');
        if(response.status===401)throw Error('Sign in again to change your photo.');
        throw Error('Couldn’t update the photo. Your review is still saved.');
      }
      const result=await response.json();
      if(controller.signal.aborted)return;
      setPhotoId(result.photoId);setFile(null);if(input.current)input.current.value='';
      setMessage(remove?'Catch photo removed.':'Catch photo added to your review.');onChanged();
    } catch(error) {
      if(!controller.signal.aborted)setMessage(error instanceof Error&&!(error instanceof TypeError)?error.message:'Couldn’t update the photo. Try again.');
    } finally {if(active.current===controller){active.current=null;if(!controller.signal.aborted)setBusy(false)}}
  }
  return <div>
    <button type="button" aria-expanded={open} disabled={busy} onClick={()=>{
      setOpen(!open);setMessage('');setFile(null);
      if(!open)void check();else readVersion.current++;
    }}>{open?'Close photo editor':hasPhoto?'Manage catch photo':'Add a catch photo (optional)'}</button>
    {open&&<div>
      {photoId&&<CatchPhoto key={photoId} guideKey={source.jurisdiction+':'+source.sourceId} reviewId={reviewId} photoId={photoId}/>}
      <label>{photoId?'Choose a replacement photo':'Choose a catch photo'}
        <input type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif" ref={input} disabled={busy} style={{maxWidth:'100%'}}
          onChange={event=>{
            const selected=event.target.files?.[0];
            setMessage('');setFile(null);
            if(!selected)return;
            if(!selected.size||selected.size>sourceLimit){
              event.target.value='';setMessage('Choose a photo up to 20 MiB, or export a smaller JPEG.');return;
            }
            setFile(selected);
          }}/>
      </label>
      <p>One public photo, up to 20 MiB. Location metadata is removed.</p>
      <button type="button" disabled={busy||!file||photoId===undefined} onClick={()=>void save(false)}>{busy?'Saving…':'Save photo'}</button>
      {photoId&&<button type="button" disabled={busy} onClick={()=>void save(true)}>Remove photo</button>}
      {message&&<p role="status">{message}</p>}
      {photoId===undefined&&message&&<button type="button" disabled={busy} onClick={()=>{setMessage('');void check()}}>Retry photo check</button>}
    </div>}
  </div>;
}
