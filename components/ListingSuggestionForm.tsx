'use client';

import Link from 'next/link';
import {useEffect,useRef,useState,type FormEvent} from 'react';
import AuthPanel from './AuthPanel';
import {useAccountScope,type AccountScope} from './useAccountScope';

type StateCode=''|'OR'|'WA';
type Fields={name:string;state:StateCode;area:string;website:string};
type Draft=Fields & {requestId:string;entry:string;savedAt:number};
const legacyKey='ryg:listing-suggestion:v1';
const draftLifetime=24*60*60*1000;

function readDraft(draftKey:string,storage:'localStorage'|'sessionStorage'):Draft|null {
  try {
    const raw=window[storage].getItem(draftKey);
    if(!raw)return null;
    const item=JSON.parse(raw);
    if(!item||typeof item.savedAt!=='number'||item.savedAt<Date.now()-draftLifetime
      ||typeof item.entry!=='string'||typeof item.requestId!=='string'
      ||!['','OR','WA'].includes(item.state)||!['name','area','website'].every(key=>typeof item[key]==='string'))return null;
    return item;
  }catch{return null}
}

function saveDraft(draftKey:string|null,value:Draft){
  if(!draftKey)return;
  const raw=JSON.stringify(value);
  try{window.localStorage.setItem(draftKey,raw);}catch{
    try{window.sessionStorage.setItem(draftKey,raw)}catch{/* Fields remain in this tab. */}
  }
}

function clearDraft(draftKey:string,id:string){
  for(const storage of ['localStorage','sessionStorage'] as const){
    try{if(readDraft(draftKey,storage)?.requestId===id)window[storage].removeItem(draftKey)}catch{/* Storage is optional. */}
  }
}

function normalized({name,state,area,website}:Fields) {
  let site=website.trim();
  if(/^[^\s:/?#@\\]+\.[^\s:/?#@\\]+(?::\d+)?(?:[/?#]|$)/u.test(site))site='https://'+site;
  return {name:name.trim(),state,area:area.trim()||undefined,website:site||undefined};
}

function fieldError(value:Fields):string {
  const {name,state,area,website}=normalized(value);
  const n=Array.from(name).length;
  if(n<2||n>120)return 'Enter a guide or business name between 2 and 120 characters.';
  if(/[\u0000-\u001f\u007f]/u.test(name)||area&&/[\u0000-\u001f\u007f]/u.test(area))return 'Use a single line for the guide name and area.';
  if(!state)return 'Choose Oregon or Washington.';
  if(area&&Array.from(area).length>100)return 'Shorten the town or area to 100 characters.';
  if(website){
    try{
      const url=new URL(website);
      if(!/^https?:\/\/[^/\\\s]/i.test(website)||/[\\\s\u0000-\u001f\u007f]/u.test(website)
        ||url.username||url.password||Array.from(website).length>500)throw new Error();
    }catch{return 'Enter a public website address, such as example.com, up to 500 characters.'}
  }
  return '';
}

type SuggestionProps={initialName:string;initialState:StateCode};
export default function ListingSuggestionForm(props:SuggestionProps){
  const account=useAccountScope({verifyDraftOwner:true});
  useEffect(()=>{
    for(const storage of ['localStorage','sessionStorage'] as const){
      try{window[storage].removeItem(legacyKey)}catch{/* Storage is optional. */}
    }
  },[]);
  if(!account)return <p role="status">Checking sign-in…</p>;
  return <SuggestionDraft key={JSON.stringify([account.generation,props.initialName,props.initialState])} {...props} account={account}/>;
}

function SuggestionDraft({account,initialName,initialState}:SuggestionProps&{account:AccountScope}){
  const draftKey=account.id?'ryg:listing-suggestion:v2:'+account.id:null;
  const [draft,setDraft]=useState<Draft|null>(null);
  const activeDraft=useRef<Draft|null>(null);
  const session=account.id?'in':'out';
  const [busy,setBusy]=useState(false);
  const [pending,setPending]=useState(false);
  const [error,setError]=useState('');
  const submitting=useRef(false);

  useEffect(()=>{
    const entry=JSON.stringify([initialName,initialState]);
    const saved=draftKey?[readDraft(draftKey,'localStorage'),readDraft(draftKey,'sessionStorage')]
      .filter((value):value is Draft=>!!value).sort((a,b)=>b.savedAt-a.savedAt)[0]:null;
    const restored=saved&&(!(initialName||initialState)||saved.entry===entry);
    const initial=restored?saved:{name:initialName,state:initialState,area:'',website:'',
      entry,requestId:crypto.randomUUID(),savedAt:Date.now()};
    activeDraft.current=initial;setDraft(initial);setPending(false);setError('');
    if(!draftKey)return;
    function storageChanged(event:StorageEvent){
      if(event.key!==draftKey||event.newValue!==null||!event.oldValue)return;
      try{
        if(JSON.parse(event.oldValue).requestId===activeDraft.current?.requestId){
          activeDraft.current=null;setDraft(null);setPending(true);
        }
      }catch{/* Ignore malformed local storage. */}
    }
    window.addEventListener('storage',storageChanged);
    return()=>window.removeEventListener('storage',storageChanged);
  },[initialName,initialState,draftKey]);

  function edit(updates:Partial<Fields>){
    const old=activeDraft.current;
    if(!account.current()||!old||submitting.current)return;
    const next={...old,...updates,savedAt:Date.now()};
    if(JSON.stringify(normalized(next))!==JSON.stringify(normalized(old)))next.requestId=crypto.randomUUID();
    activeDraft.current=next;setDraft(next);setError('');saveDraft(draftKey,next);
  }

  async function submit(event:FormEvent){
    event.preventDefault();
    const sent=activeDraft.current;
    if(!draftKey||!account.current()||!sent||submitting.current)return;
    const invalid=fieldError(sent);
    if(invalid){setError(invalid);return}
    submitting.current=true;setBusy(true);setError('');
    try{
      const token=await account.token();
      if(!account.current())return;
      if(!token){account.expire();setError('Sign in to send your suggestion.');return}
      const response=await fetch('/api/listing-suggestions',{
        method:'POST',cache:'no-store',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
        body:JSON.stringify({operation:'submit',requestId:sent.requestId,...normalized(sent)}),
      });
      if(!account.current())return;
      if(response.status===401){account.expire();setError('Sign in again to send your suggestion.');return}
      if(response.status===400){setError('Check the guide name, state and optional details, then try again.');return}
      if(response.status===403){setError('This account cannot submit a suggestion.');return}
      if(response.status===429){setError('Too many submissions. Your draft is saved here. Try again later.');return}
      if(response.status===409){
        const next={...sent,requestId:crypto.randomUUID(),savedAt:Date.now()};
        activeDraft.current=next;setDraft(next);saveDraft(draftKey,next);
        setError('Your draft has changed. Check the details and submit again.');return;
      }
      if(!response.ok)throw new Error();
      const result=await response.json();
      if(!account.current())return;
      if(typeof result?.id!=='string'||!result.id||result.status!=='pending')throw new Error();
      clearDraft(draftKey,sent.requestId);activeDraft.current=null;setDraft(null);setPending(true);
    }catch{setError('We couldn’t confirm your submission. Your draft is here to retry.')}
    finally{submitting.current=false;setBusy(false)}
  }

  if(pending)return <section aria-live="polite">
    <h2>Suggestion pending</h2>
    <p>A moderator will check the details before deciding whether to add a listing. Your suggestion is private.</p>
    <Link href="/guides">Back to guide search</Link>
  </section>;
  if(!draft)return <p role="status">Loading your suggestion…</p>;
  const search=new URLSearchParams();
  if(draft.name.trim())search.set('q',draft.name.trim());
  if(draft.state)search.set('state',draft.state==='OR'?'Oregon':'Washington');
  return <>
    {session==='out'&&<p>Sign in before entering details. Signing in clears unsigned edits on this device.</p>}
    <form className="launch-form" onSubmit={submit}>
      <label>Guide or business name<input required type="text" value={draft.name} disabled={busy}
        onChange={event=>edit({name:event.target.value})}/></label>
      <div><label htmlFor="suggestion-state">State</label>
      <select id="suggestion-state" required value={draft.state} disabled={busy} onChange={event=>edit({state:event.target.value as StateCode})}>
        <option value="">Choose a state</option><option value="OR">Oregon</option><option value="WA">Washington</option>
      </select></div>
      <label>Town or area (optional)<input type="text" value={draft.area} disabled={busy}
        onChange={event=>edit({area:event.target.value})}/></label>
      <label>Public website (optional)<input type="text" inputMode="url" placeholder="example.com" autoCapitalize="none" spellCheck={false}
        value={draft.website} disabled={busy} onChange={event=>edit({website:event.target.value})}/></label>
      <p><Link href={'/guides'+(search.size?'?'+search.toString():'')}>Check existing listings</Link></p>
      {error&&<p role="alert">{error}</p>}
      {session==='in'&&<button type="submit" disabled={busy}>{busy?'Sending…':'Send suggestion'}</button>}
    </form>
    {session==='out'&&<section>
      <h2>Sign in to send your suggestion</h2>
      <AuthPanel emailOnly authCheck returnPath="/suggest-guide"/>
    </section>}
  </>;
}
