'use client';

import {useEffect,useState} from 'react';
import AuthPanel from '@/components/AuthPanel';
import type {createLaunchClient,GuideSource,HelpfulVote} from '@/lib/launch-client';

type Api=ReturnType<typeof createLaunchClient>;

function HelpfulButton({vote,account,profilePath,save}:{vote:HelpfulVote;account:string|null;profilePath:string;save:(helpful:boolean)=>Promise<void>}) {
  const [busy,setBusy]=useState(false),[error,setError]=useState(false),[signIn,setSignIn]=useState(false);
  async function press(){
    if(!account){
      window.history.replaceState(window.history.state,'',profilePath+'#review-'+vote.id);
      setSignIn(open=>!open);
      return;
    }
    setBusy(true);setError(false);
    try{await save(!vote.voted)}catch{setError(true)}finally{setBusy(false)}
  }
  const label=`Helpful (${vote.count})`;
  return <div className="review-helpful">
    <button type="button" disabled={busy||vote.own} aria-pressed={vote.voted}
      title={vote.own?'This is your review':vote.voted?'Remove your helpful vote':'Mark this review helpful'} onClick={()=>void press()}>
      <span aria-hidden="true">👍</span> {label}
    </button>
    {signIn&&!account&&<div><p>Sign in to mark this review helpful.</p><AuthPanel profilePath={profilePath}/></div>}
    {error&&<small role="status">Couldn’t save your vote. Tap Helpful to retry.</small>}
  </div>;
}

// Fetch once for the visible reviews, including a shared review outside the first page.
export function useHelpfulVotes(source:GuideSource,api:Api,account:string|null,ready:boolean,ids:string[],profilePath:string){
  const list=[...new Set(ids)].sort().join(',');
  const key=JSON.stringify([source.jurisdiction,source.sourceId,account,list]);
  const [page,setPage]=useState<{key:string;votes:HelpfulVote[]}|null>(null);
  const [failed,setFailed]=useState(''),[attempt,retry]=useState(0);
  useEffect(()=>{
    if(!ready||!list)return;
    const controller=new AbortController();
    setFailed('');
    void api.helpfulVotes(source,list.split(','),!!account,controller.signal).then(votes=>{
      if(!controller.signal.aborted)setPage({key,votes});
    }).catch(()=>{if(!controller.signal.aborted)setFailed(key)});
    return ()=>controller.abort();
  },[api,source,list,key,ready,account,attempt]);
  function button(id:string){
    const vote=ready&&page?.key===key?page.votes.find(row=>row.id===id):undefined;
    if(!vote)return null;
    return <HelpfulButton key={key+id} vote={vote} account={account} profilePath={profilePath} save={async helpful=>{
      const row=await api.setHelpfulVote(source,id,helpful);
      setPage(current=>current?.key===key?{key,votes:current.votes.map(item=>item.id===id?row:item)}:current);
    }}/>;
  }
  return {button,retry:ready&&failed===key?<button type="button" className="guide-retry" onClick={()=>retry(n=>n+1)}>Retry helpful counts</button>:null};
}
