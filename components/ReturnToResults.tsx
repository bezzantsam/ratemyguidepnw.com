'use client';
import Link from 'next/link';
import {useEffect,useState} from 'react';
import {reviewSearchReturn} from '@/lib/review-search-return';
export default function ReturnToResults({fallback='/guides'}:{fallback?:'/guides'|'/'}){
 const [target,setTarget]=useState({href:fallback as string, reviewIntent:false});
 useEffect(()=>{
  function readReturn(){
   const search=window.location.search;
   setTarget({href:reviewSearchReturn(search)??fallback,reviewIntent:new URLSearchParams(search).get('intent')==='review'});
  }
  readReturn();
  window.addEventListener('hashchange',readReturn);
  return()=>window.removeEventListener('hashchange',readReturn);
 },[fallback]);
 const {href,reviewIntent}=target;
 // Patch 52: the home search is the rating search (the separate rating finder page is gone).
 const reviewSearch=reviewIntent&&(href==='/'||href.startsWith('/?'));
 return <Link href={href}>{reviewSearch?'← Back to rating search':'← Search guides'}</Link>;
}
