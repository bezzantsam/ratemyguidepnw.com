'use client';
import DirectoryPager from './DirectoryPager';
import {useRef as usePagerRef} from 'react';
import Link from 'next/link';
import {useMemo,useState} from 'react';

type Listing={name:string;business:string|null;href:string;area:string;label:string;source:string};

export default function WashingtonSearch({guides}:{guides:Listing[]}){
 const listRef=usePagerRef<HTMLDivElement>(null);
 const [query,setQuery]=useState('');
 const [page,setPage]=useState(1);
 const size=30;
 const sorted=useMemo(()=>{
  const term=query.trim().toLocaleLowerCase();
  return guides.filter(guide=>[guide.name,guide.business,guide.area,guide.source].join(' ').toLocaleLowerCase().includes(term))
   .sort((a,b)=>a.name.localeCompare(b.name,'en',{sensitivity:'base'})||a.href.localeCompare(b.href));
 },[guides,query]);
 const pages=Math.max(1,Math.ceil(sorted.length/size)),current=Math.min(page,pages);
 return <section className="directory-panel">
  <h2>Find a Washington captain</h2>
  <div className="searchbar"><label>Search by captain, business or area
   <input type="search" value={query} onChange={event=>{setQuery(event.target.value);setPage(1)}} placeholder="Search Washington fishing guides"/>
  </label></div>
  <div className="results-heading" role="status"><strong>{sorted.length} listings</strong><span>Sorted by name A–Z · Page {current} of {pages}</span></div>
  <div ref={listRef} className="guide-results">{sorted.slice((current-1)*size,current*size).map(guide=>
   <Link className="guide-result surface-glow-subtle" href={guide.href} key={guide.href}>
    <div className="guide-result-body">
     <div className="guide-result-top"><h3>{guide.name}</h3><span className="listing-chip">{guide.label}</span></div>
     <p className="outfit-name">{guide.business||'Fishing guide'}</p>
     {guide.area&&<p className="guide-meta">{guide.area}</p>}
    </div>
    <span className="result-chevron" aria-hidden="true">›</span>
   </Link>
  )}</div>
  {sorted.length===0&&<p className="empty-results">No matching guides.</p>}
  <DirectoryPager page={current} pages={pages} listRef={listRef} onPageChange={setPage}/>
 </section>;
}
