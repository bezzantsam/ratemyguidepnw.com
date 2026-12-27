'use client';

import Link from 'next/link';
import type {ReactNode} from 'react';
import {WEBSITE_OFFER_PATH} from '@/lib/website-plans/clicks.mjs';
import {countOffer,type OfferPlacement} from './offerCount';

/** Patch 71: a link to the website offer that counts its own placement. Opening it in a new tab (middle click) counts too. */
export default function WebsiteOfferLink({from,className,children}:{from:OfferPlacement;className?:string;children:ReactNode}){
  return <Link href={WEBSITE_OFFER_PATH} className={className} prefetch={false}
    onClick={()=>countOffer(from)} onAuxClick={event=>{if(event.button===1)countOffer(from)}}>{children}</Link>;
}
