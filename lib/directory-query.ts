import {isRetiredFishingOption, matchingFishingGearIds, projectFishingOptionIds, projectFishingTripTargets, resolveFishingOptionId, resolveFishingSearchOptionId, selectableFishingOptions} from './captain-fishing/catalog.mjs';
import type {AnglerTrip,DirectoryBoat,DirectoryEntry,DirectoryTackle} from './directory';
import {fishingPlaceById,resolveFishingPlace,searchFishingRegions,searchNamedWaters,sharedWaterName} from './trip-features/waters.mjs';
import {canonicalDepartureName,oregonDepartureTown,oregonTownDepartures,equipmentCatalog,matchEquipmentBrand,matchEquipmentModel,publicBoatEquipment,riverDeparturePorts,selectableSpeciesLabels,tripDeparturePorts} from './trip-features/catalog.mjs';
import {getMarineElectronicsProduct,marineElectronicsCatalog,matchMarineElectronicsProduct} from './trip-features/marine-electronics.mjs';
import type {CaptainTrip} from './public-captain-trips';

export {oregonDepartureTown};

export type DirectoryElectronicsFilter={categoryId:string;brand?:string;productId?:string};

export type DirectoryTripFilters={
 gear?:string;
 features?:string[];
 boat?:DirectoryBoat;
 firstTimers?:true;
 minBoatLengthFt?:number;
 electronics?:DirectoryElectronicsFilter;
 rod?:DirectoryTackle;
 reel?:DirectoryTackle;
};

export type DirectoryFilters=DirectoryTripFilters&{state:string;sourceZone:string;advertisedWater:string;departurePort?:string;strictWater?:boolean;query:string;species?:string;method?:string;month?:number;identityOnly?:boolean;tackleDiscovery?:boolean;unavailableFilter?:boolean};

export function hasDirectoryTripFilters(filters:DirectoryTripFilters):boolean {
 return Boolean(filters.gear||filters.features?.length||filters.boat||filters.firstTimers||filters.minBoatLengthFt||filters.electronics||filters.rod||filters.reel);
}

export function directoryBoatLength(value:unknown):number|undefined {
 if(typeof value==='number'&&value>=4&&value<=200&&Math.round(value*10)/10===value)return value;
}

/** Search expansions only. These do NOT add identity aliases or credential evidence. */
const nicknameFamilies=[
 ['william','bill','billy'],['robert','rob','bob','bobby'],['charles','charlie','chuck'],
 ['daniel','dan','danny'],['james','jim','jimmy'],['richard','rich','rick','dick'],
 ['edward','ed','eddie'],['michael','mike','mikey'],['christopher','chris'],
 ['joseph','joe','joey'],['david','dave'],['thomas','tom','tommy'],
 ['nicholas','nick','nicky'],['anthony','tony'],['andrew','andy'],
 ['alexander','alex'],['benjamin','ben','benny'],['samuel','sam','sammy'],['walter','walt'],
];
export function normalizeGuideSearch(value:string):string {
 return value.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase()
  .replace(/['’]/g,'').replace(/[^\p{L}\p{M}\p{N}]+/gu,' ').trim().replace(/\s+/g,' ');
}
const nicknameLookup=new Map(nicknameFamilies.flatMap(group=>group.map(name=>[name,group] as const)));
const fisheryAliases = [
 ['Salmon'], ['Chinook Salmon','chinook','king salmon','spring chinook','springer'],
 ['Coho Salmon','coho','silver salmon'], ['Sockeye Salmon','sockeye','red salmon'],
 ['Pink Salmon','pink salmon fishing','humpy','humpback salmon'], ['Chum Salmon','dog salmon'],
 ['Ocean salmon','marine salmon','ocean salmon fishing'], ['Buoy 10 salmon'],
 ['Steelhead','steelhead trout','sea-run rainbow trout'],
 ['Trout'], ['Rainbow trout','rainbow trout fishing'], ['Redband trout','redband'],
 ['Cutthroat trout','coastal cutthroat trout'], ['Sea-run cutthroat','sea-run cutthroat trout'],
 ['Brown trout'], ['Brook trout','brookie'], ['Lake trout','mackinaw','mackinaw trout'], ['Bull trout'],
 ['Kokanee','kokanee salmon','landlocked sockeye'], ['Whitefish'], ['Mountain whitefish'], ['Lake whitefish'],
 ['Burbot','freshwater ling'], ['American shad','shad','shad fishing','American shad fishing'],
 ['Sturgeon'], ['White sturgeon'], ['Green sturgeon'], ['Walleye'], ['Panfish','pan fish'],
 ['Perch'], ['Yellow perch'], ['Crappie'], ['Bluegill'], ['Catfish'], ['Channel catfish'],
 ['Carp','carp fishing'], ['Northern pike','pike'],
 ['Bass','freshwater bass'], ['Smallmouth bass','smallmouth','small mouth bass','smallmouths','smallies'],
 ['Largemouth bass','largemouth','large mouth bass','largemouths'], ['Spotted bass'],
 ['Striped bass','stripers','striper'], ['Hybrid striped bass','wiper','wipers'],
 ['Tiger muskie','tiger muskies','tiger musky','tiger muskellunge','muskie','musky','muskellunge'],
 ['Tuna'], ['Albacore tuna','albacore'], ['Halibut','Pacific halibut'],
 ['Sablefish (black cod)','sablefish','black cod','blackcod','black cod sablefish'],
 ['Bottom fishing','bottomfish','bottom fish','bottomfishing','groundfish fishing','ground fishing','groundfish'],
 ['Rockfish','rock fish'], ['Black rockfish'], ['Canary rockfish'], ['Copper rockfish'],
 ['Yellowtail rockfish'], ['Quillback rockfish'], ['Vermilion rockfish'], ['China rockfish'],
 ['Blue rockfish'], ['Deacon rockfish'], ['Widow rockfish'], ['Bocaccio','bocaccio rockfish'],
 ['Lingcod','ling cod'], ['Cabezon'], ['Greenling'], ['Kelp greenling'], ['Pacific cod'],
 ['Flatfish'], ['Flounder','flounder fishing'], ['Starry flounder'], ['Sole'],
 ['Surfperch','surf perch'], ['Redtail surfperch','red-tailed surfperch','redtail surf perch'],
 ['Squid','squid fishing','squid jigging','squidding'],
 ['Crabbing','crab','crab fishing','crab catching','Dungeness crabbing'], ['Dungeness crab'],
 ['Shrimping','shrimp fishing','prawning','shrimp'], ['Spot shrimp','spot prawn','spot prawns'],
 ['Clamming','clam digging'], ['Razor clamming','razor clam digging'], ['Bay clamming','bay clam digging'],
 ['Geoduck'], ['Oyster gathering'], ['Mussel gathering'],
];
const canonicalLabels = new Map(fisheryAliases.flatMap(group=>
 group.map(alias=>[normalizeGuideSearch(alias),group[0]] as const)));
const broadSpecies = new Map([
 ['Tuna',['Albacore tuna']],
 ['Bass',['Smallmouth bass','Largemouth bass','Spotted bass']],
 ['Trout',['Rainbow trout','Redband trout','Cutthroat trout','Sea-run cutthroat','Brown trout','Brook trout','Lake trout','Bull trout']],
 ['Sturgeon',['White sturgeon','Green sturgeon']],
 ['Panfish',['Perch','Yellow perch','Crappie','Bluegill']], ['Perch',['Yellow perch']],
 ['Catfish',['Channel catfish']], ['Whitefish',['Mountain whitefish','Lake whitefish']],
 ['Rockfish',['Black rockfish','Canary rockfish','Copper rockfish','Yellowtail rockfish','Quillback rockfish',
  'Vermilion rockfish','China rockfish','Blue rockfish','Deacon rockfish','Widow rockfish','Bocaccio']],
 ['Greenling',['Kelp greenling']], ['Flatfish',['Flounder','Starry flounder','Sole']], ['Flounder',['Starry flounder']],
 ['Surfperch',['Redtail surfperch']], ['Crabbing',['Dungeness crab']],
 ['Shrimping',['Spot shrimp']], ['Clamming',['Razor clamming','Bay clamming']],
]);
/** One concept, one choice: these labels stay searchable (and old links keep working) but are not menu choices
 *  while the label they fold into is one. */
const foldedSpeciesChoices = new Map([['Dungeness crab','Crabbing']]);
function menuFoldedSpecies(available:string[]):string[] {
 return [...foldedSpeciesChoices].filter(([,into])=>available.includes(into)).map(([label])=>label);
}
const commonSpeciesGroups = [
 {label:'Coast and Puget Sound',choices:['Tuna','Halibut','Rockfish','Lingcod','Surfperch','Crabbing','Shrimping','Clamming','Squid']},
 {label:'Salmon and trout',choices:['Salmon','Chinook Salmon','Steelhead','Trout','Kokanee']},
 {label:'Rivers and lakes',choices:['Bass','Striped bass','Tiger muskie','American shad','Sturgeon','Walleye','Panfish']},
];

/** Show regional choices backed by current results. Keep older, more specific URL selections usable. */
export function directorySpeciesMenu(available:string[],selected:string,includeAllDocumented=false) {
 const selectable=selectableSpeciesLabels(available);
 const groups=commonSpeciesGroups.map(({label,choices})=>({label,choices:choices.filter(choice=>selectable.includes(choice))}));
 const common=new Set(groups.flatMap(group=>group.choices));
 const folded=menuFoldedSpecies(selectable);
 const other=selectable.filter(choice=>!common.has(choice)&&!folded.includes(choice)&&(includeAllDocumented||choice==='Sablefish (black cod)'));
 if(other.length)groups.push({label:'Other species',choices:other});
 const displayed=groups.flatMap(group=>group.choices);
 return {
  groups:groups.filter(group=>group.choices.length),
  selectedOnly:available.includes(selected)&&!displayed.includes(selected),
 };
}
export function canonicalFisheryLabel(value:string):string {
 const normalized=normalizeGuideSearch(value);
 return canonicalLabels.get(normalized) ?? value;
}
export function knownDirectorySpecies(value:string):boolean {
 return canonicalLabels.has(normalizeGuideSearch(value));
}
const methodLabels = new Map(selectableFishingOptions('method').map(({id,label})=>[id,label]));
export const directoryGearOptions = selectableFishingOptions('gear');
export function directoryGearOption(value:string) {
 const id=resolveFishingOptionId(value,'gear');
 return directoryGearOptions.find(option=>option.id===id);
}
export function directorySearchGearOption(value:string) {
 const id=resolveFishingSearchOptionId(value,'gear');
 return directoryGearOptions.find(option=>option.id===id);
}

function directoryExactElectronicsProduct(value:string) {
 return directorySearchGearOption(value)?undefined:matchMarineElectronicsProduct(value);
}

const electronicsCategoryIds=[...new Set(marineElectronicsCatalog.map(product=>product.categoryId))];

export const directoryElectronicsCategories=electronicsCategoryIds.map(id=>({
 id,label:directoryGearOption(id)?.label??id.split('-').join(' '),
}));

export function directoryElectronicsBrands(categoryId:string):string[] {
 return [...new Set(marineElectronicsCatalog.filter(product=>product.categoryId===categoryId).map(product=>product.brand))].sort();
}

export function directoryElectronicsSelection(categoryId:string,brand='',productId=''):DirectoryElectronicsFilter|undefined {
 if(!electronicsCategoryIds.some(id=>id===categoryId))return;
 const canonicalBrand=brand?directoryElectronicsBrands(categoryId).find(value=>value.toLowerCase()===brand.toLowerCase()):undefined;
 if(brand&&!canonicalBrand)return;
 if(productId){
  const product=getMarineElectronicsProduct(productId);
  if(!product||product.categoryId!==categoryId||(canonicalBrand&&product.brand!==canonicalBrand))return;
 }
 return {categoryId,...(canonicalBrand?{brand:canonicalBrand}:{}),...(productId?{productId}:{})};
}

export const directoryBoatMakes = equipmentCatalog.boat;

export function directoryBoatSelection(make:string,model=''):DirectoryBoat|undefined {
 const boat=publicBoatEquipment({brand:make,model});
 if(!boat||(model&&!boat.model))return;
 return {make:boat.brand,...(boat.model?{model:boat.model}:{})};
}

function directoryBoatQuery(query:string):DirectoryBoat|undefined {
 const make=directoryBoatSelection(query);
 if(make)return make;
 const words=query.trim().split(/\s+/);
 for(let i=1;i<words.length;i++){
  const boat=directoryBoatSelection(words.slice(0,i).join(' '),words.slice(i).join(' '));
  if(boat)return boat;
 }
}

function matchesBoat(actual:DirectoryBoat|undefined,selected:DirectoryBoat):boolean {
 return actual?.make===selected.make&&(!selected.model||actual.model===selected.model);
}

export type DirectoryTackleKind='rod'|'reel';
const tackleKinds=['rod','reel'] as const;
const normalizeTackle=(value:string)=>value.normalize('NFKD').toLowerCase().replace(/[^a-z0-9+]/g,'');

export function directoryTackleSelection(kind:DirectoryTackleKind,brand:string,model=''):DirectoryTackle|undefined {
 const group=matchEquipmentBrand(kind,brand);
 if(!group)return;
 if(!model)return {brand:group.brand};
 const canonical=group.models.find(value=>normalizeTackle(value)===normalizeTackle(model))??
  (group.modelAliases?matchEquipmentModel(group,model):undefined);
 return canonical?{brand:group.brand,model:canonical}:undefined;
}

type TackleQuery=DirectoryTackle&{kind:DirectoryTackleKind};
const tackleQueries=new Map<string,TackleQuery[]>();
function indexTackle(label:string,choice:TackleQuery){
 const key=normalizeTackle(label);
 if(!key)return;
 const existing=tackleQueries.get(key);
 if(existing){
  if(!existing.includes(choice))existing.push(choice);
 }else tackleQueries.set(key,[choice]);
}
for(const kind of tackleKinds){
 for(const {brand,aliases,models,modelAliases} of equipmentCatalog[kind]){
  const names=[brand,...aliases];
  const make={kind,brand};
  for(const name of names)indexTackle(name,make);
  for(const model of models){
   const exact={kind,brand,model};
   for(const label of [model,...(modelAliases?.[model]??[])]){
    indexTackle(label,exact);
    for(const name of names)indexTackle(name+' '+label,exact);
   }
  }
 }
}

function tackleQuery(value:string):readonly TackleQuery[]|undefined {
 const exact=tackleQueries.get(normalizeTackle(value));
 if(exact)return exact;
 const qualifier=value.trim().match(/^(rods?|reels?)\s+(.+)$|^(.+?)\s+(rods?|reels?)$/i);
 if(!qualifier)return;
 const kind=(qualifier[1]??qualifier[4]).toLowerCase().replace(/s$/,'');
 return tackleQueries.get(normalizeTackle(qualifier[2]??qualifier[3]))?.filter(choice=>choice.kind===kind);
}

export function isDirectoryTackleQuery(value:string):boolean {
 return Boolean(tackleQuery(value)?.length)&&!isKnownFishery(value);
}

function matchesTackle(kind:DirectoryTackleKind,actual:readonly DirectoryTackle[]|undefined,selected:DirectoryTackle):boolean {
 const members=selected.model?matchEquipmentBrand(kind,selected.brand)?.modelFamilies?.[selected.model]:undefined;
 return actual?.some(item=>item.brand===selected.brand&&
  (!selected.model||item.model===selected.model||Boolean(item.model&&members?.includes(item.model))))??false;
}

export {isRetiredFishingOption};
export function directoryCatalogMethodId(value:string) {
 return resolveFishingOptionId(value,'method')??resolveFishingOptionId(canonicalFisheryLabel(value),'method');
}
export function directoryMethodSummary(value:string):string|undefined {
 if(isRetiredFishingOption(value)||directoryGearOption(value))return undefined;
 const id=directoryCatalogMethodId(value);
 return id?methodLabels.get(id):value;
}
// Historical method links could select explicitly sourced equipment. The new
// forward-facing sonar option has always required a published trip tag.
export function directorySourcedMethodLabel(value:string):string|undefined {
 const gear=directoryGearOption(value);
 if(gear)return ['fishfinders','gps-anchor','downriggers','electric-fishing-reels'].includes(gear.id)?gear.label:undefined;
 return directoryMethodSummary(value);
}
export function directoryTripSummary(value:string):string|undefined {
 const label=canonicalFisheryLabel(value);
 if(label==='Clamming'&&isRetiredFishingOption(value,'method'))return label;
 return isRetiredFishingOption(value)||directoryGearOption(value)?undefined:value;
}
export function directoryMethodGroups(sourcedLabels:string[]) {
 const otherMethods=sourcedLabels.map(directoryMethodSummary).filter((label):label is string=>Boolean(label));
 return {methods:[...new Set([...methodLabels.values(),...otherMethods])].sort(),gear:directoryGearOptions.map(option=>option.label)};
}
function knownDirectoryFishingOption(value:string):boolean {
 return Boolean(directorySearchGearOption(value)||directoryCatalogMethodId(value)||isRetiredFishingOption(value));
}
function isKnownFishery(value:string):boolean {
 return knownDirectoryFishingOption(value)||canonicalLabels.has(normalizeGuideSearch(value))||broadSpecies.has(canonicalFisheryLabel(value));
}
export function matchesFisherySearch(query:string,offerings:string[],methods:string[]=offerings,gearIds:string[]=[]):boolean|null {
 const gear=directorySearchGearOption(query);
 if(gear)return matchingFishingGearIds(gearIds).includes(gear.id);
 const label=canonicalFisheryLabel(query);
 if(isRetiredFishingOption(query)&&!canonicalLabels.has(normalizeGuideSearch(query)))return false;
 const method=directoryCatalogMethodId(query);
 if(method){
  if(methods.some(value=>directoryCatalogMethodId(value)===method))return true;
  // Free text can also name a fishery, such as squidding.
  if(label===methodLabels.get(method)||!canonicalLabels.has(normalizeGuideSearch(query)))return false;
 }
 if(!isKnownFishery(query))return null;
 const accepted=[label,...(broadSpecies.get(label)??[])];
 return offerings.some(value=>accepted.includes(canonicalFisheryLabel(value)));
}

/** Canonical selectable option for legacy directory consumers. */
export function knownDirectoryMethod(value:string) {
 const id=resolveFishingOptionId(value)??directoryCatalogMethodId(value);
 return selectableFishingOptions().find(option=>option.id===id);
}
export function directoryMethodLabel(value:string):string {
 return knownDirectoryMethod(value)?.label??canonicalFisheryLabel(value);
}

const fisheryPlaceAliases=new Map([['mayfield lake',['lake mayfield']]]);
export function fisheryAtPort(query:string,cities:string[],method?:string,species?:string) {
 const search=normalizeGuideSearch(query);
 const selected=[method,species].find(value=>value&&isKnownFishery(value));
 for(const city of new Set(cities.flatMap(city=>city.split(' or ')).map(normalizeGuideSearch))){
  const town=oregonDepartureTown(city);
  for(const place of town?[town.name,...town.aliases].map(normalizeGuideSearch):[city,...(fisheryPlaceAliases.get(city)??[])]){
   const term=search.startsWith(place+' ')?search.slice(place.length+1):search.endsWith(' '+place)?search.slice(0,-place.length-1):'';
   if(place===search&&selected)return {city,term:selected};
   if(term==='buoy 10')return {city,term:'buoy 10 salmon'};
   if(isKnownFishery(term))return {city,term};
  }
 }
 return null;
}

type ScopedOffering=NonNullable<DirectoryEntry['fisheryOfferings']>[number];
function offeringPlaces(item:ScopedOffering):string[] {
 return [item.city,...(item.aliases??[]),item.relationship?.waterway].filter((value):value is string=>Boolean(value));
}
function sourcedOfferings(entry:DirectoryEntry):ScopedOffering[] {
 return entry.fisheryOfferings??entry.locatedOfferings??[];
}
function inJurisdiction(item:ScopedOffering,state:string):boolean {
 return state==='All'||!item.state||state===(item.state==='OR'?'Oregon':'Washington');
}
export function locatedGuidePorts(entries:DirectoryEntry[]):string[] {
 return entries.flatMap(entry=>sourcedOfferings(entry).flatMap(offeringPlaces));
}
function sourcedDepartures(item:ScopedOffering):string[] {
 // These location fields can also hold named fishing waters in historical rows.
 return [item.city,...(item.aliases??[])].filter((name):name is string=>Boolean(name&&
  !resolveFishingPlace(name,item.state)&&
  normalizeGuideSearch(name)!==normalizeGuideSearch(item.relationship?.waterway??''))).map(name=>canonicalDepartureName(name,item.state));
}

export function charterDeparturePorts(offer:{city:string;state?:string;portAliases?:string[];operatorBaseOnly?:boolean}):string[] {
 return offer.operatorBaseOnly?[]:[...new Set([...offer.city.split(' or '),...(offer.portAliases??[])].map(name=>canonicalDepartureName(name,offer.state==='Washington'?'WA':'OR')))];
}

// Only unambiguous names identify the same port. Never use an alias as evidence of departure.
const portByName=new Map<string,(typeof tripDeparturePorts)[number]|null>();
for(const port of tripDeparturePorts){
 for(const alias of [port.name,...port.aliases]){
  const key=normalizeGuideSearch(alias);
  const existing=portByName.get(key);
  portByName.set(key,existing===undefined||existing===port?port:null);
 }
}

export function matchesDeparturePort(ports:string[],selection:string,state?:'OR'|'WA'):boolean {
 if(state==='WA'&&oregonDepartureTown(selection))return false;
 const term=normalizeGuideSearch(selection);
 const known=portByName.get(term);
 return ports.some(port=>{
  const name=normalizeGuideSearch(port);
  return name===term||Boolean(known&&portByName.get(name)===known);
 });
}

export function liveBaitTunaFilters<T extends {query:string;species?:string;method?:string;departurePort?:string}>(filters:T):T|null {
 if(!/bait/i.test(filters.query))return filters;
 const query=normalizeGuideSearch(filters.query);
 const pair=/\b(?:live ?bait(?: fishing)?(?: for)? (albacore(?: tuna)?|tuna)|(albacore(?: tuna)?|tuna)(?: fishing)?(?: on| with| using)? live ?bait(?: fishing)?)\b/.exec(query);
 if(!pair)return filters;
 const target=canonicalFisheryLabel(pair[1]??pair[2]);
 const remainder=query.replace(pair[0],'').trim().replace(/^(?:out of|from|off|in|at) /,'');
 const port=portByName.get(remainder);
 if(remainder&&!port)return filters;
 if(filters.method&&filters.method!=='All methods'&&directoryCatalogMethodId(filters.method)!=='live-bait-fishing')return null;
 const selected=filters.species;
 if(selected&&selected!=='All species'&&!directorySpeciesLabels([target]).includes(selected)&&!directorySpeciesLabels([selected]).includes(target))return null;
 if(port&&filters.departurePort&&!matchesDeparturePort([port.name],filters.departurePort))return null;
 return {...filters,query:'',method:'Live-bait fishing',species:selected&&directorySpeciesLabels([selected]).includes(target)?selected:target,
  ...(port?{departurePort:port.name}:{})};
}

export function directoryDeparturePorts(entries:DirectoryEntry[], state:string, includeAnglerTrips:boolean):string[] {
 const reported=entries.flatMap(entry=>[
  ...sourcedOfferings(entry).filter(item=>inJurisdiction(item,state)).flatMap(sourcedDepartures),
  ...captainTripFacets(entry,state).ports,
  ...(includeAnglerTrips?anglerTripFacets(entry,state).ports:[]),
  ...(entry.editorialFacts??[]).filter(row=>state==='All'||row.jurisdiction===scopeCode(state)).flatMap(row=>(row.departurePorts??[]).map(port=>canonicalDepartureName(port,row.jurisdiction))),
 ]);
 const riverLaunches=[...riverDeparturePorts,...oregonTownDepartures].filter(port=>state==='All'||port.state===scopeCode(state)).map(port=>port.name);
 return [...new Set([...reported,...riverLaunches])];
}
export function directorySpeciesLabels(species:string[]=[]):string[] {
 const labels=species.map(canonicalFisheryLabel);
 return [...new Set([...labels,...[...broadSpecies].filter(([,specific])=>specific.some(label=>labels.includes(label))).map(([broad])=>broad)])];
}
function offeringFacets(item:ScopedOffering) {
 return {
  species:item.kind==='species'?item.value:item.relationship?.species,
  method:item.kind==='method'?item.value:item.relationship?.method,
  trip:item.kind==='trip_type'?item.value:undefined,
  waterway:item.relationship?.waterway,
 };
}
export function directoryFisheryFacets(entry:DirectoryEntry,state:string) {
 const all={species:entry.advertisedSpecies??[],methods:entry.advertisedMethods??[],trips:entry.advertisedTrips??[],waters:entry.advertisedWaters};
 if(state==='All'||!entry.fisheryOfferings)return all;
 const sourced=entry.fisheryOfferings;
 const native=entry.states.includes(state as 'Oregon'|'Washington');
 const local=sourced.filter(item=>item.state?inJurisdiction(item,state):native).map(offeringFacets);
 const scoped=sourced.filter(item=>item.state).map(offeringFacets);
 const select=(key:keyof ReturnType<typeof offeringFacets>,values:string[])=>values.filter(label=>
  local.some(item=>item[key]===label)||(native&&!scoped.some(item=>item[key]===label)));
 return {species:select('species',all.species),methods:select('method',all.methods),trips:select('trip',all.trips),waters:select('waterway',all.waters)};
}
function listingInState(entry:DirectoryEntry,state:string,includeFishery:boolean):boolean {
 return state==='All'||entry.states.includes(state as 'Oregon'|'Washington')||
  entry.operatingStates?.some(region=>region===state)===true||
  (includeFishery&&sourcedOfferings(entry).some(item=>item.state&&inJurisdiction(item,state)));
}
export function directoryEntryInState(entry:DirectoryEntry,state:string,includeFishery=false):boolean {
 const code=scopeCode(state);
 return listingInState(entry,state,includeFishery)||(includeFishery&&(
   (entry.captainEvidence??entry.captainTrips)?.some(trip=>trip.jurisdiction===code)===true||
   entry.anglerTrips?.some(trip=>trip.jurisdiction===code)===true
 ));
}
/** Bounded optimal-string-alignment distance: insertion, deletion, substitution, adjacent swap. */
function closeSpelling(a:string,b:string,max:number):boolean {
 if(Math.abs(a.length-b.length)>max)return false;
 let older:number[]=[],previous=Array.from({length:b.length+1},(_,i)=>i);
 for(let i=1;i<=a.length;i++){
  const row=[i];
  for(let j=1;j<=b.length;j++){
   row[j]=Math.min(row[j-1]+1,previous[j]+1,previous[j-1]+(a[i-1]===b[j-1]?0:1));
   if(i>1&&j>1&&a[i-1]===b[j-2]&&a[i-2]===b[j-1])row[j]=Math.min(row[j],older[j-2]+1);
  }
  if(Math.min(...row)>max)return false;
  older=previous;previous=row;
 }
 return previous[b.length]<=max;
}
type SearchIndex={identity:string[];context:string[];tokens:string[];contextTokens:string[];claimOnlyTokens:Set<string>;firstName:string;id:string};
const cache=new WeakMap<DirectoryEntry,SearchIndex>();
function indexFor(entry:DirectoryEntry):SearchIndex {
 let index=cache.get(entry);if(index)return index;
 const identity=[entry.name,entry.business??'',...entry.searchAliases].map(normalizeGuideSearch).filter(Boolean);
 const context=[...entry.areas,...entry.advertisedWaters,...(entry.advertisedSpecies??[]),...(entry.advertisedMethods??[]).flatMap(label=>directoryMethodSummary(label)??[]),...(entry.advertisedTrips??[]).flatMap(label=>directoryTripSummary(label)??[])].map(normalizeGuideSearch).filter(Boolean);
 // Words that are in the context only through an unverified public-page claim. A one or two letter fragment of a
 // name search ("T.J.") must not reach a listing through them; whole words and longer prefixes still do.
 const claims=entry.publicPageClaims,claimed=new Set(claims?[...claims.species,...claims.waters,...claims.methods]:[]);
 const words=(values:string[])=>values.map(normalizeGuideSearch).filter(Boolean).flatMap(value=>value.split(' '));
 const editorialWords=new Set(words([...entry.areas,...[...entry.advertisedWaters,...(entry.advertisedSpecies??[])].filter(value=>!claimed.has(value)),
  ...(entry.advertisedMethods??[]).filter(value=>!claimed.has(value)).flatMap(label=>directoryMethodSummary(label)??[]),...(entry.advertisedTrips??[]).flatMap(label=>directoryTripSummary(label)??[])]));
 const claimOnlyTokens=new Set(claims?[...new Set(context.flatMap(value=>value.split(' ')))].filter(token=>!editorialWords.has(token)):[]);
 index={identity,context,tokens:[...new Set(identity.flatMap(value=>value.split(' ')))],contextTokens:[...new Set(context.flatMap(value=>value.split(' ')))],claimOnlyTokens,firstName:normalizeGuideSearch(entry.name).split(' ')[0],id:entry.id.toLowerCase()};
 cache.set(entry,index);return index;
}
function matchesBusinessKeyword(entry:DirectoryEntry,query:string):boolean {
 if(!entry.business||!entry.businessSearchKeywords?.length)return false;
 const business=normalizeGuideSearch(entry.business);
 return entry.businessSearchKeywords.some(({value,variants})=>[value,...(variants??[])].some(alias=>{
  const keyword=normalizeGuideSearch(alias);
  if(query===keyword)return true;
  const businessTerm=query.startsWith(keyword+' ')?query.slice(keyword.length+1):
   query.endsWith(' '+keyword)?query.slice(0,-keyword.length-1):'';
  return Boolean(businessTerm&&business.startsWith(businessTerm));
 }));
}
/** Lower scores mean closer matches. Null means at least one query term is unsupported. */
export function guideSearchScore(entry:DirectoryEntry,query:string,identityOnly=false):number|null {
 const raw=query.trim().toLowerCase();if(!raw)return 0;
 const index=indexFor(entry);
 // Registration/WA IDs must never be silently corrected to another identity.
 if(/^(og[.\s-]?\d|wa[.\s-]?\d)/i.test(raw))return index.id===raw?0:index.id.startsWith(raw)?1:null;
 const needle=normalizeGuideSearch(raw);if(!needle)return null;
 if(!identityOnly){
  const fishery=matchesFisherySearch(needle,[...(entry.advertisedSpecies??[]),...(entry.advertisedMethods??[]),...(entry.advertisedTrips??[])],entry.advertisedMethods??[]);
  if(fishery!==null)return fishery?30:null;
 }
 if(index.identity.includes(needle)||matchesBusinessKeyword(entry,needle))return 0;
 if(index.identity.some(value=>value.startsWith(needle)))return 1;
 if(index.identity.some(value=>value.includes(needle)))return 2;
 const terms=[...new Set(needle.split(' '))];
 // Bound work on pasted text. Every supported term still has to match.
 if(terms.length>12||terms.some(term=>term.length>80))return null;
 let worst=0,total=0;
 for(const term of terms){
  let cost:number|null=null;
  if(index.tokens.includes(term))cost=0;
  else if(index.tokens.some(token=>token.startsWith(term)))cost=1;
  else if(nicknameLookup.get(term)?.includes(index.firstName))cost=2;
  else if(!identityOnly&&index.contextTokens.includes(term))cost=3;
  else if(!identityOnly&&index.contextTokens.some(token=>token.startsWith(term)&&(term.length>=3||!index.claimOnlyTokens.has(token))))cost=4;
  else if(term.length>=4){
   const distance=term.length>=7?2:1;
   if(index.tokens.some(token=>token.length>=4&&closeSpelling(term,token,distance)))cost=5;
   else if(!identityOnly&&index.contextTokens.some(token=>token.length>=4&&closeSpelling(term,token,distance)))cost=6;
  }
  if(cost===null)return null;
  worst=Math.max(worst,cost);total+=cost;
 }
 return 10+worst*10+total/terms.length;
}

function matchesCaptainTripFishery(query:string,species:string[],methods:string[],gearIds:string[]):boolean|null {
 if(query==='dungeness crabbing')return species.includes('Dungeness crab');
 return matchesFisherySearch(query,species,methods,gearIds);
}

function scopeCode(state:string):'OR'|'WA'|undefined {
 return state==='Oregon'?'OR':state==='Washington'?'WA':undefined;
}

/** A region matches a documented child. A lake never matches another water in the same region. */
export function matchesDirectoryWater(value:string, selection:string, jurisdiction?:'OR'|'WA'):boolean {
 const selectedPlace=fishingPlaceById(selection);
 if(selectedPlace&&jurisdiction&&selectedPlace.state!==jurisdiction)return false;
 const sourcePlace=fishingPlaceById(value);
 if(sourcePlace&&jurisdiction&&sourcePlace.state!==jurisdiction)return false;
 const shared=sharedWaterName(selection);
 if(shared&&normalizeGuideSearch(selection)===normalizeGuideSearch(shared))return sharedWaterName(value)===shared;
 if(shared&&selectedPlace)return resolveFishingPlace(value,jurisdiction??selectedPlace.state)?.id===selectedPlace.id;
 if(normalizeGuideSearch(value)===normalizeGuideSearch(selection))return true;
 const place=resolveFishingPlace(value,jurisdiction);
 const selected=resolveFishingPlace(selection,jurisdiction);
 return Boolean(place&&selected&&(place.id===selected.id||place.parentWaterId===selected.id||place.regionIds.includes(selected.id)));
}

// Filtering a directory tests many rows against the same query. Only retain
// recent lookups and only use catalog results for locations actually on a trip.
const placeSearchCache=new Map<string,Set<string>>();
function partialPlaceMatch(waters:string[],query:string,state:'OR'|'WA'):boolean {
 if(query.length<3||!waters.length)return false;
 const key=state+'/'+query;
 let matches=placeSearchCache.get(key);
 if(!matches){
  matches=new Set([...searchNamedWaters(state,query),...searchFishingRegions(state,query)].map(place=>place.id));
  if(placeSearchCache.size>=24)placeSearchCache.delete(placeSearchCache.keys().next().value!);
  placeSearchCache.set(key,matches);
 }
 return matches.size>0&&waters.some(name=>{
  const place=resolveFishingPlace(name,state);
  return place!==undefined&&matches.has(place.id);
 });
}

function captainDepartures(trip:CaptainTrip) {
 // Directory trips are Oregon and Washington trips; a port in another state is not a directory departure.
 const ports=trip.tripFeatures?.ports?.filter((port):port is {state:'OR'|'WA';name:string}=>port.state===trip.jurisdiction)??[];
 return trip.launchArea?[...ports,{state:trip.jurisdiction,name:trip.launchArea}]:ports;
}

export function captainTripFacets(entry:DirectoryEntry,state:string) {
 if(entry.captainEvidence!==undefined)return captainEvidenceFacets(entry,state);
 const code=scopeCode(state);
 const local=(entry.captainTrips??[]).filter(trip=>!code||trip.jurisdiction===code);
 return {
  waters:local.map(trip=>trip.waterway),
  ports:local.flatMap(trip=>captainDepartures(trip).map(port=>canonicalDepartureName(port.name,port.state))),
  species:local.flatMap(trip=>projectFishingTripTargets(trip.species,trip.methodIds)),
  methods:local.flatMap(trip=>projectFishingOptionIds(trip.methodIds,'method').map(directoryMethodLabel)),
 };
}

function evidenceFacets(trips:AnglerTrip[]|undefined,state:string) {
 const code=scopeCode(state);
 const local=(trips??[]).filter(trip=>!code||trip.jurisdiction===code);
 return {
  waters:local.flatMap(trip=>trip.waters),
  ports:local.flatMap(trip=>trip.ports?.map(port=>canonicalDepartureName(port.name,port.state))??[]),
  species:local.flatMap(trip=>projectFishingTripTargets(trip.species,trip.methodIds)),
  methods:local.flatMap(trip=>projectFishingOptionIds(trip.methodIds,'method').map(directoryMethodLabel)),
 };
}

export function anglerTripFacets(entry:DirectoryEntry,state:string) {
 return evidenceFacets(entry.anglerTrips,state);
}

export function captainEvidenceFacets(entry:DirectoryEntry,state:string) {
 return evidenceFacets(entry.captainEvidence,state);
}

function projectedTripMatches(entry:DirectoryEntry, filters:DirectoryFilters, trip:AnglerTrip, title=''):boolean {
 if(filters.unavailableFilter)return false;
 const state=scopeCode(filters.state);
 if(state&&state!==trip.jurisdiction)return false;
 if(filters.sourceZone!=='All areas'&&!entry.areas.includes(filters.sourceZone))return false;
 // A departure named for a river or region is not evidence that the trip fished there.
 const departures=(trip.ports??[]).filter(port=>port.state===trip.jurisdiction).map(port=>port.name);
 if(filters.departurePort&&!matchesDeparturePort(departures,filters.departurePort,trip.jurisdiction))return false;
 const ports=departures.filter(name=>!resolveFishingPlace(name,trip.jurisdiction));
 const at=(selection:string,allowPort=true)=>trip.waters.some(water=>matchesDirectoryWater(water,selection,trip.jurisdiction))||
  (allowPort&&!resolveFishingPlace(selection,trip.jurisdiction)&&matchesDeparturePort(ports,selection,trip.jurisdiction));
 if(filters.advertisedWater!=='All advertised waters'&&!at(filters.advertisedWater,!filters.strictWater))return false;
 const targets=projectFishingTripTargets(trip.species,trip.methodIds);
 if(filters.species&&filters.species!=='All species'&&!directorySpeciesLabels(targets).includes(filters.species))return false;
 const methods=projectFishingOptionIds(trip.methodIds,'method').map(directoryMethodLabel);
 const methodGear=filters.method?directoryGearOption(filters.method):undefined;
 // Existing directory links also list the broad Crabbing activity as a method.
 const activityMatch=filters.method==='Crabbing'&&directorySpeciesLabels(targets).includes('Crabbing');
 if(filters.method&&filters.method!=='All methods'&&!methodGear&&!activityMatch&&!methods.includes(directoryMethodLabel(filters.method)))return false;
 const products=(trip.electronicsIds??[]).flatMap(id=>getMarineElectronicsProduct(id)??[]);
 const gear=matchingFishingGearIds([...trip.gearIds.filter(id=>id!=='onboard-restroom'),...products.map(product=>product.categoryId)]);
 if(trip.onboardRestroom===true)gear.push('onboard-restroom');
 if(filters.electronics){
  const {categoryId,brand,productId}=filters.electronics;
  if(brand||productId){
   if(!products.some(product=>product.categoryId===categoryId&&(!brand||product.brand===brand)&&(!productId||product.id===productId)))return false;
  }else if(!gear.includes(categoryId))return false;
 }
 if(methodGear&&!gear.includes(methodGear.id))return false;
 if(filters.gear&&!gear.includes(directorySearchGearOption(filters.gear)?.id??''))return false;
 if(filters.features?.some(feature=>!gear.includes(feature)))return false;
 if(filters.boat&&!matchesBoat(trip.boat,filters.boat))return false;
 if(filters.rod&&!matchesTackle('rod',trip.rods,filters.rod))return false;
 if(filters.reel&&!matchesTackle('reel',trip.reels,filters.reel))return false;
 if(filters.firstTimers&&trip.beginnerFriendly!==true)return false;
 if(filters.minBoatLengthFt&&(trip.boatLengthFt===undefined||trip.boatLengthFt<filters.minBoatLengthFt))return false;
 if(filters.month&&!trip.months.includes(filters.month))return false;
 const query=normalizeGuideSearch(filters.query).replace(/\bmixed (?:bottomfish|groundfish)\b/g,'bottom fishing');
 if(filters.identityOnly)return !query||guideSearchScore(entry,filters.query,true)!==null;
 if(!query||at(query))return true;
 const tackle=filters.tackleDiscovery?tackleQuery(filters.query):undefined;
 if(tackle?.length&&!isKnownFishery(filters.query))return tackle.some(item=>matchesTackle(item.kind,item.kind==='rod'?trip.rods:trip.reels,item));
 const boat=directoryBoatQuery(query);
 if(boat)return matchesBoat(trip.boat,boat);
 // A standalone model is resolved under this trip's make so shared model
 // names match each catalog make while normal guide and business search stays available.
 if(trip.boat?.model&&directoryBoatSelection(trip.boat.make,filters.query)?.model===trip.boat.model)return true;
 const productQuery=directoryExactElectronicsProduct(query);
 if(productQuery)return products.some(product=>product.id===productQuery.id);
 const fishery=(term:string)=>matchesCaptainTripFishery(term,targets,methods,gear);
 const exact=fishery(query);
 if(exact!==null)return exact;
 if(guideSearchScore(entry,filters.query,true)!==null)return true;
 const words=query.split(' ');
 if(partialPlaceMatch(trip.waters,query,trip.jurisdiction))return true;
 // A fishery can also be paired with a guide's name, a water alias or a launch port.
 const namesPlaceOrGuide=(term:string)=>at(term)||guideSearchScore(entry,term,true)!==null||
   partialPlaceMatch(trip.waters,term,trip.jurisdiction);
 for(let i=1;i<Math.min(words.length,13);i++){
  const left=words.slice(0,i).join(' '),right=words.slice(i).join(' ');
  if((fishery(left)===true&&namesPlaceOrGuide(right))||(fishery(right)===true&&namesPlaceOrGuide(left)))return true;
 }
 const atPort=fisheryAtPort(query,[...trip.waters,...ports],filters.method,filters.species);
 if(atPort)return !(trip.jurisdiction==='WA'&&oregonDepartureTown(atPort.city))&&fishery(atPort.term)===true;
 const context=normalizeGuideSearch([title,...trip.waters,...ports,...targets,...methods].join(' ')).split(' ');
 return words.every(term=>context.includes(term));
}

/** A combined search must be supported by a single publicly visible trip. */
export function matchingCaptainTrips(entry:DirectoryEntry,filters:DirectoryFilters):CaptainTrip[] {
 if(entry.captainEvidence!==undefined)return [];
 if(filters.identityOnly&&!hasDirectoryTripFilters(filters)&&!(filters.method&&directoryGearOption(filters.method)))return [];
 return (entry.captainTrips??[]).filter(trip=>projectedTripMatches(entry,filters,{...trip,onboardRestroom:trip.tripFeatures?.onboardRestroom,waters:[trip.waterway],ports:captainDepartures(trip)},trip.title));
}

function matchingEvidence(entry:DirectoryEntry,filters:DirectoryFilters,trips:AnglerTrip[]|undefined):AnglerTrip[] {
 if(filters.identityOnly&&!hasDirectoryTripFilters(filters)&&!(filters.method&&directoryGearOption(filters.method)))return [];
 return (trips??[]).filter(trip=>projectedTripMatches(entry,filters,trip));
}

export function matchingAnglerTrips(entry:DirectoryEntry,filters:DirectoryFilters):AnglerTrip[] {
 return matchingEvidence(entry,filters,entry.anglerTrips);
}

export function matchingCaptainEvidence(entry:DirectoryEntry,filters:DirectoryFilters):AnglerTrip[] {
 return matchingEvidence(entry,filters,entry.captainEvidence);
}

const firstTimerQueries = new Set([
 'beginner', 'beginners', 'beginner friendly', 'good for beginners', 'good with beginners',
 'first timer', 'first timers', 'first time angler', 'first time anglers',
 'good with first timers', 'good for first timers', 'first timer friendly',
 'good with first time anglers', 'good for first time anglers', 'beginners welcome',
]);

/** Public listing-level facts remain separate from guide offerings and angler reports. */
export function editorialLocationFacets(entries:DirectoryEntry[],state:string) {
 const waters=new Set<string>(),ports=new Set<string>(),code=scopeCode(state);
 for(const entry of entries){
  for(const row of entry.editorialFacts??[]){
   if(code&&row.jurisdiction!==code)continue;
   for(const id of row.waters??[])waters.add(id);
   for(const port of row.departurePorts??[])ports.add(canonicalDepartureName(port,row.jurisdiction));
  }
 }
 return {waters:[...waters],ports:[...ports]};
}

export function matchingEditorialFacts(entry:DirectoryEntry,filters:DirectoryFilters) {
 if(filters.identityOnly&&!hasDirectoryTripFilters(filters)&&!(filters.method&&directoryGearOption(filters.method)))return [];
 // Each source describes one outing. Use the shared matcher, retaining its original row for display.
 return (entry.editorialFacts??[]).filter(row=>projectedTripMatches(entry,filters,{
  jurisdiction:row.jurisdiction, beginnerFriendly:row.beginnerFriendly,
  gearIds:[...(row.boatGearIds??[])], waters:[...(row.waters??[])],
  ports:row.departurePorts?.map(name=>({state:row.jurisdiction,name})),
  species:[],methodIds:[],months:[],
 }));
}

/** Wording for claims read from a public page. Shown wherever they appear; never "verified", "licensed" or "confirmed". */
export function publicPageClaimsLabel(kind:'operator_site'|'third_party_directory'):string {
 return kind==='operator_site'
  ?'Advertised on the guide’s own website, not verified by Rate Your Guide'
  :'Listed on a public directory page, not verified by Rate Your Guide';
}
export function publicPageClaimsNote(claims:{sourceKind:'operator_site'|'third_party_directory';observedOn:string}):string {
 return (claims.sourceKind==='operator_site'
  ?'Advertised on the guide’s own public website'
  :'Listed for this guide on a public directory or marketplace page')+
  ', as read on '+claims.observedOn+'. Rate Your Guide has not verified these details. They are not a licence check, '+
  'not an endorsement and not a statement from the captain. Confirm current trips with the guide.';
}
const shortMonths=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
/** "Jan–Apr, Jun–Jul"; a run may wrap the new year ("Dec–Mar"). */
export function publicPageMonths(months:readonly number[]):string {
 const set=new Set(months.filter(month=>Number.isInteger(month)&&month>=1&&month<=12));
 if(set.size===12)return 'Year-round';
 const runs:string[]=[];
 for(let month=1;month<=12;month++){
  if(!set.has(month)||set.has(month===1?12:month-1))continue;
  let end=month;
  while(set.has(end%12+1))end=end%12+1;
  runs.push(end===month?shortMonths[month-1]:shortMonths[month-1]+'–'+shortMonths[end-1]);
 }
 return runs.join(', ');
}

/**
 * Months a public page states for one species. Unverified, and never tied to a water or a method, so a
 * month filter combined with a water or method does not match here. Only consulted for a month filter.
 */
export function matchingPublicPageSeasons(entry:DirectoryEntry,filters:DirectoryFilters) {
 const seasons=entry.publicPageClaims?.seasons;
 if(!seasons?.length||!filters.month||filters.identityOnly)return [];
 const jurisdiction=entry.states[0]==='Washington'?'WA' as const:'OR' as const;
 return seasons.filter(row=>projectedTripMatches(entry,filters,{
  jurisdiction,species:[row.species],waters:[],methodIds:[],gearIds:[],months:row.months,
 }));
}

/** Plain-language queries use the same trip evidence as the corresponding filter. */
export function applyDirectoryWaterQuery(entries:DirectoryEntry[],filters:DirectoryFilters):DirectoryFilters|null {
 if(!filters.identityOnly){
  const paired=liveBaitTunaFilters(filters);
  if(!paired)return null;
  filters=paired;
 }
 const selected=resolveFishingPlace(filters.advertisedWater);
 if(selected&&filters.advertisedWater===selected.id){
  const state=selected.state==='OR'?'Oregon':'Washington';
  if(filters.state!=='All'&&filters.state!==state)return null;
  filters={...filters,state,advertisedWater:sharedWaterName(selected.id)?selected.id:selected.name};
 }
 const query=normalizeGuideSearch(filters.query);
 if(!query)return filters;
 const launch=portByName.get(query);
 if(!filters.identityOnly&&launch&&(riverDeparturePorts.includes(launch)||oregonDepartureTown(query))){
  if(filters.state!=='All'&&launch.state!==scopeCode(filters.state))return null;
  if(filters.departurePort&&!matchesDeparturePort([launch.name],filters.departurePort))return null;
  return {...filters,query:'',departurePort:launch.name};
 }
 if(!filters.identityOnly&&firstTimerQueries.has(query))return {...filters,query:'',firstTimers:true};
 const sharedQuery=filters.identityOnly?undefined:sharedWaterName(query);
 if(sharedQuery&&query===normalizeGuideSearch(sharedQuery)){
  if(filters.advertisedWater==='All advertised waters')return {...filters,query:'',advertisedWater:sharedQuery};
  if(sharedWaterName(filters.advertisedWater)===sharedQuery)return {...filters,query:''};
  return null;
 }
 const named=filters.identityOnly?undefined:resolveFishingPlace(query,scopeCode(filters.state));
 if(named){
  if(filters.advertisedWater!=='All advertised waters'){
   if(matchesDirectoryWater(filters.advertisedWater,named.name,named.state))return {...filters,query:''};
   if(!matchesDirectoryWater(named.name,filters.advertisedWater,named.state))return null;
  }
  return {...filters,query:'',advertisedWater:named.name};
 }
 for(const entry of entries){
  const water=entry.advertisedWaters.find(name=>normalizeGuideSearch(name)===query);
  if(!water)continue;
  if(filters.advertisedWater!=='All advertised waters'&&normalizeGuideSearch(filters.advertisedWater)!==query)return null;
  return {...filters,query:'',advertisedWater:filters.advertisedWater==='All advertised waters'?water:filters.advertisedWater};
 }
 return filters;
}

const guideNameCollator = new Intl.Collator('en', {sensitivity: 'base'});

type GuideMatch={entry:DirectoryEntry;score:number|null};
function rankedGuides(matches:GuideMatch[]):DirectoryEntry[] {
 return matches.filter((match):match is {entry:DirectoryEntry;score:number}=>match.score!==null)
  .sort((a,b)=>a.score-b.score||guideNameCollator.compare(a.entry.name,b.entry.name)||a.entry.id.localeCompare(b.entry.id))
  .map(match=>match.entry);
}

export function findGuideIdentities(entries:DirectoryEntry[],query:string,state:string):DirectoryEntry[] {
 if(!query.trim())return [];
 return rankedGuides(entries.filter(entry=>directoryEntryInState(entry,state))
  .map(entry=>({entry,score:guideSearchScore(entry,query,true)})));
}

/** Exact filters stay exact; fuzzy text matches never expand fisheries or merge identities. */
export function filterDirectoryEntries(entries:DirectoryEntry[],requested:DirectoryFilters,charterCities:string[]=[]):DirectoryEntry[]{
 const filters=applyDirectoryWaterQuery(entries,requested);
 if(!filters||filters.unavailableFilter)return [];
 const portSearch=filters.query.trim() ? fisheryAtPort(filters.query,[
  ...charterCities,...locatedGuidePorts(entries),
 ],filters.method,filters.species) : null;
 const hasSpecies=Boolean(filters.species&&filters.species!=='All species');
 const hasMethod=Boolean(filters.method&&filters.method!=='All methods');
 const methodGear=hasMethod?directoryGearOption(filters.method!):undefined;
 const selectedMethod=hasMethod?directorySourcedMethodLabel(filters.method!):undefined;
 const textSpecies=hasMethod?canonicalFisheryLabel(filters.query):undefined;
 const textMethod=hasSpecies?directoryMethodSummary(filters.query):undefined;
 const sameMethod=(value:string|undefined)=>value!==undefined&&selectedMethod!==undefined&&directorySourcedMethodLabel(value)===selectedMethod;
 const matchesSourcedFishery=(term:string,offerings:string[],methods:string[])=>{
  if(methodGear&&directorySearchGearOption(term)?.id===methodGear.id)return methods.some(sameMethod);
  return matchesFisherySearch(term,offerings,methods);
 };
 const hasWater=filters.advertisedWater!=='All advertised waters';
 const includeFishery=!filters.identityOnly&&(Boolean(portSearch)||isKnownFishery(filters.query)||hasSpecies||hasMethod||hasWater||Boolean(filters.departurePort));
 const waterMatches=(value:string)=>matchesDirectoryWater(value,filters.advertisedWater,scopeCode(filters.state));
 const exactBoat=filters.identityOnly?undefined:directoryBoatQuery(filters.query);
 const exactProduct=directoryExactElectronicsProduct(filters.query);
 const exactTackle=filters.tackleDiscovery&&!filters.identityOnly&&isDirectoryTackleQuery(filters.query);
 const existingScore=(entry:DirectoryEntry):number|null=>{
  if(exactBoat||(!filters.identityOnly&&exactProduct)||hasDirectoryTripFilters(filters)||filters.month||(hasMethod&&!selectedMethod))return null;
  if(!listingInState(entry,filters.state,includeFishery)||
     (filters.sourceZone!=='All areas'&&!entry.areas.includes(filters.sourceZone)))return null;
  if(filters.departurePort){
   const match=sourcedOfferings(entry).some(item=>{
    if(!inJurisdiction(item,filters.state)||!matchesDeparturePort(sourcedDepartures(item),filters.departurePort!,item.state))return false;
    const {species,method,trip,waterway}=offeringFacets(item);
    if((hasWater&&(!waterway||!waterMatches(waterway)))||
       (hasSpecies&&(!species||!directorySpeciesLabels([species]).includes(filters.species!)))||
       (hasMethod&&!sameMethod(method)))return false;
    const term=portSearch?.term??filters.query;
    if(portSearch&&!matchesDeparturePort(sourcedDepartures(item),portSearch.city,item.state))return false;
    const fishery=matchesSourcedFishery(term,[species,method,trip].filter((label):label is string=>Boolean(label)),method?[method]:[]);
    return !term.trim()||(fishery??(guideSearchScore(entry,term,true)!==null))||
     matchesDeparturePort(sourcedDepartures(item),term,item.state);
   });
   return match?30:null;
  }
  if(exactTackle){
   const text=normalizeGuideSearch(filters.query);
   return !hasWater&&!hasSpecies&&!hasMethod&&indexFor(entry).identity.includes(text)?0:null;
  }
  const facets=directoryFisheryFacets(entry,filters.state);
  if((hasWater&&!facets.waters.some(waterMatches))||
     (hasSpecies&&!directorySpeciesLabels(facets.species).includes(filters.species!))||
     (hasMethod&&!facets.methods.some(sameMethod)))return null;
  if(!portSearch){
   const pairedSpecies=hasSpecies?filters.species:
    textSpecies&&directorySpeciesLabels(facets.species).includes(textSpecies)?textSpecies:undefined;
   const pairedMethod=selectedMethod??(textMethod&&facets.methods.some(value=>directoryMethodSummary(value)===textMethod)?textMethod:undefined);
   if(!hasWater&&pairedSpecies&&pairedMethod){
    // Only entries without in-scope offerings fall back to their flat listing facets.
    const offerings=sourcedOfferings(entry).filter(item=>inJurisdiction(item,filters.state));
    const liveBaitTuna=pairedMethod==='Live-bait fishing'&&directorySpeciesLabels([pairedSpecies]).includes('Tuna');
    if((offerings.length||methodGear||liveBaitTuna)&&!offerings.some(item=>{
     const {species,method}=offeringFacets(item);
     return species&&directorySpeciesLabels([species]).includes(pairedSpecies)&&
      method&&directorySourcedMethodLabel(method)===pairedMethod;
    }))return null;
   }
   const exactFishery=isKnownFishery(filters.query);
   if(hasWater&&(hasSpecies||hasMethod||exactFishery)){
    const atWater=sourcedOfferings(entry).filter(item=>inJurisdiction(item,filters.state)&&item.relationship?.waterway&&waterMatches(item.relationship.waterway));
    const tagMatch=entry.fishingTags?.some(value=>
     (hasSpecies&&directorySpeciesLabels([value]).includes(filters.species!))||
     (hasMethod&&sameMethod(value))||matchesFisherySearch(filters.query,[value])===true);
    if((filters.strictWater||atWater.length||tagMatch||hasMethod||knownDirectoryFishingOption(filters.query))&&!atWater.some(item=>{
     const {species,method,trip}=offeringFacets(item);
     const labels=[species,method,trip].filter((value):value is string=>Boolean(value));
     return (!hasSpecies||Boolean(species&&directorySpeciesLabels([species]).includes(filters.species!)))&&
      (!hasMethod||sameMethod(method))&&(!exactFishery||matchesSourcedFishery(filters.query,labels,method?[method]:[])===true);
    }))return null;
   }
   if(filters.identityOnly&&(exactProduct||directorySearchGearOption(filters.query)))return guideSearchScore(entry,filters.query,true);
   const match=matchesSourcedFishery(filters.query,[...facets.species,...facets.methods,...facets.trips],facets.methods);
   return match===null?guideSearchScore(entry,filters.query):match?30:null;
  }
  const match=sourcedOfferings(entry).some(item=>{
   if(!offeringPlaces(item).some(place=>normalizeGuideSearch(place)===portSearch.city)||
      !inJurisdiction(item,filters.state))return false;
   const {species,method,trip,waterway}=offeringFacets(item);
   const labels=[species,method,trip].filter((value):value is string=>Boolean(value));
   return matchesSourcedFishery(portSearch.term,labels,method?[method]:[])===true&&
    (!hasSpecies||Boolean(species&&directorySpeciesLabels([species]).includes(filters.species!)))&&
    (!hasMethod||sameMethod(method))&&(!hasWater||Boolean(waterway&&waterMatches(waterway)));
  });
  return match?30:null;
 };
 return rankedGuides(entries.map(entry=>{
  const score=existingScore(entry);
  if(!matchingCaptainEvidence(entry,filters).length&&!matchingAnglerTrips(entry,filters).length&&
     !matchingCaptainTrips(entry,filters).length&&!matchingEditorialFacts(entry,filters).length&&
     !matchingPublicPageSeasons(entry,filters).length)return {entry,score};
  const tripScore=filters.query.trim()?guideSearchScore(entry,filters.query,true)??30:0;
  return {entry,score:score===null?tripScore:Math.min(score,tripScore)};
 }));
}

/** Paid placement uses the same trip matcher as ordinary results. Resolve a typed
 * gear/species term to a structured filter so a matching business name alone
 * cannot qualify. Identity and open-ended searches keep their ordinary order. */
export function sponsoredSearchCandidates(matches:DirectoryEntry[], filters:DirectoryFilters|null):DirectoryEntry[] {
 if(!filters || filters.identityOnly || filters.unavailableFilter || !matches.length)return [];
 const text=filters.query.trim();
 if(!text){
  const hasTarget=filters.species && filters.species!=='All species';
  const hasGear=filters.gear || filters.features?.length || filters.electronics || filters.rod || filters.reel ||
   filters.boat || filters.minBoatLengthFt || (filters.method && directoryGearOption(filters.method));
  return hasTarget||hasGear ? matches : [];
 }
 const term=normalizeGuideSearch(text);
 if(matches.some(entry=>[entry.name,entry.business,entry.id].some(name=>name&&normalizeGuideSearch(name)===term)))return [];
 const base={...filters,query:''};
 const gear=directorySearchGearOption(text);
 const product=directoryExactElectronicsProduct(text);
 if(gear)return filterDirectoryEntries(matches,{...base,features:[...new Set([...(base.features??[]),gear.id])]});
 if(product){
  const selected=filters.electronics;
  if(selected && (selected.categoryId!==product.categoryId || (selected.productId && selected.productId!==product.id) ||
   (selected.brand && selected.brand!==product.brand)))return [];
  return filterDirectoryEntries(matches,{...base,electronics:{categoryId:product.categoryId,productId:product.id}});
 }
 if(knownDirectorySpecies(text)){
  const species=canonicalFisheryLabel(text);
  const selected=filters.species;
  if(selected && selected!=='All species' && !directorySpeciesLabels([species]).includes(selected)){
   if(!directorySpeciesLabels([selected]).includes(species))return [];
   return filterDirectoryEntries(matches,{...base,species:selected});
  }
  return filterDirectoryEntries(matches,{...base,species});
 }
 const namedBoat=directoryBoatQuery(text);
 const models=namedBoat?[namedBoat]:directoryBoatMakes.flatMap(group=>{
  const boat=directoryBoatSelection(group.brand,text);
  return boat?.model?[boat]:[];
 });
 if(models.length){
  const eligible=new Set<DirectoryEntry>();
  for(const boat of models){
   const selected=filters.boat;
   if(selected && (selected.make!==boat.make || (selected.model && boat.model && selected.model!==boat.model)))continue;
   const exact=selected?.model?selected:boat;
   for(const entry of filterDirectoryEntries(matches,{...base,boat:exact}))eligible.add(entry);
  }
  return matches.filter(entry=>eligible.has(entry));
 }
 if(filters.tackleDiscovery && isDirectoryTackleQuery(text)){
  const ids=new Set<DirectoryEntry>();
  for(const choice of tackleQuery(text)??[]){
   const existing=filters[choice.kind];
   if(existing && (existing.brand!==choice.brand || (existing.model && choice.model && existing.model!==choice.model)))continue;
   const tackle={brand:choice.brand,model:choice.model||existing?.model};
   for(const entry of filterDirectoryEntries(matches,{...base,[choice.kind]:tackle}))ids.add(entry);
  }
  return matches.filter(entry=>ids.has(entry));
 }
 return [];
}

export function orderSponsoredMatches(matches:DirectoryEntry[], sponsored:ReadonlySet<string>):DirectoryEntry[]{
 if(!sponsored.size)return matches;
 return [...matches.filter(entry=>sponsored.has(entry.id)),...matches.filter(entry=>!sponsored.has(entry.id))];
}
