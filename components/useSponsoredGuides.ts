'use client';
import {useEffect,useState} from 'react';
import type {DirectoryEntry} from '@/lib/directory';

const empty=new Set<string>();

/** Request eligibility for matching public profiles only. A new search starts in ordinary order. */
export function useSponsoredGuides(enabled:boolean, matches:DirectoryEntry[]) {
  const [result,setResult]=useState<{matches:DirectoryEntry[];ids:Set<string>}|null>(null);
  useEffect(()=>{
    if(!enabled||!matches.length)return;
    let active:AbortController|undefined;
    const ids=matches.filter(entry=>!entry.communityListing).map(entry=>entry.id);
    async function refresh(){
      active?.abort();
      const controller=new AbortController();
      active=controller;
      try {
        const sponsored=new Set<string>();
        let offset=0;
        async function readBatches(){
          while(offset<ids.length){
            const batch=ids.slice(offset,offset+100);
            offset+=100;
            const params=new URLSearchParams(batch.map(id=>['id',id]));
            const response=await fetch('/api/guide-premium/placements?'+params,{cache:'no-store',credentials:'same-origin',redirect:'error',signal:controller.signal});
            if(!response.ok)throw new Error('Placement unavailable');
            const payload=await response.json();
            if(!Array.isArray(payload?.ids)||payload.ids.some((id:unknown)=>typeof id!=='string'||!batch.includes(id)))throw new Error('Invalid placement');
            for(const id of payload.ids)sponsored.add(id);
          }
        }
        await Promise.all([readBatches(),readBatches()]);
        if(!controller.signal.aborted)setResult({matches,ids:sponsored});
      }catch{
        if(!controller.signal.aborted){controller.abort();setResult(null);}
      }
    }
    const restore=()=>{if(document.visibilityState==='visible')void refresh();};
    const timeout=window.setTimeout(refresh,160);
    const interval=window.setInterval(restore,60_000);
    window.addEventListener('pageshow',restore);
    document.addEventListener('visibilitychange',restore);
    return ()=>{
      active?.abort();
      window.clearTimeout(timeout);
      window.clearInterval(interval);
      window.removeEventListener('pageshow',restore);
      document.removeEventListener('visibilitychange',restore);
    };
  },[enabled,matches]);
  return enabled&&result?.matches===matches?result.ids:empty;
}
