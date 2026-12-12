'use client';

import {useEffect,useState} from 'react';
import {amenitySummary,type Amenities,type AmenityListing} from '@/lib/guide-amenities/schema.mjs';
import {fetchPublicAmenities,type AmenitiesSource} from './launch/guide-amenities-client';

/**
 * Pure view of a published checklist: answered items only, one compact line per group, attributed to the captain.
 * listing: what the page already shows; the captain's business name / website appear only where they differ.
 */
export function GuideAmenitiesSummary({amenities,listing}:{amenities:Amenities;listing?:AmenityListing}) {
  const {groups,note,business}=amenitySummary(amenities,listing);
  if(!groups.length&&!note&&!business)return null;
  return <section className="guide-amenities" aria-labelledby="guide-amenities-heading">
    <h2 id="guide-amenities-heading">From the captain</h2>
    {business&&<p><strong>Business</strong> · {[business.name,business.legalName].filter(Boolean).join(' · ')}
      {business.website&&<>{business.name||business.legalName?' · ':''}<a href={business.website} rel="nofollow ugc noopener noreferrer" target="_blank">
        {business.website.replace(/^https:\/\/(www\.)?/,'').replace(/\/$/,'')}</a></>}</p>}
    {groups.map(group=><p key={group.id}><strong>{group.label}</strong> · {group.items.join(' · ')}</p>)}
    {note&&<p>“{note}”</p>}
    <p className="muted">Described by the captain who claimed this listing. Not checked by Rate Your Guide.</p>
  </section>;
}

export default function GuideAmenitiesLine({jurisdiction,sourceId,listing}:AmenitiesSource&{listing?:AmenityListing}) {
  const [amenities,setAmenities]=useState<Amenities|null>(null);
  useEffect(()=>{
    const controller=new AbortController();
    setAmenities(null);
    fetchPublicAmenities({jurisdiction,sourceId},controller.signal).then(setAmenities).catch(()=>{});
    return()=>controller.abort();
  },[jurisdiction,sourceId]);
  return amenities?<GuideAmenitiesSummary amenities={amenities} listing={listing}/>:null;
}
