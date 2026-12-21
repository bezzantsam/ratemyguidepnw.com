import {guideEnrichmentFor,listingDetailsFor} from '@/lib/guide-enrichment';
import {namedWaterById} from '@/lib/trip-features/waters.mjs';
import {oregonGuides} from '@/lib/registry';
import {guideTagsFor} from '@/lib/directory-guide-tags';
import {attributesFor} from '@/lib/guide-attributes-server';
import {getDirectoryEntry} from '@/lib/directory';
import {publicPageClaimsNote,publicPageMonths} from '@/lib/directory-query';

const sourceLabels={
 operator_site:'Operator website',
 third_party_directory:'Public third-party directory',
} as const;

export function ListedTripSummary({listing}:{listing:NonNullable<ReturnType<typeof listingDetailsFor>>}) {
 const trips=listing.trips;
 const firstTimers=trips.some(({facts})=>facts.beginnerFriendly);
 const boatComfort=trips.flatMap(({facts})=>facts.boatGearIds?.map(id=>id==='heated-boat'?'heated':'covered').join(' and ')??[]);
 const waters=trips.flatMap(({facts})=>(facts.waters??[]).flatMap(id=>namedWaterById(id)?.name??[]));
 const ports=trips.flatMap(({facts})=>facts.departurePorts??[]);
 return <>
   {firstTimers&&<p>Good for first-timers</p>}
   {boatComfort.length>0&&<p><strong>Boat</strong> · {[...new Set(boatComfort)].join(' / ')}</p>}
   {waters.length>0&&<p><strong>Fishing waters</strong> · {[...new Set(waters)].join(' · ')}</p>}
   {ports.length>0&&<p><strong>Departure ports</strong> · {[...new Set(ports)].join(' · ')}</p>}
 </>;
}

/** Informational source references, never an official license or identity check. */
export default function GuideEnrichmentPanel({registration}:{registration:string}){
 const enrichment=guideEnrichmentFor(registration);
 const facts=attributesFor(registration);
 const attributes=facts.filter(item=>item.evidence_scope!=='participant_reports');
 const hasAdvertisedTrip=attributes.some(item=>item.kind==='species'||item.kind==='method'||item.kind==='trip_type');
 const reports=facts.filter(item=>item.evidence_scope==='participant_reports');
 const registered=oregonGuides.find(guide=>guide.registration===registration);
 const listing=registered&&listingDetailsFor(registered);
 const fishingTags=registered?guideTagsFor({id:registration,name:registered.name,business:registered.business})
   .filter(item=>item.kind==='species'||item.kind==='method'):[];
 const hasSources=!!(enrichment?.advertisedWaters.length||enrichment?.sourceLinks?.length||facts.length);
 // Unverified claims read from a public page; only the values no editorial source already gives.
 const claims=getDirectoryEntry(registration)?.publicPageClaims;

 return <>
  {listing&&<section className="section card" aria-labelledby="listing-trip-details">
   <h2 id="listing-trip-details">Trip details</h2>
   <ListedTripSummary listing={listing}/>
  </section>}
  {fishingTags.length>0&&<section className="section card" aria-labelledby="guide-fishing-title">
   <h2 id="guide-fishing-title">Fishing</h2>
   <p>{fishingTags.map(tag=>tag.value).join(' · ')}</p>
  </section>}
  {hasSources&&<section className="section card guide-enrichment" aria-labelledby="guide-enrichment-title">
   <h2 id="guide-enrichment-title">{hasAdvertisedTrip ? 'Advertised trips and sources' : reports.length ? 'Trip evidence and sources' : enrichment?.advertisedWaters.length ? 'Publicly advertised fishing waters' : 'Public business sources'}</h2>
   {!!enrichment?.searchAliases.length&&<p><strong>Other public search names:</strong> {enrichment?.searchAliases.join(' · ')}</p>}
   <ul className="guide-enrichment-waters">
     {enrichment?.advertisedWaters.map(water=>
       <li key={water.name}>
         <strong>{water.name}</strong>
         {' · '}{sourceLabels[water.sourceType]} {water.observedOn && `· Observed ${water.observedOn}`}
       </li>
     )}
   </ul>
   {enrichment?.sourceLinks?.length ? <div>
     <h3>Business and operating-name sources</h3>
     <ul>{enrichment.sourceLinks.map((source,index)=><li key={index}>
       {source.label}
       {' · '}{sourceLabels[source.sourceType]} · Observed {source.observedOn}
     </li>)}</ul>
     <p className="muted">A commercial roster listing reports an affiliation; it does not verify credentials or guarantee the listing is current.</p>
   </div> : null}
   {attributes.length>0&&<div>
     {attributes.some(item=>new URL(item.source.url).hostname==='fixture.invalid')&&<p>Synthetic test fixture — not a real offering.</p>}
     <ul>{attributes.map((item,index)=><li key={`${item.guide_id}-${item.kind}-${item.value}-${index}`}>
       <strong>{item.value}</strong> · {item.source.source_type==='operator_site'?'Listed by the operator':'Directory source'}
       {item.supporting_sources?.map((source,index)=>source.trip_label&&<span key={index}> · {source.trip_label}</span>)}
       {item.offering_scope==='operator_business'&&<span> · Operator team trip. Ask who will guide.</span>}
       {item.location&&<span> · {item.location.city}, {item.location.state}</span>}
       {item.fishery_jurisdiction&&!item.location&&<span> · Fishery: {item.fishery_jurisdiction==='WA'?'Washington':'Oregon'}</span>}
       {item.trip_note&&<span> · {item.trip_note}</span>}
       {item.relationship&&<span> · Source explicitly connects: {[item.relationship.species,item.relationship.method,item.relationship.waterway].filter(Boolean).join(' · ')}</span>}
     </li>)}</ul>
   </div>}
   {reports.length>0&&<div>
     <h3>Participant reports</h3>
     <ul>{reports.map((item,index)=><li key={index}>
       <strong>{item.value}</strong> · {item.trip_note}
       {/^https:\/\/www\.youtube\.com\/watch\?v=[\w-]{11}$/.test(item.source.url)&&
         <> · <a href={item.source.url} target="_blank" rel="noopener noreferrer">Participant video ↗</a></>}
     </li>)}</ul>
     <p className="muted">Participant reports describe past trips. Ask the operator about current offerings.</p>
   </div>}
   {(hasAdvertisedTrip||reports.length>0)&&<p className="muted">Confirm trip availability with the operator. Sources describe individual offerings and business names. Separate listings do not establish a combined trip or verify licensing.</p>}
 </section>}
  {claims&&<section className="section card" aria-labelledby="guide-public-page-claims-title">
   <h2 id="guide-public-page-claims-title">Advertised fishing, not verified</h2>
   {claims.species.length>0&&<p><strong>Species</strong> · {claims.species.join(' · ')}</p>}
   {claims.waters.length>0&&<p><strong>Waters</strong> · {claims.waters.join(' · ')}</p>}
   {claims.methods.length>0&&<p><strong>Methods</strong> · {claims.methods.join(' · ')}</p>}
   {claims.seasons&&<p><strong>Months advertised</strong> · {claims.seasons.map(row=>row.species+': '+publicPageMonths(row.months)).join(' · ')}</p>}
   <p className="muted">{publicPageClaimsNote(claims)}</p>
  </section>}
 </>;
}
