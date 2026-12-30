'use client';
import DirectoryPager from './DirectoryPager';
import Link from 'next/link';
import {usePathname} from 'next/navigation';
import {useEffect,useId,useMemo,useRef,useState} from 'react';
import {DEFAULT_DIRECTORY_STATE,DIRECTORY_PAGE_SIZE,directoryUrl,parseDirectoryState,type DirectoryState} from '@/lib/directory-url';
import type {AnglerTrip,DirectoryEntry} from '@/lib/directory';
import {charterDeparturePorts,directoryDeparturePorts,editorialLocationFacets,matchingEditorialFacts,matchingPublicPageSeasons,publicPageClaimsLabel,publicPageMonths,anglerTripFacets,applyDirectoryWaterQuery,captainEvidenceFacets,captainTripFacets,directoryEntryInState,directoryMethodLabel,directoryFisheryFacets,directoryMethodGroups,directorySpeciesLabels,directorySpeciesMenu,filterDirectoryEntries,sponsoredSearchCandidates,orderSponsoredMatches,guideSearchScore,directoryBoatLength,directoryBoatMakes,directoryBoatSelection,hasDirectoryTripFilters,directoryElectronicsCategories,directoryGearOption,directoryGearOptions,directoryMethodSummary,directoryTripSummary,locatedGuidePorts,matchingAnglerTrips,matchingCaptainEvidence,matchingCaptainTrips} from '@/lib/directory-query';
import {charterPorts,charterSummary,filterCharterOfferings,type CharterOffering} from '@/lib/charter-offerings';
import {PUBLIC_ORIGIN} from '@/lib/canonical-share';
import {captainTripKey,captainTripMonths} from '@/lib/public-captain-trips';
import {fetchPublicGuideRatings,guideRatingKey,subscribeToGuideRatingChanges,type GuideRatingSummary} from '@/lib/public-guide-ratings';
import {fetchPublicSearchContributions,type PublicSearchContributions} from '@/lib/public-search-contributions';
import {fishingGearGroups,projectFishingOptionIds} from '@/lib/captain-fishing/catalog.mjs';
import {suggestedTripGear} from '@/lib/trip-features/context-options.mjs';
import {getMarineElectronicsProduct} from '@/lib/trip-features/marine-electronics.mjs';
import {speciesChoiceLabel} from '@/lib/trip-features/catalog.mjs';
import {fishingPlaceById,fishingRegions,namedWaters,sharedWaterName,sharedWaterNames,type FishingPlace} from '@/lib/trip-features/waters.mjs';
import {directoryCardListing,scopedCardSummaries} from './directoryCardDetails';
import DirectoryElectronicsFilters from './DirectoryElectronicsFilters';
import DirectoryTackleFilters from './DirectoryTackleFilters';
import DirectoryEmptyState from './DirectoryEmptyState';
import {useSponsoredGuides} from './useSponsoredGuides';
import useSuggestedListings from './useSuggestedListings';
import GuideSearchRating from './GuideSearchRating';
import MissingGuideLink from './MissingGuideLink';
import shortcutStyles from './DirectoryTripShortcuts.module.css';
import browseStyles from './DirectoryBrowse.module.css';

const noCharters: CharterOffering[] = [];
const noEvidence: AnglerTrip[] = [];
const guideSource=({id,href}:DirectoryEntry)=>({jurisdiction:href.startsWith('/washington/')?'WA' as const:'OR' as const,sourceId:id});
const stateName=(code:'OR'|'WA')=>code==='OR'?'Oregon':'Washington';

const tripShortcuts=['forward-facing-sonar','firstTimers','heated-boat'] as const;
const quickTripGear = ['trolling-rod-holders','offshore-outboard-bracket','marine-autopilot'];

type CardListing=ReturnType<typeof directoryCardListing>;
function tripEquipment(trips: Pick<AnglerTrip,'jurisdiction'|'gearIds'|'boat'|'boatLengthFt'|'beginnerFriendly'|'onboardRestroom'|'electronicsIds'|'rods'|'reels'>[],role:'captain'|'angler',categoryId:string|undefined,listing:CardListing): string[] {
 const summaries=trips.map(trip=>{
  const ids=new Set(projectFishingOptionIds(trip.gearIds,'gear'));
  const boat=trip.boat?[trip.boat.make,trip.boat.model].filter(Boolean).join(' '):'';
  const gear=directoryGearOptions.filter(option=>option.id!=='onboard-restroom'&&ids.has(option.id)&&!listing.hasGear(trip.jurisdiction,option.id)).map(option=>option.label).join(', ');
  const products=(trip.electronicsIds??[]).flatMap(id=>getMarineElectronicsProduct(id)??[]);
  const electronics=products.map(product=>product.brand+' '+product.model).join(', ');
  const capability=categoryId&&ids.has(categoryId)&&!products.some(product=>product.categoryId===categoryId)
   ?'Similar capability: '+(directoryElectronicsCategories.find(category=>category.id===categoryId)?.label??categoryId)+' · Exact model unreported':'';
  const length=trip.boatLengthFt===undefined?'':trip.boatLengthFt+' ft';
  const welcome=role==='captain'?'Welcomes first-timers':'Good for first-timers';
  const firstTimers=trip.beginnerFriendly===true?(listing.hasFirstTimers(trip.jurisdiction)?'':welcome):
   trip.beginnerFriendly===false?(role==='captain'?'Does not welcome first-timers':'Did not find it first-timer friendly'):
   length||electronics?'First-timer fit unknown':'';
  const tackle=(kind:'Rod'|'Reel',items:AnglerTrip['rods'])=>items?.map(({brand,model})=>kind+': '+brand+(model?' '+model:'')).join(', ');
  const restroom=trip.onboardRestroom===true?'Onboard toilet':trip.onboardRestroom===false?'No onboard toilet':'';
  const summary=[boat,length,gear,restroom,electronics,capability,tackle('Rod',trip.rods),tackle('Reel',trip.reels),firstTimers].filter(Boolean).join(' · ');
  return {jurisdiction:trip.jurisdiction,summary};
 });
 return scopedCardSummaries(summaries,3);
}

async function loadPublicProjection<T>(parent:AbortSignal,read:(signal:AbortSignal)=>Promise<T>):Promise<T>{
 const controller=new AbortController();
 const cancel=()=>controller.abort();
 parent.addEventListener('abort',cancel,{once:true});
 const timeout=window.setTimeout(cancel,20000);
 try{return await read(controller.signal);}
 finally{window.clearTimeout(timeout);parent.removeEventListener('abort',cancel);}
}

export default function UnifiedSearch({entries:sourceEntries,charters=noCharters,reviewEnabled=false,home=false,captainTripsEnabled=false,tripDiscoveryEnabled:showDiscovery=false,listingSuggestionsEnabled=false,sponsoredSearchEnabled=false}:{sponsoredSearchEnabled?:boolean;listingSuggestionsEnabled?:boolean;entries:DirectoryEntry[];charters?:CharterOffering[];reviewEnabled?:boolean;home?:boolean;captainTripsEnabled?:boolean;tripDiscoveryEnabled?:boolean}){
 const [selection,setSelection]=useState<DirectoryState>(DEFAULT_DIRECTORY_STATE);
 const gearInputId=useId();
 const linkedGear=directoryGearOption(selection.method);
 const pathname=usePathname();
 const searchPagePath=useRef(pathname);
 const tripControlsId=useId();
 const tripControlsRef=useRef<HTMLDivElement>(null);
 const [shortBrowse,setShortBrowse]=useState(false);
 const [tripControlsOpen,setTripControlsOpen]=useState(false);
 useEffect(()=>{
  const viewport=window.visualViewport;
  function resize(){
   const short=(viewport?.height??window.innerHeight)<640;
   if(short&&tripControlsRef.current?.contains(document.activeElement))setTripControlsOpen(true);
   setShortBrowse(short);
  }
  resize();
  viewport?.addEventListener('resize',resize);
  window.addEventListener('resize',resize);
  return ()=>{
   viewport?.removeEventListener('resize',resize);
   window.removeEventListener('resize',resize);
  };
 },[]);
 const readCaptainEvidence=showDiscovery&&captainTripsEnabled;
 const [reports,setReports]=useState<PublicSearchContributions|null>(null);
 const [captainReports,setCaptainReports]=useState<PublicSearchContributions|null>(null);
 useEffect(()=>{
  if(!showDiscovery)return;
  let active:AbortController|undefined;
  let pending=0;
  function refresh(){
   window.clearTimeout(pending);
   active?.abort();
   const controller=new AbortController();
   active=controller;
   if(readCaptainEvidence)void loadPublicProjection(controller.signal,signal=>fetchPublicSearchContributions(signal,'captain')).then(result=>{
    if(!controller.signal.aborted)setCaptainReports(result);
   });
   void loadPublicProjection(controller.signal,fetchPublicSearchContributions).then(result=>{
    if(!controller.signal.aborted)setReports(result);
   });
  }
  function schedule(){window.clearTimeout(pending);pending=window.setTimeout(refresh,120);}
  function restore(event:PageTransitionEvent){if(event.persisted)schedule();}
  refresh();
  const unsubscribe=subscribeToGuideRatingChanges(schedule);
  window.addEventListener('focus',schedule);
  window.addEventListener('pageshow',restore);
  window.addEventListener('popstate',schedule);
  return ()=>{
   active?.abort();window.clearTimeout(pending);unsubscribe();
   window.removeEventListener('focus',schedule);
   window.removeEventListener('pageshow',restore);
   window.removeEventListener('popstate',schedule);
  };
 },[readCaptainEvidence,showDiscovery]);
 const {listings:communityListings, unavailable:communityUnavailable}=useSuggestedListings(listingSuggestionsEnabled);
 const entries=useMemo(()=>{
  const all=communityListings.length?[...sourceEntries,...communityListings]:sourceEntries;
  if(!showDiscovery||!(reports||captainReports))return all;
  return all.map(entry=>{
   if(entry.communityListing)return entry;
   const key=captainTripKey(guideSource(entry));
   const anglerTrips=reports?(reports.byGuide.get(key)??noEvidence):undefined;
   const captainEvidence=readCaptainEvidence&&captainReports
    ?(captainReports.byGuide.get(key)??noEvidence):undefined;
   if(!anglerTrips&&!captainEvidence)return entry;
   return {...entry,...(anglerTrips?{anglerTrips}:{}),...(captainEvidence?{captainEvidence}:{})};
  });
 },[sourceEntries,communityListings,showDiscovery,reports,readCaptainEvidence,captainReports]);
 const projectionPending=(showDiscovery&&reports===null)||(readCaptainEvidence&&captainReports===null);
 const [selectionRestored,setSelectionRestored]=useState(false);
 const [copyStatus,setCopyStatus]=useState('');
 const [fallback,setFallback]=useState(false);
 const listRef=useRef<HTMLDivElement>(null);
 const resultsRef=useRef<HTMLDivElement>(null);
 const focusResults=useRef(false);
 const searchRef=useRef<HTMLInputElement>(null),areaRef=useRef<HTMLSelectElement>(null),waterRef=useRef<HTMLSelectElement>(null),speciesRef=useRef<HTMLSelectElement>(null),methodRef=useRef<HTMLSelectElement>(null),allRef=useRef<HTMLButtonElement>(null);
 const equipmentRef=useRef<HTMLElement>(null);
 const portRef=useRef<HTMLSelectElement>(null);
 const gearRef=useRef<HTMLSelectElement>(null),monthRef=useRef<HTMLSelectElement>(null);
 const [searchReady,setSearchReady]=useState(false);
 const [showTackle,setShowTackle]=useState(false);
 const searchStatusId=useId();
 const {query:q,state,area,waterway,departurePort,species,method,gear,features,boat,firstTimers,minBoatLengthFt,electronics,rod,reel,month,unavailableFilter,page}=selection;
 const captainFilters=useMemo(()=>applyDirectoryWaterQuery(entries,{state,sourceZone:area,advertisedWater:waterway,departurePort,strictWater:true,species,method,gear,features,boat,firstTimers,minBoatLengthFt,electronics,rod,reel,month,unavailableFilter,query:q,tackleDiscovery:showDiscovery}),[entries,state,area,waterway,departurePort,species,method,gear,features,boat,firstTimers,minBoatLengthFt,electronics,rod,reel,month,unavailableFilter,q,showDiscovery]);
 const matchedWater=captainFilters?.advertisedWater;
 const prioritizeMatch=q.trim()!=='';
 const resultsUrl=directoryUrl(selection,home?'/':'/guides');
 const shareUrl=PUBLIC_ORIGIN+directoryUrl(selection);
 const size=DIRECTORY_PAGE_SIZE;
 useEffect(()=>{
  if(projectionPending)return;
  function restore(){
   // popstate fires before the departing page unmounts. Only this page owns its query.
   if(window.location.pathname!==searchPagePath.current)return;
   const next=parseDirectoryState(window.location.search,entries,charters,false,showDiscovery,true);
   setSelection(next);
   setSelectionRestored(true);
   const query=directoryUrl(next).slice('/guides'.length);
   if(!reports?.unavailable.length&&!captainReports?.unavailable.length&&window.location.search!==query)window.history.replaceState(null,'',window.location.pathname+query);
  }
  restore();window.addEventListener('popstate',restore);
  // Keep the server-rendered input disabled until the initial URL state is applied.
  setSearchReady(true);
  return ()=>window.removeEventListener('popstate',restore);
 },[entries,charters,projectionPending,showDiscovery,reports,captainReports]);
 function change(patch:Partial<DirectoryState>,replace=false){
  if(showDiscovery&&!selectionRestored)return;
  const search=directoryUrl({...selection,...patch}).slice('/guides'.length);
  const next=parseDirectoryState(search,entries,charters,false,showDiscovery,true);
  setSelection(next);setCopyStatus('');setFallback(false);
  const query=directoryUrl(next).slice('/guides'.length);
  const target=window.location.pathname+query;
  if(target!==window.location.pathname+window.location.search){
   if(replace)window.history.replaceState(null,'',target);else window.history.pushState(null,'',target);
  }
 }
 async function copyLink(){
  try{if(!navigator.clipboard?.writeText)throw new Error('Clipboard unavailable');await navigator.clipboard.writeText(shareUrl);setCopyStatus('Search link copied.');setFallback(false)}
  catch{setFallback(true);setCopyStatus('Copy the search link from the field below.')}
 }
 const filtered=useMemo(()=>filterDirectoryEntries(entries,{
  state,sourceZone:area,advertisedWater:waterway,departurePort,strictWater:true,species,method,gear,features,boat,firstTimers,minBoatLengthFt,electronics,rod,reel,month,unavailableFilter,query:q,tackleDiscovery:showDiscovery
 },charters.flatMap(charterPorts)),[entries,charters,q,state,area,waterway,departurePort,species,method,gear,features,boat,firstTimers,minBoatLengthFt,electronics,rod,reel,month,unavailableFilter,showDiscovery]);

 const areas=useMemo(()=>
  ['All areas',...new Set(entries.filter(g=>state==='All'||g.states.includes(state as 'Oregon'|'Washington'))
    .flatMap(g=>g.areas))].sort((a,b)=>a==='All areas'?-1:b==='All areas'?1:a.localeCompare(b)),
 [entries,state]);

 const facets=useMemo(()=>entries.filter(entry=>directoryEntryInState(entry,state,true))
  .map(entry=>directoryFisheryFacets(entry,state)),[entries,state]);
 const captainFacets=useMemo(()=>readCaptainEvidence
  ?entries.map(entry=>captainEvidenceFacets(entry,state))
  :entries.map(entry=>captainTripFacets(entry,state)),
 [entries,state,readCaptainEvidence]);
 const anglerFacets=useMemo(()=>showDiscovery?entries.map(entry=>anglerTripFacets(entry,state)):[],
 [entries,state,showDiscovery]);
 const displayPlace=(place:FishingPlace)=>state==='All'?place.name+' · '+place.state:place.name;
 function renderTripEvidence(trips:AnglerTrip[],label:string,listing:CardListing,listedFishing:(state:AnglerTrip['jurisdiction'])=>Set<string>){
  const summaries=trips.map(trip=>{
   const fishing=listedFishing(trip.jurisdiction);
   const locations=trip.waters.flatMap(id=>{
    const place=fishingPlaceById(id);
    if(!place||listing.hasWater(place))return [];
    return [(place.kind==='region'||place.kind==='reservation'?'Fishing area: ':'Water fished: ')+displayPlace(place)];
   });
   const ports=[...new Set((trip.ports??[]).filter(port=>!listing.hasPort(port.name,port.state)).map(port=>port.name+' ('+port.state+')'))];
   const departures=ports.length?[(ports.length===1?'Departure port: ':'Departure ports: ')+ports.join(', ')]:[];
   const summary=[...trip.species.filter(name=>!fishing.has(name)),...locations,...departures,
    ...trip.methodIds.map(directoryMethodLabel).filter(name=>!fishing.has(name)),...trip.months.map(value=>captainTripMonths[value-1])].join(' · ');
   return {jurisdiction:trip.jurisdiction,summary};
  });
  return scopedCardSummaries(summaries,2).map(summary=>
   <p className="guide-meta" key={label+summary}><strong>{label}</strong> {summary}</p>);
 }
 const availablePlaces=(places:FishingPlace[])=>places.filter(place=>state==='All'||place.state===(state==='Oregon'?'OR':'WA'));
 const hasCaptainTrips=entries.some(entry=>entry.captainTrips?.length);
 const scopedCharters=useMemo(()=>charters.filter(offer=>state==='All'||offer.state===state),[charters,state]);
 const listingLocations=useMemo(()=>editorialLocationFacets(entries,state),[entries,state]);
 const waters=useMemo(()=>['All advertised waters',...new Set([
  ...[...facets,...captainFacets,...anglerFacets].flatMap(facet=>facet.waters),
  ...(showDiscovery?[]:listingLocations.waters.flatMap(id=>fishingPlaceById(id)?.name??[])),
  ...scopedCharters.flatMap(offer=>[...(offer.waterway?[offer.waterway]:[]),...(offer.waters??[])]),
 ].map(label=>sharedWaterName(label)??label))].filter(label=>!showDiscovery||(!sharedWaterName(label)&&!fishingPlaceById(label))).sort((a,b)=>a==='All advertised waters'?-1:b==='All advertised waters'?1:a.localeCompare(b)),[facets,captainFacets,anglerFacets,listingLocations,scopedCharters,showDiscovery]);
 const departurePorts=useMemo(()=>[...new Set([
  ...directoryDeparturePorts(entries,state,showDiscovery),...scopedCharters.flatMap(charterDeparturePorts),
  ...(departurePort?[departurePort]:[]),
 ])].sort((a,b)=>a.localeCompare(b)),[entries,state,showDiscovery,scopedCharters,departurePort]);
 const speciesOptions=useMemo(()=>[...new Set([
  ...[...facets,...captainFacets,...anglerFacets].flatMap(facet=>directorySpeciesLabels(facet.species)),
  ...scopedCharters.flatMap(offer=>directorySpeciesLabels(offer.species?[offer.species]:[])),
 ])].sort(),[facets,captainFacets,anglerFacets,scopedCharters]);
 const speciesMenu=directorySpeciesMenu(speciesOptions,species,true);
 const commonSpecies=new Set(speciesMenu.groups.flatMap(group=>group.choices));
 const methodGroups=useMemo(()=>directoryMethodGroups([
  ...[...facets,...captainFacets,...anglerFacets].flatMap(facet=>facet.methods),
  ...scopedCharters.flatMap(offer=>offer.method?[offer.method]:[]),
 ]),[facets,captainFacets,anglerFacets,scopedCharters]);
 const guidePorts=useMemo(()=>charters.length?locatedGuidePorts(entries):[],[entries,charters]);
 const matchingCharters=captainFilters?filterCharterOfferings(charters,{
  ...selection,state:captainFilters.state==='Oregon'||captainFilters.state==='Washington'?captainFilters.state:state,query:captainFilters.query,waterway:captainFilters.advertisedWater,firstTimers:captainFilters.firstTimers,
  species:captainFilters.species??species,method:captainFilters.method??method,departurePort:captainFilters.departurePort,
 },guidePorts,showDiscovery):[];
 const allowSponsored=sponsoredSearchEnabled&&selectionRestored&&!projectionPending;
 const eligibleMatches=useMemo(()=>allowSponsored?sponsoredSearchCandidates(filtered,captainFilters):[],[allowSponsored,filtered,captainFilters]);
 const sponsored=useSponsoredGuides(allowSponsored,eligibleMatches);
 const orderedGuides=useMemo(()=>orderSponsoredMatches(filtered,sponsored),[filtered,sponsored]);
 const pages=Math.max(1,Math.ceil(filtered.length/size)),current=Math.min(page,pages);
 const visibleGuides=useMemo(()=>orderedGuides.slice((current-1)*size,current*size),[orderedGuides,current,size]);
 const [ratings,setRatings]=useState<{guides:DirectoryEntry[];summaries:Map<string,GuideRatingSummary>}|null>(null);
 useEffect(()=>{
  if(!reviewEnabled||!selectionRestored||projectionPending||!visibleGuides.length)return;
  const sources=visibleGuides.filter(entry=>!entry.communityListing).map(guideSource);
  if(!sources.length)return;
  const visibleKeys=new Set(sources.map(guideRatingKey));
  let active:AbortController|undefined;
  const timer=window.setTimeout(refresh,150);
  function refresh(){
   window.clearTimeout(timer);
   active?.abort();
   const controller=new AbortController();
   active=controller;
   void fetchPublicGuideRatings(sources,controller.signal).then(summaries=>{
    if(!controller.signal.aborted)setRatings({guides:visibleGuides,summaries});
   }).catch(()=>{
    if(!controller.signal.aborted)setRatings({guides:visibleGuides,summaries:new Map()});
   });
  }
  const stop=subscribeToGuideRatingChanges(key=>{if(key==='*'||visibleKeys.has(key))refresh();});
  const restore=(event:PageTransitionEvent)=>{if(event.persisted)refresh();};
  window.addEventListener('pageshow',restore);
  return ()=>{
   window.clearTimeout(timer);active?.abort();stop();
   window.removeEventListener('pageshow',restore);
  };
 },[reviewEnabled,selectionRestored,projectionPending,visibleGuides]);
 const visibleRatings=ratings?.guides===visibleGuides?ratings.summaries:null;
 const primaryGear=gear??linkedGear?.id??'';
 const firstTimersRef=useRef<HTMLInputElement>(null),lengthRef=useRef<HTMLInputElement>(null);
 // The results summary moves in the page when a search is cleared, so focus waits until the new results are shown.
 useEffect(()=>{if(focusResults.current){focusResults.current=false;resultsRef.current?.focus()}},[selection]);
 useEffect(()=>{if(lengthRef.current)lengthRef.current.value=String(minBoatLengthFt??'');},[minBoatLengthFt]);
 function commitLength(input:HTMLInputElement){
  if(!input.validity.valid)return;
  const minimum=directoryBoatLength(input.valueAsNumber);
  if(minimum!==minBoatLengthFt)change({minBoatLengthFt:minimum,page:1});
 }
 const shortcuts=useMemo(()=>{
  if(pathname!=='/guides'||!showDiscovery||projectionPending)return [];
  // Use the directory matcher so a superseded trip or a compatible display cannot advertise a shortcut.
  return tripShortcuts.filter(id=>{
   const filters={state,query:'',sourceZone:'All areas',advertisedWater:'All advertised waters',
    ...(id==='firstTimers'?{firstTimers:true as const}:{gear:id})};
   return entries.some(entry=>matchingEditorialFacts(entry,filters).length||matchingCaptainEvidence(entry,filters).length||
    matchingAnglerTrips(entry,filters).length||matchingCaptainTrips(entry,filters).length);
  });
 },[pathname,showDiscovery,projectionPending,state,entries]);
 function toggleShortcutGear(id:string,checked:boolean){
  if(checked){
   if(primaryGear)toggleFeature(id,true);
   else change({gear:id,page:1});
   return;
  }
  change({gear:gear===id?undefined:gear,method:linkedGear?.id===id?'All methods':method,
   features:features?.filter(feature=>feature!==id),
   electronics:electronics?.categoryId===id&&!electronics.brand&&!electronics.productId?undefined:electronics,page:1});
 }
 const makeModels=directoryBoatMakes.find(group=>group.brand===boat?.make)?.models??[];
 function toggleFeature(id:string,checked:boolean){
  change({features:checked?[...(features??[]),id]:features?.filter(feature=>feature!==id),page:1});
 }
 const setRegion=(s:DirectoryState['state'])=>change({state:s,area:'All areas',waterway:sharedWaterNames.includes(waterway)?waterway:'All advertised waters',departurePort:undefined,species:'All species',method:'All methods',gear:undefined,features:undefined,boat:undefined,firstTimers:undefined,minBoatLengthFt:undefined,electronics:undefined,rod:undefined,reel:undefined,month:undefined,unavailableFilter:undefined,page:1});

 const resultsInfo=<div ref={resultsRef} tabIndex={-1} className="results-heading" role="status" aria-live="polite" aria-atomic="true"><strong>{filtered.length.toLocaleString()} captain {filtered.length===1?'listing':'listings'}</strong>
   {matchingCharters.length>0&&<span>{matchingCharters.length} charter {matchingCharters.length===1?'offering':'offerings'}</span>}
   <span>{sponsored.size>0&&'Sponsored first · '}{q.trim()&&captainFilters?.query===''?'Matching trips':q.trim()?'Closest matches first':'A–Z'} · Page {current} of {pages}</span>
  </div>;
 const communityActions=<>
  {listingSuggestionsEnabled&&<MissingGuideLink query={q} state={state}/>}
  {communityUnavailable&&<p className="guide-meta" role="status">Community listings are temporarily unavailable.</p>}
 </>;

 const advancedSelections=[
  area!=='All areas'?area:'',
  method!=='All methods'?method:'',
  month?captainTripMonths[month-1]:'',
  gear?directoryGearOption(gear)?.label:'',
  ...(features??[]).map(id=>directoryGearOption(id)?.label),
  firstTimers?'Good for first-timers':'',
  minBoatLengthFt?minBoatLengthFt+' ft minimum':'',
  boat?[boat.make,boat.model].filter(Boolean).join(' '):'',
  electronics?[directoryElectronicsCategories.find(category=>category.id===electronics.categoryId)?.label,
   electronics.brand,electronics.productId?getMarineElectronicsProduct(electronics.productId)?.model:''].filter(Boolean).join(' '):'',
  rod?['Rod',rod.brand,rod.model].filter(Boolean).join(' '):'',
  reel?['Reel',reel.brand,reel.model].filter(Boolean).join(' '):'',
 ].filter(Boolean);
 const suggestedGear = suggestedTripGear({species:[species],water:waterway,method,query:q});
 const visibleSuggestions = new Set<string>(suggestedGear);
 function gearCheckbox(id:string) {
  const sameCategory=electronics?.categoryId===id;
  const exactCategory=sameCategory&&Boolean(electronics?.brand||electronics?.productId);
  const checked=primaryGear===id||Boolean(features?.includes(id))||sameCategory;
  const label=directoryGearOption(id)?.label;
  if(!label)return null;
  return <label key={id} title={exactCategory?'Selected by the exact electronics filter':undefined}>
   <input type="checkbox" checked={checked} disabled={exactCategory}
    onChange={event=>toggleShortcutGear(id,event.target.checked)}/> {label}
  </label>;
 }
 const advancedShortcuts=shortcuts.filter(id=>!visibleSuggestions.has(id));
 const quickFilters=advancedShortcuts.length>0&&<fieldset className={shortcutStyles.group} disabled={!searchReady}>
   <legend>Quick trip filters</legend>
   <div className={shortcutStyles.choices}>
    {advancedShortcuts.map(id=>id==='firstTimers'
     ?<label key={id}><input ref={firstTimersRef} type="checkbox" checked={Boolean(firstTimers)}
       onChange={event=>change({firstTimers:event.target.checked?true:undefined,page:1})}/> Good for first-timers</label>
     :gearCheckbox(id))}
   </div>
  </fieldset>;
 const suggestedFilters=suggestedGear.length>0&&<fieldset className={shortcutStyles.suggested} disabled={!searchReady}>
   <legend>Options for this trip</legend>
   <div className={shortcutStyles.choices}>{suggestedGear.map(gearCheckbox)}</div>
  </fieldset>;
 const nameControl=<label className={browseStyles.nameSearch}>Search by guide, business, or keyword
    <input ref={searchRef} type="search" value={q} maxLength={120}
     disabled={!searchReady} aria-describedby={searchReady?undefined:searchStatusId}
     onChange={e=>change({query:e.target.value,page:1},true)}
     placeholder="Try Rod Shulley, Wilson River, or halibut"/>
   </label>;
 const gearControls=<>
   <div className="directory-gear-filter">
    <label htmlFor={gearInputId}>Gear</label>
    <span id={gearInputId+'-hint'}>e.g. LiveScope</span>
    <select id={gearInputId} aria-describedby={gearInputId+'-hint'} disabled={!searchReady} ref={gearRef} value={primaryGear} onChange={e=>change({gear:e.target.value||undefined,method:linkedGear?'All methods':method,page:1})}>
     <option value="">All gear</option>
     {fishingGearGroups.map(group=><optgroup key={group.label} label={group.label}>
      {group.options.map(option=><option key={option.id} value={option.id}>{option.label}{option.id==='thermal-camera'?' (FLIR)':''}</option>)}
     </optgroup>)}
    </select>
   </div>
   <fieldset className="directory-primary-trip-filters" disabled={!searchReady}>
    <legend>Trip features</legend>
    <div>
     {!shortcuts.includes('firstTimers')&&<label><input type="checkbox" ref={firstTimersRef} checked={Boolean(firstTimers)}
      onChange={event=>change({firstTimers:event.target.checked?true:undefined,page:1})}/> Good for first-timers</label>}
     {quickTripGear.flatMap(id=>{
      const option=directoryGearOption(id);
      return option?[<label key={id}><input type="checkbox" checked={primaryGear===id||Boolean(features?.includes(id))}
       disabled={primaryGear===id} onChange={event=>toggleFeature(id,event.target.checked)}/> {option.label}</label>]:[];
     })}
    </div>
    <label>Minimum boat length (ft)
     <input ref={lengthRef} type="number" inputMode="decimal" min={4} max={200} step={0.1}
      defaultValue={minBoatLengthFt??''} placeholder="Any length" onBlur={event=>commitLength(event.currentTarget)}
      onKeyDown={event=>{if(event.key==='Enter'){event.preventDefault();if(event.currentTarget.reportValidity())event.currentTarget.blur();}}}/>
    </label>
   </fieldset>
   <DirectoryElectronicsFilters selection={electronics} disabled={!searchReady} onChange={value=>change({electronics:value,page:1})}/>
   <details className="directory-boat-filter">
    <summary ref={equipmentRef}>Boat and additional features{features?.length||boat||rod||reel?' (filtered)':''}</summary>
    <div className="directory-boat-choices">
     <label>Boat make
      <select value={boat?.make??''} disabled={!searchReady} onChange={event=>change({boat:directoryBoatSelection(event.target.value),page:1})}>
       <option value="">Any make</option>
       {directoryBoatMakes.map(group=><option key={group.brand}>{group.brand}</option>)}
      </select>
     </label>
     <label>Boat model
      <select value={boat?.model??''} disabled={!searchReady||!boat} onChange={event=>change({boat:directoryBoatSelection(boat?.make??'',event.target.value),page:1})}>
       <option value="">Any model</option>
       {makeModels.map(model=><option key={model}>{model}</option>)}
      </select>
     </label>
    </div>
    {showDiscovery&&<details onToggle={event=>setShowTackle(event.currentTarget.open)}>
     <summary>Rods and reels{rod||reel?' (filtered)':''}</summary>
     {showTackle&&<>
      <DirectoryTackleFilters kind="rod" selection={rod} disabled={!searchReady} onChange={value=>change({rod:value,page:1})}/>
      <DirectoryTackleFilters kind="reel" selection={reel} disabled={!searchReady} onChange={value=>change({reel:value,page:1})}/>
     </>}
    </details>}
    <p>Choose features that must be on the same trip.</p>
    <div className="directory-feature-groups">
     {fishingGearGroups.map(group=><fieldset key={group.label} disabled={!searchReady}>
      <legend>{group.label}</legend>
      {group.options.filter(option=>!quickTripGear.includes(option.id)&&!visibleSuggestions.has(option.id)&&!shortcuts.some(id=>id===option.id)).map(option=><label key={option.id}>
       <input type="checkbox" checked={primaryGear===option.id||Boolean(features?.includes(option.id))}
        disabled={primaryGear===option.id} onChange={event=>toggleFeature(option.id,event.target.checked)}/>
       {option.label}
      </label>)}
     </fieldset>)}
    </div>
   </details>
  </>;
 const areaControl=<label>Area
    <select disabled={showDiscovery&&!selectionRestored} ref={areaRef} value={area} onChange={e=>change({area:e.target.value,page:1})}>
     {areas.map(a=><option key={a}>{a}</option>)}
    </select>
   </label>;
 const waterControl=<label>{showDiscovery?'Fishing water or area':'Fishing waters'}
    <select disabled={!searchReady} ref={waterRef} value={waterway} onChange={e=>change({waterway:e.target.value,page:1})}>
     <option value="All advertised waters">All waters</option>
     {sharedWaterName(waterway)&&(sharedWaterName(waterway)!==waterway||(!showDiscovery&&!waters.includes(waterway)))&&
      <option hidden value={waterway}>{fishingPlaceById(waterway)?.name??waterway}</option>}
     {showDiscovery?<><optgroup label="Named waters">
      {sharedWaterNames.map(name=><option key={name}>{name}</option>)}
      {availablePlaces(namedWaters).filter(place=>!sharedWaterName(place.id)).map(place=><option key={place.id} value={place.id}>{displayPlace(place)}</option>)}
     </optgroup><optgroup label="Fishing areas">
      {availablePlaces(fishingRegions).map(place=><option key={place.id} value={place.id}>{displayPlace(place)}</option>)}
     </optgroup>{waters.length>1&&<optgroup label="Other advertised waters">
      {waters.slice(1).map(label=><option key={label}>{label}</option>)}
     </optgroup>}</>:waters.slice(1).map(label=><option key={label}>{label}</option>)}
    </select>
   </label>;
 const speciesControl=<label>Species
    <select disabled={!searchReady} ref={speciesRef} value={species} onChange={e=>change({species:e.target.value,page:1})}>
     <option>All species</option>
     {species!=='All species'&&!commonSpecies.has(species)&&<option value={species} hidden>{speciesChoiceLabel(species)??species}</option>}
     {speciesMenu.groups.map(group=><optgroup key={group.label} label={group.label}>
      {group.choices.map(choice=><option key={choice}>{choice}</option>)}
     </optgroup>)}
    </select>
   </label>;
 const timingControls=<>
   <label>Fishing methods
    <select ref={methodRef} disabled={Boolean(linkedGear)||showDiscovery&&!selectionRestored} value={linkedGear?'All methods':method} onChange={e=>change({method:e.target.value,page:1})}>
     <option>All methods</option>
     <optgroup label="Methods">{methodGroups.methods.map(label=><option key={label}>{label}</option>)}</optgroup>
    </select>
   </label>
   {(showDiscovery||hasCaptainTrips||month)&&<label>Trip month
    <select disabled={showDiscovery&&!selectionRestored} ref={monthRef} value={month??''} onChange={e=>change({month:Number(e.target.value)||undefined,page:1})}>
     <option value="">All months</option>
     {captainTripMonths.map((label,index)=><option key={label} value={index+1}>{label}</option>)}
    </select>
   </label>}
  </>;

 const searchActions=<div className="search-actions">
   <button type="button" onClick={()=>void copyLink()}>Copy search link</button>
   <Link href={directoryUrl(selection)}>Open search in directory</Link>
   <button type="button" onClick={()=>change({...DEFAULT_DIRECTORY_STATE,departurePort:undefined,gear:undefined,features:undefined,boat:undefined,firstTimers:undefined,minBoatLengthFt:undefined,electronics:undefined,rod:undefined,reel:undefined,month:undefined,unavailableFilter:undefined})}>Clear all filters</button>
   <span role="status">{copyStatus}</span>
   {fallback&&<label>Search link<input readOnly value={shareUrl} onFocus={e=>e.currentTarget.select()}/></label>}
  </div>;
 // A removal button disappears. Its field can be inside a collapsed group.
 function focusFilter(field:HTMLElement|null){
  field?.focus();
  if(!field||document.activeElement!==field)searchRef.current?.focus();
 }
 const activeFilters=(q||state!=='All'||area!=='All areas'||waterway!=='All advertised waters'||departurePort||species!=='All species'||method!=='All methods'||hasDirectoryTripFilters(selection)||month||unavailableFilter)&&<div className="active-filters" aria-label="Active filters"><strong>Active filters:</strong>
   {q&&<button type="button" onClick={()=>{change({query:'',page:1});searchRef.current?.focus()}}>Remove search: {q}</button>}
   {state!=='All'&&<button type="button" onClick={()=>{setRegion('All');focusFilter(allRef.current)}}>Remove state: {state}</button>}
   {area!=='All areas'&&<button type="button" onClick={()=>{change({area:'All areas',page:1});focusFilter(areaRef.current)}}>Remove area: {area}</button>}
   {species!=='All species'&&<button type="button" onClick={()=>{change({species:'All species',page:1});focusFilter(speciesRef.current)}}>Remove species: {speciesChoiceLabel(species)??species}</button>}
   {linkedGear&&<button type="button" onClick={()=>{change({method:'All methods',page:1});focusFilter(gearRef.current??methodRef.current)}}>Remove linked gear: {linkedGear.label}</button>}
   {!linkedGear&&method!=='All methods'&&<button type="button" onClick={()=>{change({method:'All methods',page:1});focusFilter(methodRef.current)}}>Remove method: {method}</button>}
   {waterway!=='All advertised waters'&&<button type="button" onClick={()=>{change({waterway:'All advertised waters',page:1});focusFilter(waterRef.current)}}>Remove waterway: {fishingPlaceById(waterway)?.name??waterway}</button>}
   {departurePort&&<button type="button" onClick={()=>{change({departurePort:undefined,page:1});focusFilter(portRef.current)}}>Remove departure port: {departurePort}</button>}
   {gear&&<button type="button" onClick={()=>{change({gear:undefined,page:1});focusFilter(gearRef.current)}}>Remove gear: {directoryGearOption(gear)?.label}</button>}
   {features?.map(id=><button type="button" key={id} onClick={()=>{toggleFeature(id,false);focusFilter(equipmentRef.current)}}>Remove feature: {directoryGearOption(id)?.label}</button>)}
   {boat&&<button type="button" onClick={()=>{change({boat:undefined,page:1});focusFilter(equipmentRef.current)}}>Remove boat: {boat.make}{boat.model?' '+boat.model:''}</button>}
   {firstTimers&&<button type="button" onClick={()=>{change({firstTimers:undefined,page:1});focusFilter(firstTimersRef.current)}}>Remove first-timer filter</button>}
   {minBoatLengthFt&&<button type="button" onClick={()=>{change({minBoatLengthFt:undefined,page:1});focusFilter(lengthRef.current)}}>Remove minimum boat length: {minBoatLengthFt} ft</button>}
   {rod&&<button type="button" onClick={()=>{change({rod:undefined,page:1});focusFilter(equipmentRef.current)}}>Remove rod: {rod.brand}{rod.model?' '+rod.model:''}</button>}
   {reel&&<button type="button" onClick={()=>{change({reel:undefined,page:1});focusFilter(equipmentRef.current)}}>Remove reel: {reel.brand}{reel.model?' '+reel.model:''}</button>}
   {electronics&&<button type="button" onClick={()=>{change({electronics:undefined,page:1});focusFilter(equipmentRef.current)}}>Remove electronics filter</button>}
   {unavailableFilter&&<button type="button" onClick={()=>{change({unavailableFilter:undefined,page:1});searchRef.current?.focus()}}>Remove unavailable filter</button>}
   {month&&<button type="button" onClick={()=>{change({month:undefined,page:1});focusFilter(monthRef.current)}}>Remove month: {captainTripMonths[month-1]}</button>}
  </div>;
 const compactTools=prioritizeMatch&&visibleGuides.length>0;
 const browseActions=<>{activeFilters}{searchActions}{communityActions}</>;
 const browseTools=<div className={compactTools?browseStyles.compactTools:browseStyles.resultTools}>
  <details className={browseStyles.advanced}>
   <summary>More filters and gear{advancedSelections.length>0&&<span>{advancedSelections.join(' · ')}</span>}</summary>
   <div className="searchbar">{quickFilters}{areaControl}{timingControls}{gearControls}</div>
   {compactTools&&browseActions}
  </details>
  {!compactTools&&browseActions}
 </div>;
 const guideCard=(g:DirectoryEntry)=>{
   if(g.communityListing){
    return <div className="saved-guide-row" key={g.id}>
     <Link className="guide-result surface-glow-subtle" href={{pathname:g.href,query:{returnTo:resultsUrl}}}>
      <div className="guide-result-body">
       <div className="guide-result-top"><h3>{g.name}</h3><span className="listing-chip">{g.states.join(' + ')}</span></div>
       {g.business&&<p className="outfit-name">{g.business}</p>}
       {g.areas[0]&&<p className="guide-meta">{g.areas[0]}</p>}
       <p className="guide-submeta">Community listing</p>
      </div><span className="result-chevron" aria-hidden="true">›</span>
     </Link>
    </div>;
   }

   const listingRows=captainFilters?matchingEditorialFacts(g,captainFilters):[];
   const captainTrips=captainFilters?matchingCaptainTrips(g,captainFilters):[];
   const captainEvidence=readCaptainEvidence&&captainFilters?matchingCaptainEvidence(g,captainFilters):[];
   const anglerTrips=showDiscovery&&captainFilters?matchingAnglerTrips(g,captainFilters):[];
   const hasTripDetails=[...captainEvidence,...anglerTrips].some(trip=>
    trip.boatLengthFt!==undefined||trip.beginnerFriendly!==undefined||trip.onboardRestroom!==undefined||trip.electronicsIds?.length||trip.rods?.length||trip.reels?.length);
   const claims=g.publicPageClaims;
   const {species:targets,methods,trips,waters:allWaters}=directoryFisheryFacets(g,state);
   // Claims read from a public page are shown on their own labelled line, never among sourced facts.
   const waters=claims?allWaters.filter(water=>!claims.waters.includes(water)):allWaters;
   const claimedWaters=claims?allWaters.filter(water=>claims.waters.includes(water)).sort((a,b)=>Number(b===matchedWater)-Number(a===matchedWater)):[];
   const claimedSeasons=claims&&captainFilters?matchingPublicPageSeasons(g,captainFilters):[];
   const displayWaters=matchedWater&&waters.includes(matchedWater)?[matchedWater,...waters.filter(water=>water!==matchedWater)]:waters;
   const listing=directoryCardListing(g,listingRows,state,displayWaters);
   const listedGear=tripEquipment(captainEvidence.length?captainEvidence:captainTrips.map(trip=>({...trip,onboardRestroom:trip.tripFeatures?.onboardRestroom})),'captain',electronics?.categoryId,listing);
   const reportedGear=tripEquipment(anglerTrips,'angler',electronics?.categoryId,listing);
   const showListing=listing.hasListingDetails;
   const displayMethods=methods.flatMap(label=>directoryMethodSummary(label)??[]);
   const labels=[...new Set([...targets,...displayMethods,...trips.flatMap(label=>directoryTripSummary(label)??[])])];
   const outfitterLabels=labels.filter(label=>g.businessAdvertisedOfferings?.some(value=>value===label||directoryMethodSummary(value)===label));
   const claimed=new Set(claims?[...claims.species,...claims.methods]:[]);
   const fishingLabels=labels.filter(label=>!outfitterLabels.includes(label)&&!claimed.has(label));
   const claimedLabels=labels.filter(label=>!outfitterLabels.includes(label)&&claimed.has(label));
   const listedFishing=(code:AnglerTrip['jurisdiction'])=>{
    const local=(g.fisheryOfferings??g.locatedOfferings??[]).filter(item=>item.state===code);
    const names=local.flatMap(item=>[item.kind==='species'?item.value:item.relationship?.species,
     directoryMethodSummary((item.kind==='method'?item.value:item.relationship?.method)??'')]);
    return new Set(fishingLabels.filter(label=>names.includes(label)));
   };
   return <div className="saved-guide-row" key={g.id}>
    <Link className="guide-result surface-glow-subtle" href={{pathname:g.href,query:{returnTo:resultsUrl}}}>
     {reviewEnabled?<GuideSearchRating summary={visibleRatings?.get(guideRatingKey(guideSource(g)))} loading={!visibleRatings}/>
      :<div className="rating-tile"><strong>—</strong><span>Reviews unavailable</span></div>}
     <div className="guide-result-body">
      <div className="guide-result-top"><h3>{g.name}</h3>
       {sponsored.has(g.id)&&<span className={browseStyles.sponsored}>Sponsored</span>}
       <span className="listing-chip">{state!=='All'&&g.operatingStates?.includes(state)&&!g.states.includes(state)?state+' trips':g.states.join(' + ')}</span>
      </div>
      {(guideSearchScore(g,q)??0)>=60&&<p className="guide-meta"><strong>Similar spelling match</strong> · Confirm the person and business.</p>}
      <p className="outfit-name">{g.business||'Fishing guide'}</p>
      {showListing&&<div className="listing-gear">
       <strong>Listing details</strong>
       {listing.amenities.length>0&&<div>{listing.amenities.join(' · ')}</div>}
       {(listing.waters.length>0||listing.ports.length>0)&&<dl>
        {listing.waters.length>0&&<div><dt>Waters</dt><dd>&nbsp;{listing.waters.join(' · ')}</dd></div>}
        {listing.ports.length>0&&<div><dt>Departure ports</dt><dd>&nbsp;{listing.ports.join(' · ')}</dd></div>}
       </dl>}
      </div>}
      {(listedGear.length>0||reportedGear.length>0)&&<div className="listing-gear">
       <strong>{hasTripDetails?'Trip details':'Gear on board'}</strong>
       <dl>
        {listedGear.map(summary=><div key={summary}><dt>Guide-listed</dt><dd>&nbsp;{summary}</dd></div>)}
        {reportedGear.map(summary=><div key={summary}><dt>Angler-reported</dt><dd>&nbsp;{summary}</dd></div>)}
       </dl>
      </div>}
      {g.searchAliases.length>0&&<p className="guide-meta">Other names: {[...new Set(g.searchAliases)].join(' · ')}</p>}
      {!directoryEntryInState(g,state)&&<p className="guide-meta">{anglerTrips.length&&!captainTrips.length&&!captainEvidence.length?'Reported fishing in '+state:state+' fishing offering'}</p>}
      {fishingLabels.length>0&&<p className="guide-meta"><strong>Fishing</strong> {fishingLabels.join(' · ')}</p>}
      {outfitterLabels.length>0&&<p className="guide-meta"><strong>Outfitter trips</strong> {outfitterLabels.join(' · ')}</p>}
      {claims&&(claimedLabels.length>0||claimedWaters.length>0)&&<p className="guide-meta"><strong>{publicPageClaimsLabel(claims.sourceKind)}:</strong> {[
        ...claimedLabels,
        ...(claimedWaters.length?['Waters: '+claimedWaters.slice(0,3).join(', ')+(claimedWaters.length>3?' and '+(claimedWaters.length-3)+' more':'')]:[]),
       ].join(' · ')}</p>}
      {claims&&claimedSeasons.length>0&&<p className="guide-meta"><strong>Months advertised, not verified:</strong> {claimedSeasons.map(row=>row.species+' '+publicPageMonths(row.months)).join(' · ')}</p>}
      {captainTrips.slice(0,2).map(trip=><p className="guide-meta" key={trip.id}>
        <strong>Captain-provided trip:</strong> {trip.title} · {[trip.waterway,trip.launchArea,trip.jurisdiction].filter(Boolean).join(' · ')}
      </p>)}
      {renderTripEvidence(captainEvidence,'Listed by the guide:',listing,listedFishing)}
      {renderTripEvidence(anglerTrips,'Reported by anglers:',listing,listedFishing)}
      {!showListing&&displayWaters.length>0&&<p className="guide-meta"><strong>Waters</strong> {listing.waters.join(' · ')}</p>}
     </div><span className="result-chevron">›</span>
    </Link>
   </div>;
 };
 const charterResults=matchingCharters.length>0&&<section className="section" aria-labelledby="charter-offerings-title">
   <h3 id="charter-offerings-title">Charter offerings</h3>
   <ul>{matchingCharters.map(offer=>{
    const summary=charterSummary(offer);
    return <li key={JSON.stringify(offer)}>
    <strong>{offer.operator}</strong>{offer.boat&&<> · {offer.boat}</>} · {offer.operatorBaseOnly?'Operator base: ':''}{offer.city}, {offer.state}{summary&&<> · {summary}</>}{offer.boat&&' · By request'}{offer.businessId&&' · Operator team'}{offer.namedGuide&&<> · Named guide: {offer.namedGuide}</>}{!!offer.waters?.length&&<> · {offer.waters.join(' · ')}</>}
    {offer.portAuthorityUrl&&<> · <a href={offer.portAuthorityUrl} target="_blank" rel="noopener noreferrer" aria-label={`Port authority listing for ${offer.operator}`}>Port authority listing ↗</a></>}
   </li>})}</ul>
  </section>;
 const emptyResults=!filtered.length&&!matchingCharters.length&&<DirectoryEmptyState entries={entries} selection={selection}
  tackleDiscovery={showDiscovery} strictWater onChoose={next=>{focusResults.current=true;change(next)}}/>;

 const stateControls=<div className="state-switch" role="group" aria-label="Filter guides by state">
  {(['All','Oregon','Washington'] as const).map(s=><button key={s} ref={s==='All'?allRef:undefined} type="button" className={state===s?'active':''}
   aria-pressed={state===s} disabled={!searchReady} onClick={()=>setRegion(s)}>{s==='All'?'All guides':s}</button>)}
 </div>;
 const primaryBrowseControls=<div className={'searchbar '+browseStyles.primary}>
  {speciesControl}{waterControl}<label>Departure port or marina
   <select disabled={!searchReady} ref={portRef} value={departurePort??''}
    onChange={event=>change({departurePort:event.target.value||undefined,page:1})}>
    <option value="">Any departure port</option>
    {departurePorts.map(port=><option key={port}>{port}</option>)}
   </select>
  </label>
 </div>;
 const feedNotices=<>
  {unavailableFilter&&<p className="guide-meta" role="status">This search link contains a filter that is no longer available.</p>}
  {projectionPending&&<p className="guide-meta" role="status">Loading public trip information…</p>}
  {!!reports?.unavailable.length&&<p className="guide-meta" role="status">Angler reports are temporarily unavailable for {reports.unavailable.map(stateName).join(' and ')}.</p>}
  {!!captainReports?.unavailable.length&&<p className="guide-meta" role="status">Guide-listed trips are temporarily unavailable for {captainReports.unavailable.map(stateName).join(' and ')}.</p>}
 </>;

 return <section data-compact-browse={shortBrowse||undefined} className={'directory-panel '+browseStyles.panel}>
  <h2>{home?'Search trips':'Find a fishing guide'}</h2>
  {entries.some(g=>g.testFixture)&&<p className="directory-source-disclosure">Synthetic test fixture — not a real offering.</p>}
  {shortBrowse&&<button className={browseStyles.tripToggle} type="button" aria-expanded={tripControlsOpen}
   aria-controls={tripControlsId} onClick={()=>setTripControlsOpen(open=>!open)}>Species, waters and departure ports</button>}
  <div id={tripControlsId} ref={tripControlsRef} hidden={shortBrowse&&!tripControlsOpen}>
   {stateControls}
   {primaryBrowseControls}
  </div>
  {!searchReady&&<p id={searchStatusId} className="guide-meta" role="status">Search is loading…</p>}
  <div className={'searchbar '+browseStyles.secondary}>{nameControl}</div>
  {suggestedFilters}
  {(!prioritizeMatch||!selectionRestored)&&feedNotices}
  {(!showDiscovery||selectionRestored)&&<>
  {browseTools}
  {!prioritizeMatch&&resultsInfo}
  <div ref={listRef} className="guide-results">{visibleGuides.map(guideCard)}</div>
  {charterResults}
  {emptyResults}
  {prioritizeMatch&&<>{resultsInfo}{feedNotices}</>}
  <DirectoryPager page={current} pages={pages} listRef={listRef} onPageChange={page=>change({page})}/>
  </>}
 </section>;
}
