'use client';

import {useEffect,useMemo,useState} from 'react';
import {client as authClient} from '@/components/AuthPanel';
import {AmenitiesChecklist,INTAKE_INTRO,amenitiesFromDraft,draftFromAmenities,type AmenityDraft} from './AmenitiesChecklist';
import {AmenitiesError,createAmenitiesClient,type AmenitiesSource} from './guide-amenities-client';
import type {OwnerAmenitiesState} from '@/lib/guide-amenities/handler.mjs';
import {quickPickRegion} from '@/lib/guide-amenities/quick-picks.mjs';

const messages:Record<string,string>={
  conflict:'These details changed in another window. Reload to see the latest before saving again.',
  rate_limited:'Too many saves today. Try again tomorrow.',
  paused:'Saving profile details is paused right now. Try again later.',
  forbidden:'Only the person who claimed this listing can edit these details.',
  invalid_input:'Some answers could not be saved. Check them and try again.',
  sign_in_required:'Sign in again to save.',
};

/**
 * The claimant's claim intake (business & waters, boat & comfort; migrations 28 and 32). Shown from the moment the claim is filed (answers wait, private, until
 * the claim is approved) and at the top of an approved owner's area. unsaved: answers typed during the claim that
 * could not be saved yet; they prefill the form until a save succeeds.
 */
export function GuideAmenitiesEditor({source,unsaved}:{source:AmenitiesSource;unsaved?:AmenityDraft|null}) {
  const api=useMemo(()=>createAmenitiesClient(source,async()=>(await authClient?.auth.getSession())?.data.session?.access_token??null),[source]);
  const [state,setState]=useState<OwnerAmenitiesState|null>(null);
  const [draft,setDraft]=useState<AmenityDraft>({});
  const [status,setStatus]=useState<'loading'|'ready'|'saving'|'error'>('loading');
  const [notice,setNotice]=useState('');
  const [reload,setReload]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    setStatus('loading');
    api.load(controller.signal).then(next=>{
      setState(next);
      setDraft(next.revision===0&&unsaved?unsaved:draftFromAmenities(next.amenities));
      setNotice(next.revision===0&&unsaved?'Your answers from the claim form are not saved yet. Save them below.':'');
      setStatus('ready');
    }).catch(error=>{if(!controller.signal.aborted){setNotice(messages[(error as AmenitiesError).code]??'');setStatus('error');}});
    return()=>controller.abort();
  },[api,unsaved,reload]);

  async function save(event:React.FormEvent){
    event.preventDefault();
    if(!state||status==='saving')return;
    const {amenities,problem}=amenitiesFromDraft(draft);
    if(!amenities){setNotice(problem??'Check your answers.');return;}
    setStatus('saving');setNotice('');
    try{
      const next=await api.save(state.revision,amenities);
      setState(next);setDraft(draftFromAmenities(next.amenities));
      setNotice(next.published?'Saved. Shown on your profile as “From the captain”.':
        'Saved privately. It appears on your profile once your claim is approved.');
    }catch(error){setNotice(messages[(error as AmenitiesError).code]??'We could not save. Try again.');}
    finally{setStatus(current=>current==='saving'?'ready':current);}
  }

  return <section id="boat-comfort" className="card" aria-labelledby="boat-comfort-heading">
    <h3 id="boat-comfort-heading">Your business, waters &amp; boat <span className="optional-tag">Optional</span></h3>
    <p>{INTAKE_INTRO}</p>
    {status==='loading'&&<p role="status">Loading your answers…</p>}
    {status==='error'&&<><p role="status">{notice||'We could not load your answers.'}</p>
      <button type="button" onClick={()=>setReload(n=>n+1)}>Try again</button></>}
    {state&&status!=='loading'&&status!=='error'&&<form onSubmit={save}>
      <AmenitiesChecklist value={draft} onChange={setDraft} disabled={status==='saving'} region={quickPickRegion(source)}/>
      {state.claimStatus==='pending'&&<p className="muted">Private until your claim is approved.</p>}
      {state.published&&<p className="muted">Published as “From the captain”: anglers see it as your own description, not something we checked.</p>}
      {notice&&<p role="status">{notice}</p>}
      <button type="submit" disabled={status==='saving'}>{status==='saving'?'Saving…':'Save profile details'}</button>
      {notice===messages.conflict&&<button type="button" onClick={()=>setReload(n=>n+1)}>Reload</button>}
    </form>}
  </section>;
}
