import {oregonGuides,guideSlug} from './registry';
import {washingtonGuides} from './washington';
import {washingtonRecordForOregon} from './washington';
import {advertisedWaterwayNames,guideSearchTerms,listingDetailsFor,type EditorialListingFacts} from './guide-enrichment';
import {attributesFor} from './guide-attributes-server';
import type {EvidenceAttribute} from './guide-attributes';
import type {CaptainTrip} from './public-captain-trips';
import {guideTagsFor} from './directory-guide-tags';
import {publicPageClaimsFor,type PublicPageClaims} from './guide-public-page-claims';

/** Public search facts for one trip, scoped to the jurisdiction where it was fished. */
export type DirectoryBoat = {make:string; model?:string};
export type DirectoryTackle = {brand:string; model?:string};

export type AnglerTrip = {
  jurisdiction:'OR'|'WA';
  species:string[];
  waters:string[];
  ports?:{state:'OR'|'WA';name:string}[];
  methodIds:string[];
  gearIds:string[];
  boat?:DirectoryBoat;
  boatLengthFt?:number;
  beginnerFriendly?:boolean;
  onboardRestroom?:boolean;
  electronicsIds?:string[];
  rods?:DirectoryTackle[];
  reels?:DirectoryTackle[];
  months:number[];
};

export type DirectoryEntry={
  id:string;
  name:string;
  business:string|null;
  states:('Oregon'|'Washington')[];
  /** States with trips advertised by the operator on its own website. */
  operatingStates?:('Oregon'|'Washington')[];
  /** Source-imported broad registration zones, NOT verified launch locations. */
  areas:string[];
  /** Independently displayed category: operating waters named in public sources. */
  advertisedWaters:string[];
  /** Search terms from attributed sources, including editorial input; NOT legal identity verification. */
  searchAliases:string[];
  businessSearchKeywords?:{value:string;variants?:string[]}[];
  fishingTags?:string[];
  advertisedSpecies?:string[];
  advertisedMethods?:string[];
  advertisedTrips?:string[];
  businessAdvertisedOfferings?:string[];
  locatedOfferings?:(NonNullable<EvidenceAttribute['location']>&Pick<EvidenceAttribute,'value'|'kind'|'relationship'>)[];
  fisheryOfferings?:(Pick<EvidenceAttribute,'value'|'kind'|'relationship'>&Partial<NonNullable<EvidenceAttribute['location']>>)[];
  captainTrips?:CaptainTrip[];
  /** Approved captain search rows. An empty projection supersedes older full offerings. */
  captainEvidence?:AnglerTrip[];
  anglerTrips?:AnglerTrip[];
  editorialFacts?:readonly EditorialListingFacts[];
  /**
   * Unverified claims read from a public page, limited to values no editorial source already gives.
   * They are also merged into advertisedSpecies, advertisedMethods and advertisedWaters so the existing
   * filters find them. NOT approved evidence, a licence check, an endorsement or a captain's statement:
   * every surface must label them (publicPageClaimsLabel in directory-query).
   */
  publicPageClaims?:PublicPageClaims;
  communityListing?:boolean;
  testFixture?:boolean;
  /** Separate people associated with saltwater trips; never captain identity aliases. */
  href:string;
  source:string;
};

function discovery(id:string){
 const attributes=attributesFor(id).filter(item=>item.evidence_scope!=='participant_reports');
 const businessAdvertisedOfferings=[...new Set(attributes.filter(x=>x.offering_scope==='operator_business').map(x=>x.value))];
 const fisheryOfferings=attributes.filter(x=>x.kind==='species'||x.kind==='method'||x.kind==='trip_type').map(x=>({
  ...x.location,state:x.location?.state??x.fishery_jurisdiction,value:x.value,kind:x.kind,relationship:x.relationship,
 }));
 const operatingStates=new Set<'Oregon'|'Washington'>();
 for(const item of attributes){
  if(item.evidence_scope!=='operator_advertises'||item.source.source_type!=='operator_site')continue;
  const region=item.location?.state??item.fishery_jurisdiction;
  if(region==='OR')operatingStates.add('Oregon');
  if(region==='WA')operatingStates.add('Washington');
 }
 const locatedOfferings=attributes.flatMap(x=>x.location?[{...x.location,value:x.value,kind:x.kind,relationship:x.relationship}]:[]);
 return {
  advertisedSpecies:[...new Set(attributes.flatMap(x=>[...(x.kind==='species'?[x.value]:[]),...(x.relationship?.species?[x.relationship.species]:[])]))],
  advertisedMethods:[...new Set(attributes.flatMap(x=>[...(x.kind==='method'?[x.value]:[]),...(x.relationship?.method?[x.relationship.method]:[])]))],
  linkedWaters:attributes.flatMap(x=>x.relationship?.waterway?[x.relationship.waterway]:[]),
  advertisedTrips:attributes.filter(x=>x.kind==='trip_type').map(x=>x.value),
  ...(businessAdvertisedOfferings.length ? {businessAdvertisedOfferings} : {}),
  ...(locatedOfferings.length ? {locatedOfferings} : {}),
  ...(fisheryOfferings.length ? {fisheryOfferings} : {}),
  ...(operatingStates.size ? {operatingStates:[...operatingStates]} : {}),
  sourceNames:attributes.filter(x=>x.kind==='person_name'||x.kind==='business_name').map(x=>x.value),
  testFixture:attributes.some(x=>new URL(x.source.url).hostname==='fixture.invalid'),
 };
}
/** Editorial data wins: a claim is kept only where no editorial source already lists the same value. */
function unverifiedClaims(guide:{id:string;name:string;business:string|null},editorial:{species:string[];methods:string[];waters:string[]}):PublicPageClaims|undefined{
 const claims=publicPageClaimsFor(guide);
 if(!claims)return undefined;
 const species=claims.species.filter(value=>!editorial.species.includes(value));
 const methods=claims.methods.filter(value=>!editorial.methods.includes(value));
 const waters=claims.waters.filter(value=>!editorial.waters.includes(value));
 if(!species.length&&!methods.length&&!waters.length)return undefined;
 const seasons=claims.seasons?.filter(row=>species.includes(row.species));
 return {sourceKind:claims.sourceKind,observedOn:claims.observedOn,species,waters,methods,...(seasons?.length?{seasons}:{})};
}
export const directoryEntries:DirectoryEntry[]=[
 ...oregonGuides.map(g=>{
  const tags=guideTagsFor({id:g.registration,name:g.name,business:g.business});
  const aliases=tags.filter(tag=>tag.kind==='search_alias').map(tag=>tag.value);
  const businessKeywords=tags.filter(tag=>tag.kind==='business_search_keyword').map(tag=>({
   value:tag.value,...(tag.search_variants?{variants:tag.search_variants}:{}),
  }));
  const fishingTags=tags.filter(tag=>tag.kind==='species'||tag.kind==='method').map(tag=>tag.value);
  const sourced=discovery(g.registration);
  const editorialFacts=listingDetailsFor(g)?.trips.map(trip=>trip.facts);
  const editorial={
   species:[...new Set([...sourced.advertisedSpecies,...tags.filter(x=>x.kind==='species').map(x=>x.value)])],
   methods:[...new Set([...sourced.advertisedMethods,...tags.filter(x=>x.kind==='method').map(x=>x.value)])],
   waters:[...new Set([...advertisedWaterwayNames(g.registration),...sourced.linkedWaters])],
  };
  const claims=unverifiedClaims({id:g.registration,name:g.name,business:g.business},editorial);
  return ({
   id:g.registration,name:g.publicName ?? g.name,business:g.business,
   states:(washingtonRecordForOregon(g.registration)?['Oregon','Washington']:['Oregon']) as ('Oregon'|'Washington')[],
   areas:g.areas,
   ...(editorialFacts?{editorialFacts}:{}),
   advertisedWaters:[...editorial.waters,...(claims?.waters??[])],
   ...sourced,
   advertisedSpecies:[...editorial.species,...(claims?.species??[])],
   advertisedMethods:[...editorial.methods,...(claims?.methods??[])],
   ...(fishingTags.length?{fishingTags}:{}),
   searchAliases:[...guideSearchTerms(g.registration),...sourced.sourceNames,...aliases],
   ...(businessKeywords.length?{businessSearchKeywords:businessKeywords}:{}),
   ...(claims?{publicPageClaims:claims}:{}),
   href:'/guides/'+guideSlug(g),source:'Oregon registry',
 })}),
 ...washingtonGuides.map(g=>{
  const sourced=discovery(g.id);
  const editorial={species:sourced.advertisedSpecies,methods:sourced.advertisedMethods,
   waters:[...new Set([...advertisedWaterwayNames(g.id),...sourced.linkedWaters])]};
  const claims=unverifiedClaims({id:g.id,name:g.name,business:g.business},editorial);
  return ({
   id:g.id,name:g.name,business:g.business,
   states:['Washington'] as ('Oregon'|'Washington')[],
   areas:g.notes?[g.notes]:[],advertisedWaters:[...editorial.waters,...(claims?.waters??[])],...sourced,
   ...(claims?{advertisedSpecies:[...editorial.species,...claims.species],advertisedMethods:[...editorial.methods,...claims.methods],publicPageClaims:claims}:{}),
   searchAliases:[...guideSearchTerms(g.id),...sourced.sourceNames],
   href:'/washington/'+g.id,source:g.source,
 })})
];

export function getDirectoryEntry(id:string){return directoryEntries.find(g=>g.id===id)}
