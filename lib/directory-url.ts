import type {DirectoryEntry} from './directory';
import type {CharterOffering} from './charter-offerings';
import {fishingPlaceById,resolveFishingPlace,sharedWaterName} from './trip-features/waters.mjs';
import {canonicalDepartureName,oregonDepartureTown,tripDeparturePorts} from './trip-features/ports.mjs';
import {charterDeparturePorts,directoryDeparturePorts,matchesDeparturePort,editorialLocationFacets,anglerTripFacets,knownDirectorySpecies,canonicalFisheryLabel,captainTripFacets,directoryBoatSelection,directoryCatalogMethodId,directorySearchGearOption,directoryMethodSummary,directoryEntryInState,directoryFisheryFacets,directorySpeciesLabels,filterDirectoryEntries,isRetiredFishingOption,directoryBoatLength,directoryElectronicsSelection,directoryTackleSelection,hasDirectoryTripFilters,type DirectoryTripFilters} from './directory-query';

export type DirectoryState=DirectoryTripFilters&{query:string;state:'All'|'Oregon'|'Washington';area:string;waterway:string;departurePort?:string;species:string;method:string;month?:number;unavailableFilter?:boolean;page:number};
export const DEFAULT_DIRECTORY_STATE:DirectoryState={query:'',state:'All',area:'All areas',waterway:'All advertised waters',species:'All species',method:'All methods',page:1};
export const DIRECTORY_PAGE_SIZE=30;
const keys=new Set(['q','state','area','water','port','species','method','gear','features','boatMake','boatModel','firstTimers','minBoatLength','electronicsCategory','electronicsBrand','electronicsModel','rodBrand','rodModel','reelBrand','reelModel','month','unavailable','page']);

/** Resolve URL values against the directory, discarding ambiguous or obsolete filters. */
export function parseDirectoryState(search:string,entries:DirectoryEntry[],charters:CharterOffering[]=[],identityOnly=false,tripDiscoveryEnabled=false,browseLocations=false):DirectoryState {
 if(search.length>2048)return {...DEFAULT_DIRECTORY_STATE};
 const params=new URLSearchParams(search);
 const single=(key:string)=>{const values=params.getAll(key);return values.length===1?values[0]:''};
 const q=single('q'),rawState=single('state'),rawPage=single('page');
 const query=q.length<=120&&!/[\u0000-\u001f\u007f]/.test(q)?q:'';
 const state:DirectoryState['state']=rawState==='Oregon'||rawState==='Washington'?rawState:'All';
 const requested=/^[1-9]\d{0,5}$/.test(rawPage)?Number(rawPage):1;
 const rawArea=single('area');const rawWater=single('water');const rawPort=browseLocations?single('port'):'';const rawSpecies=canonicalFisheryLabel(single('species'));const methodParam=single('method');
 const gearParam=single('gear');
 const methodGear=directorySearchGearOption(methodParam);
 const explicitGear=directorySearchGearOption(gearParam);
 const gear=explicitGear?.id;
 const rawFeatures=single('features');
 const featureIds=rawFeatures?rawFeatures.split(',').map(value=>directorySearchGearOption(value)?.id):[];
 const features=[...new Set(featureIds.filter((id):id is string=>Boolean(id&&id!==gear&&id!==methodGear?.id)))];
 const rawMake=single('boatMake');
 const rawModel=single('boatModel');
 const boat=directoryBoatSelection(rawMake,rawModel);
 const rawFirstTimers=single('firstTimers');
 const firstTimers=rawFirstTimers==='1'?true:undefined;
 const rawLength=single('minBoatLength');
 const minBoatLengthFt=/^\d{1,3}(?:\.\d)?$/.test(rawLength)?directoryBoatLength(Number(rawLength)):undefined;
 const electronicsCategory=single('electronicsCategory');
 const electronicsBrand=single('electronicsBrand');
 const electronicsModel=single('electronicsModel');
 const electronics=directoryElectronicsSelection(electronicsCategory,electronicsBrand,electronicsModel);
 const rodBrand=single('rodBrand'),rodModel=single('rodModel'),reelBrand=single('reelBrand'),reelModel=single('reelModel');
 const rod=directoryTackleSelection('rod',rodBrand,rodModel);
 const reel=directoryTackleSelection('reel',reelBrand,reelModel);
 const tripSelection:DirectoryTripFilters={...(gear?{gear}:{}),...(features.length?{features}:{}),...(boat?{boat}:{}),
  ...(firstTimers?{firstTimers}:{}),...(minBoatLengthFt?{minBoatLengthFt}:{}),...(electronics?{electronics}:{}),...(rod?{rod}:{}),...(reel?{reel}:{})};
 const invalidTripFilter=['features','boatMake','boatModel','firstTimers','minBoatLength','electronicsCategory','electronicsBrand','electronicsModel','rodBrand','rodModel','reelBrand','reelModel'].some(key=>params.getAll(key).length>1)||
  featureIds.some(id=>!id)||Boolean((rawMake||rawModel)&&!boat)||Boolean(rawFirstTimers&&!firstTimers)||Boolean(rawLength&&!minBoatLengthFt)||
  Boolean((electronicsCategory||electronicsBrand||electronicsModel)&&!electronics)||
  Boolean((rodBrand||rodModel)&&!rod)||Boolean((reelBrand||reelModel)&&!reel);
 const tripFilters=!identityOnly||Boolean(methodGear)||hasDirectoryTripFilters(tripSelection);
 let unavailableFilter=single('unavailable')==='1'||
  isRetiredFishingOption(methodParam)||
  isRetiredFishingOption(gearParam)||invalidTripFilter;
 const scoped=entries.filter(entry=>directoryEntryInState(entry,state,!identityOnly));
 const useAnglerTrips=tripDiscoveryEnabled&&!identityOnly;
 const tripFacets=[...(tripFilters?entries.map(entry=>captainTripFacets(entry,state)):[]),
  ...(useAnglerTrips?entries.map(entry=>anglerTripFacets(entry,state)):[])];
 const facets=[...scoped.map(entry=>directoryFisheryFacets(entry,state)),...tripFacets];
 const area=rawArea.length<=256&&scoped.some(entry=>entry.areas.includes(rawArea))?rawArea:'All areas';
 const scopedCharters=charters.filter(offer=>state==='All'||offer.state===state);
 const sharedName=!identityOnly?sharedWaterName(rawWater):undefined;
 const broadShared=sharedName===rawWater&&Boolean(sharedName);
 const place=(useAnglerTrips||sharedName)?fishingPlaceById(rawWater):undefined;
 const placeByName=useAnglerTrips&&!place&&!broadShared?resolveFishingPlace(rawWater,state==='Oregon'?'OR':state==='Washington'?'WA':undefined):undefined;
 const validPlace=!!place&&(state==='All'||place.state===(state==='Oregon'?'OR':'WA'));
 const listingLocations=rawWater&&!identityOnly?editorialLocationFacets(entries,state):undefined;
 const sameAdvertisedWater=(value:string)=>value===rawWater||(broadShared&&sharedWaterName(value)===sharedName);
 const listedWater=listingLocations?.waters.some(id=>sameAdvertisedWater(fishingPlaceById(id)?.name??id));
 if(place&&sharedName&&!validPlace)unavailableFilter=true;
 const plainWater=(broadShared&&(useAnglerTrips||browseLocations))||listedWater||facets.some(entry=>entry.waters.some(sameAdvertisedWater))||
  scopedCharters.some(offer=>(offer.waterway&&sameAdvertisedWater(offer.waterway))||offer.waters?.some(sameAdvertisedWater));
 const registeredPorts=useAnglerTrips?tripDeparturePorts
  .filter(port=>state==='All'||port.state===(state==='Oregon'?'OR':'WA')).map(port=>port.name):[];
 const ports=browseLocations&&(rawPort||rawWater)?[
  ...directoryDeparturePorts(entries,state,useAnglerTrips),...scopedCharters.flatMap(charterDeparturePorts),...registeredPorts,
 ]:[];
 const portState=state==='Washington'?'WA':state==='Oregon'?'OR':undefined;
 const legacyPort=!rawPort&&!place&&!placeByName&&!plainWater&&rawWater.length<=256&&matchesDeparturePort(ports,rawWater,portState);
 const selectedPort=legacyPort?rawWater:rawPort.length<=256&&matchesDeparturePort(ports,rawPort,portState)?rawPort:undefined;
 const departurePort=selectedPort&&canonicalDepartureName(selectedPort,portState);
 if(browseLocations&&(params.getAll('port').length>1||(rawPort&&!departurePort)||
  (portState==='WA'&&!place&&!placeByName&&!plainWater&&oregonDepartureTown(rawWater))))unavailableFilter=true;
 const portLabel=canonicalDepartureName(rawWater,portState);
 const fallbackPort=!browseLocations&&(listingLocations?.ports.includes(portLabel)||tripFacets.some(entry=>entry.ports.includes(portLabel))||registeredPorts.includes(portLabel));
 const waterway=placeByName?placeByName.id:rawWater.length<=256&&(place?validPlace:plainWater)?rawWater:
  rawWater.length<=256&&fallbackPort?portLabel:'All advertised waters';
 const charterSpecies=scopedCharters.some(offer=>offer.species&&directorySpeciesLabels([offer.species]).includes(rawSpecies));
 const species=rawSpecies.length>0&&rawSpecies.length<=256&&((useAnglerTrips&&knownDirectorySpecies(rawSpecies))||charterSpecies||facets.some(entry=>directorySpeciesLabels(entry.species).includes(rawSpecies)))?rawSpecies:'All species';
 const rawMethod=directoryMethodSummary(methodParam);
 const method=methodGear?.label??(rawMethod&&rawMethod.length<=256&&(directoryCatalogMethodId(methodParam)||facets.some(entry=>entry.methods.some(label=>directoryMethodSummary(label)===rawMethod))||scopedCharters.some(offer=>offer.method&&directoryMethodSummary(offer.method)===rawMethod))?rawMethod:'All methods');
 const rawMonth=single('month');
 const month=tripFilters&&/^(?:[1-9]|1[0-2])$/.test(rawMonth)?Number(rawMonth):undefined;
 const count=filterDirectoryEntries(entries,{query,state,sourceZone:area,advertisedWater:waterway,departurePort,strictWater:browseLocations,species,method,...tripSelection,month,identityOnly,tackleDiscovery:tripDiscoveryEnabled,unavailableFilter},charters.flatMap(offer=>[offer.city,...(offer.portAliases??[]),...(offer.waters??[])])).length;
 const max=Math.max(1,Math.ceil(count/DIRECTORY_PAGE_SIZE));
 return {query,state,area,waterway,...(departurePort?{departurePort}:{}),species,method,...tripSelection,...(month?{month}:{}),...(unavailableFilter?{unavailableFilter}:{}),page:Math.min(requested,max)};
}
function appendDiscoveryParams(p:URLSearchParams,value:DirectoryState) {
 if(value.area!=='All areas')p.set('area',value.area);
 if(value.waterway!=='All advertised waters')p.set('water',value.waterway);
 if(value.departurePort)p.set('port',value.departurePort);
 if(value.species!=='All species')p.set('species',value.species);
 if(value.method!=='All methods')p.set('method',value.method);
 if(value.gear)p.set('gear',value.gear);
 if(value.features?.length)p.set('features',value.features.join(','));
 if(value.boat){
  p.set('boatMake',value.boat.make);
  if(value.boat.model)p.set('boatModel',value.boat.model);
 }
 if(value.firstTimers)p.set('firstTimers','1');
 if(value.minBoatLengthFt)p.set('minBoatLength',String(value.minBoatLengthFt));
 if(value.electronics){
  p.set('electronicsCategory',value.electronics.categoryId);
  if(value.electronics.brand)p.set('electronicsBrand',value.electronics.brand);
  if(value.electronics.productId)p.set('electronicsModel',value.electronics.productId);
 }
 if(value.rod){
  p.set('rodBrand',value.rod.brand);
  if(value.rod.model)p.set('rodModel',value.rod.model);
 }
 if(value.reel){
  p.set('reelBrand',value.reel.brand);
  if(value.reel.model)p.set('reelModel',value.reel.model);
 }
 if(value.month)p.set('month',String(value.month));
 if(value.unavailableFilter)p.set('unavailable','1');
}
export function directoryUrl(value:DirectoryState, path:'/'|'/guides'='/guides'):string {
 const p=new URLSearchParams();
 if(value.query)p.set('q',value.query);
 if(value.state!=='All')p.set('state',value.state);
 appendDiscoveryParams(p,value);
 if(value.page>1)p.set('page',String(value.page));
 const query=p.toString();return path+(query?'?'+query:'');
}
/** Only accept a known search page with single-valued search parameters. */
export function safeDirectoryReturn(value:string|null):string {
 if(!value||value.length>2048||/[\u0000-\u001f\u007f\\#]/.test(value))return '/guides';
 const path=value.split('?',1)[0];
 if(path!=='/guides'&&path!=='/')return '/guides';
 try {
  const url=new URL(value,'https://directory.invalid');
  if(url.origin!=='https://directory.invalid'||url.pathname!==path)return '/guides';
  for(const key of url.searchParams.keys())if(!keys.has(key)||url.searchParams.getAll(key).length!==1)return '/guides';
  return url.pathname+url.search;
 }catch{return '/guides'}
}
