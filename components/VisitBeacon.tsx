'use client';

import {useEffect} from 'react';
import {usePathname} from 'next/navigation';
import {beaconStep,flushPending,localDay} from '@/lib/site-visits.mjs';

type Visit={p:string;v:0|1;n:number};
function send(body:Visit,unloading:boolean){
  const data=JSON.stringify(body);
  if(unloading&&typeof navigator.sendBeacon==='function'){navigator.sendBeacon('/api/visit',new Blob([data],{type:'application/json'}));return}
  void fetch('/api/visit',{method:'POST',keepalive:true,credentials:'omit',cache:'no-store',headers:{'content-type':'application/json'},body:data}).catch(()=>{});
}

/** Patch 49: one visit per tab session per day (sessionStorage flag, no cookie), never on /admin or /api. It can never break a page. */
export default function VisitBeacon(){
  const path=usePathname();
  useEffect(()=>{
    try{
      if(navigator.webdriver)return;
      const visit=beaconStep(window.sessionStorage,path,localDay()) as Visit|null;
      if(visit)send(visit,false);
    }catch{/* storage blocked or offline: nothing is counted */}
  },[path]);
  useEffect(()=>{
    function hidden(){
      if(document.visibilityState!=='hidden')return;
      try{const pages=flushPending(window.sessionStorage) as Visit|null;if(pages)send(pages,true)}catch{/* nothing counted */}
    }
    document.addEventListener('visibilitychange',hidden);
    return()=>document.removeEventListener('visibilitychange',hidden);
  },[]);
  return null;
}
