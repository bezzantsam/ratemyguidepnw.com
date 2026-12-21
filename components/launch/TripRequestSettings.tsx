'use client';

import {useEffect,useState} from 'react';

interface Settings {accepts:boolean;live:boolean;deliverTo:string}
const messages:Record<string,string>={
  sign_in_required:'Sign in again to change this.',
  forbidden:'Only the approved owner of this listing can change this.',
  rate_limited:'Too many changes today. Try again tomorrow.',
};

/**
 * "Receive trip requests" (migration 69): the approved owner's own switch, off until they turn it on. While it is on,
 * anglers who ask the site's assistant about this guide can send one trip request, which is emailed to the owner's
 * sign-in address. Renders nothing while the feature is switched off on the server (the settings route answers 404).
 */
export function TripRequestSettings({source,getToken}:{source:{jurisdiction:string;sourceId:string};getToken:()=>Promise<string|null>}) {
  const [settings,setSettings]=useState<Settings|null>(null);
  const [status,setStatus]=useState<'loading'|'ready'|'saving'|'hidden'>('loading');
  const [notice,setNotice]=useState('');

  async function call(accepts?:boolean,signal?:AbortSignal):Promise<Settings|'hidden'> {
    const token=await getToken();
    if(!token) throw new Error('sign_in_required');
    const response=await fetch('/api/trip-requests/settings',{method:'POST',signal:signal??null,
      headers:{'content-type':'application/json',authorization:`Bearer ${token}`},
      body:JSON.stringify({jurisdiction:source.jurisdiction,sourceId:source.sourceId,...(accepts===undefined?{}:{accepts})})});
    if(response.status===404) return 'hidden';
    const body=await response.json().catch(()=>({})) as Partial<Settings>&{error?:string};
    if(!response.ok||typeof body.accepts!=='boolean') throw new Error(body.error??'failed');
    return {accepts:body.accepts,live:body.live===true,deliverTo:typeof body.deliverTo==='string'?body.deliverTo:''};
  }
  useEffect(()=>{
    const controller=new AbortController();
    call(undefined,controller.signal).then(next=>{
      if(controller.signal.aborted) return;
      if(next==='hidden'){setStatus('hidden');return;}
      setSettings(next);setStatus('ready');
    }).catch(()=>{if(!controller.signal.aborted)setStatus('hidden');});
    return()=>controller.abort();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[source.jurisdiction,source.sourceId]);

  async function change(accepts:boolean){
    if(status!=='ready') return;
    setStatus('saving');setNotice('');
    try{
      const next=await call(accepts);
      if(next==='hidden'){setStatus('hidden');return;}
      setSettings(next);
      setNotice(next.accepts?'On. Trip requests for this listing will be emailed to you.':'Off. No trip requests will be sent to you.');
    }catch(error){setNotice(messages[(error as Error).message]??'We could not save that. Try again.');}
    finally{setStatus(current=>current==='saving'?'ready':current);}
  }

  if(status==='hidden'||status==='loading'||!settings) return null;
  return <section id="trip-requests" className="card" aria-labelledby="trip-requests-heading">
    <h3 id="trip-requests-heading">Trip requests <span className="optional-tag">Optional</span></h3>
    <p>Let anglers send you a trip request from Rate Your Guide. An angler tells our assistant their dates, group size and
      experience, reviews the request and sends it to you. It is free, and you reply to the angler directly by email.</p>
    <label style={{display:'flex',gap:'10px',alignItems:'flex-start',minHeight:'44px'}}>
      <input type="checkbox" checked={settings.accepts} disabled={status==='saving'} onChange={event=>void change(event.target.checked)}
        style={{inlineSize:'22px',blockSize:'22px',flex:'0 0 auto',marginTop:'2px'}}/>
      <span><strong>Receive trip requests</strong>{settings.deliverTo&&<><br/><span className="muted">Sent to {settings.deliverTo}, the email you sign in with. Anglers never see it unless you reply.</span></>}</span>
    </label>
    <p className="muted">Each request goes only to you. Turn this off at any time and no more are sent. If a request sits unanswered we remind you once after a day.</p>
    {notice&&<p role="status">{notice}</p>}
  </section>;
}
