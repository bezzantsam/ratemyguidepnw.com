'use client';
// Patch 43: "Preview site" for the admin (website requests, claim cards with no website): open the guide's website preview,
// or copy its full address to send to the guide.
import {useState} from 'react';
import {PUBLIC_ORIGIN} from '@/lib/canonical-share';

export const previewSiteUrl=(path:string)=>PUBLIC_ORIGIN+path;

export default function PreviewSiteLink({href}:{href:string}) {
  const [copied,setCopied]=useState<'yes'|'no'|null>(null);
  return <span className="admin-preview-site">
    <a href={href} target="_blank" rel="noopener noreferrer">Preview site<span className="sr-only"> (opens in a new tab)</span></a>{' '}
    <button type="button" className="admin-quiet" onClick={()=>{
      const write=navigator.clipboard?.writeText(previewSiteUrl(href));
      if(!write){setCopied('no');return;}
      write.then(()=>setCopied('yes'),()=>setCopied('no'));
    }}>Copy preview link</button>
    {copied&&<span role="status">{copied==='yes'?' Copied.':` Copy this link: ${previewSiteUrl(href)}`}</span>}
  </span>;
}
