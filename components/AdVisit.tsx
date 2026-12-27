'use client';

import {useEffect} from 'react';
import {adArrival} from '@/lib/website-plans/ad.mjs';
import {countOffer} from './offerCount';

/** Patch 73: counts a visit that came from the paid ad, once per tab. It can never break the page. */
export default function AdVisit(){
  useEffect(()=>{
    try{if(adArrival(window.sessionStorage,window.location.search))countOffer('ad')}catch{/* storage blocked: not counted */}
  },[]);
  return null;
}
