'use client';

import Link from 'next/link';
import type {ReactNode} from 'react';
import {WEBSITE_OFFER_PATH} from '@/lib/website-plans/clicks.mjs';

export type OfferPlacement='header'|'home'|'for-guides'|'claim';

function count(from:OfferPlacement){
  try{
    if(navigator.webdriver)return;
    const data=JSON.stringify({from});
    if(typeof navigator.sendBeacon==='function'&&navigator.sendBeacon('/api/website-offer-click',new Blob([data],{type:'application/json'})))return;
    void fetch('/api/website-offer-click',{method:'POST',keepalive:true,credentials:'omit',cache:'no-store',
      headers:{'content-type':'application/json'},body:data}).catch(()=>{});
  }catch{/* A click that cannot be counted still opens the page. */}
}

/** Patch 71: a link to the website offer that counts its own placement. Opening it in a new tab (middle click) counts too. */
export default function WebsiteOfferLink({from,className,children}:{from:OfferPlacement;className?:string;children:ReactNode}){
  return <Link href={WEBSITE_OFFER_PATH} className={className} prefetch={false}
    onClick={()=>count(from)} onAuxClick={event=>{if(event.button===1)count(from)}}>{children}</Link>;
}
