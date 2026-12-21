import {fishingGearGroups,projectFishingOptionIds,selectableFishingOptions,validFishingSelection} from './captain-fishing/catalog.mjs';
import {validBoatLengthFt,validTripFeatures,type TripFeatures} from './trip-features/model.mjs';

// US = a national profile card (sourceId = its permanent card id). Its trips carry jurisdiction 'US' too.
type Jurisdiction = 'OR' | 'WA' | 'US';
export type CaptainTripSource = {jurisdiction: Jurisdiction; sourceId: string};

/** A trip in the Oregon/Washington directory (search filters and cards). */
export type CaptainTrip = {
  id: string;
  title: string;
  jurisdiction: 'OR' | 'WA';
  waterway: string;
  launchArea: string;
  species: string[];
  months: number[];
  methodIds: string[];
  gearIds: string[];
  vesselId: string | null;
  duration: 'unspecified' | 'half_day' | 'full_day' | 'multi_day';
  bookingStyle: 'call_to_confirm' | 'per_seat' | 'private_boat' | 'both';
  tripFeatures?: TripFeatures | null;
};

/** A trip as published on one profile: a national card's trips carry jurisdiction 'US'. */
export type ProfileCaptainTrip = Omit<CaptainTrip, 'jurisdiction'> & {jurisdiction: Jurisdiction};

type Vessel = {id: string; label: string; type: string; covered: boolean; heated: boolean; maxAnglers: number | null; fishCare: string[]; lengthFt?: number};
type PublishedCaptainTrips = {
  jurisdiction: Jurisdiction;
  sourceId: string;
  publishedVersion: number;
  vessels: Vessel[];
  offerings: ProfileCaptainTrip[];
};

export const captainTripMonths = ['January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'] as const;

const optionLabels=new Map(selectableFishingOptions().map(option=>[option.id,option.label]));
const electronicsIds=new Set(fishingGearGroups.find(group=>group.id==='electronics')?.options.map(option=>option.id));

export function captainTripMethodLabels(ids:readonly string[]) {
  return projectFishingOptionIds(ids,'method').flatMap(id=>optionLabels.get(id)??[]);
}

export function captainTripGearLabels(ids:readonly string[]) {
  const electronics:string[]=[],gear:string[]=[];
  for(const id of projectFishingOptionIds(ids,'gear')){
    const label=optionLabels.get(id);
    if(label)(electronicsIds.has(id)?electronics:gear).push(label);
  }
  return {electronics,gear};
}

export function captainTripKey({jurisdiction,sourceId}:CaptainTripSource):string {
  return `${jurisdiction}:${sourceId}`;
}

const object=(value:unknown):value is Record<string,unknown>=>Boolean(value&&typeof value==='object'&&!Array.isArray(value));
const text=(value:unknown):value is string=>typeof value==='string'&&value.trim().length>0&&value.length<=80;
const strings=(value:unknown):value is string[]=>Array.isArray(value)&&value.every(text);
const integer=(value:unknown):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>0;
const vesselId=(value:unknown):value is string=>typeof value==='string'&&/^v[1-9]\d{0,3}$/.test(value);
const isOregonSourceId=(id:unknown):id is string=>typeof id==='string'&&/^OG\.\d{7}(\.[A-Z0-9&]+)?$/.test(id);
const isWashingtonSourceId=(id:unknown):id is string=>typeof id==='string'&&/^wa-\d{3,9}$/.test(id);
const isNationalSourceId=(id:unknown):id is string=>typeof id==='string'&&id.length<=100&&/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id);
const sourceIdFor={OR:isOregonSourceId,WA:isWashingtonSourceId,US:isNationalSourceId} as const;
const isJurisdiction=(value:unknown):value is Jurisdiction=>value==='OR'||value==='WA'||value==='US';
export function isCaptainTripSource(jurisdiction:unknown,sourceId:unknown):boolean {
  return isJurisdiction(jurisdiction)&&sourceIdFor[jurisdiction](sourceId);
}

function parseVessel(value:unknown):Vessel|null {
  if(!object(value))return null;
  const {id,label,type,covered,heated,maxAnglers,fishCare,lengthFt}=value;
  if(!vesselId(id)||!text(label)||!text(type)||typeof covered!=='boolean'||typeof heated!=='boolean'||
    !(maxAnglers===null||integer(maxAnglers))||!strings(fishCare)||
    (lengthFt!==undefined&&!validBoatLengthFt(lengthFt)))return null;
  return {id,label,type,covered,heated,maxAnglers,fishCare,
    ...(lengthFt===undefined?{}:{lengthFt})};
}

function parseTrip(value:unknown):ProfileCaptainTrip|null {
  if(!object(value))return null;
  const {id,title,jurisdiction,waterway,launchArea,species,months,methodIds,gearIds,vesselId:boat,duration,bookingStyle,tripFeatures}=value;
  if(typeof id!=='string'||!/^p[1-9]\d{0,3}$/.test(id)||!text(title)||!isJurisdiction(jurisdiction)||
    !text(waterway)||!text(launchArea)||!strings(species)||!Array.isArray(months)||
    !months.every(month=>integer(month)&&month<=12)||!strings(methodIds)||!strings(gearIds)||
    !validFishingSelection(methodIds,gearIds)||(!species.length&&!methodIds.includes('bottom-fishing'))||
    (tripFeatures!=null&&!validTripFeatures(tripFeatures,'guide',gearIds,jurisdiction))||
    !(boat===null||vesselId(boat))||
    (duration!=='unspecified'&&duration!=='half_day'&&duration!=='full_day'&&duration!=='multi_day')||
    (bookingStyle!=='call_to_confirm'&&bookingStyle!=='per_seat'&&bookingStyle!=='private_boat'&&bookingStyle!=='both'))return null;
  return {id,title,jurisdiction,waterway,launchArea,species,months,methodIds,gearIds,vesselId:boat,duration,bookingStyle,
    ...(tripFeatures===undefined?{}:{tripFeatures})};
}

/** A moderator must see every submitted trip and its vessel, or reject the payload. */
export function parseSubmittedTrips(value:unknown) {
  if(!object(value)||!Array.isArray(value.vessels)||value.vessels.length>4||
    !Array.isArray(value.offerings)||value.offerings.length>8)throw new Error('Invalid trip contents');
  const boats=value.vessels.map(parseVessel),trips=value.offerings.map(parseTrip);
  if(!boats.every(boat=>boat!==null)||!trips.every(trip=>trip!==null)||
    new Set(boats.map(boat=>boat.id)).size!==boats.length||new Set(trips.map(trip=>trip.id)).size!==trips.length||
    trips.some(trip=>trip.vesselId!==null&&!boats.some(boat=>boat.id===trip.vesselId)))throw new Error('Invalid trip contents');
  return {vessels:boats,offerings:trips};
}

function parsePublished(value:unknown):PublishedCaptainTrips {
  if(!object(value))throw new Error('Invalid public trip projection');
  const {jurisdiction,sourceId,publishedVersion,attribution,vessels,offerings}=value;
  if(!isJurisdiction(jurisdiction)||typeof sourceId!=='string'||
    !sourceIdFor[jurisdiction](sourceId)||!integer(publishedVersion)||
    attribution!=='captain_declared')throw new Error('Invalid public trip projection');
  return {jurisdiction,sourceId,publishedVersion,...parseSubmittedTrips({vessels,offerings})};
}

async function readPublicTrips(body:object,signal:AbortSignal):Promise<unknown> {
  const response=await fetch('/api/guide-offerings',{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),
    mode:'same-origin',credentials:'same-origin',redirect:'error',cache:'no-store',signal,
  });
  if(!response.ok)throw new Error('Public trips unavailable');
  return response.json();
}

export async function fetchCaptainTripsForProfile(source:CaptainTripSource,signal:AbortSignal) {
  const data=await readPublicTrips({operation:'public_profile',...source},signal);
  if(!object(data))throw new Error('Invalid public trip response');
  if(data.profile===null)return null;
  const profile=parsePublished(data.profile);
  if(captainTripKey(profile)!==captainTripKey(source))throw new Error('Mismatched public trip profile');
  return profile;
}

const batchSize=100;
const maxBatchPages=16;

export async function fetchCaptainTripsForDirectory(signal:AbortSignal,onWashingtonUnavailable?:()=>void):Promise<Map<string,CaptainTrip[]>> {
  // The directory batch covers Oregon and Washington; national cards are read one profile at a time.
  async function readState(jurisdiction:'OR'|'WA'){
    const profiles=new Map<string,CaptainTrip[]>();
    const ambiguous=new Set<string>();
    const operation=jurisdiction==='OR'?'public_batch':'public_wa_batch';
    const validCursor=jurisdiction==='OR'?isOregonSourceId:isWashingtonSourceId;
    let cursor:string|null=null,waBatchAvailable=false;
    for(let page=0;page<maxBatchPages;page++){
      const result=await readPublicTrips({operation,afterSourceId:cursor,limit:batchSize},signal);
      if(!object(result)||!Array.isArray(result.items)||result.items.length>batchSize)throw new Error('Invalid public trip batch');
      if(page===0)waBatchAvailable=result.waBatchAvailable===true;
      for(const item of result.items){
        let profile:PublishedCaptainTrips;
        try{profile=parsePublished(item)}catch{continue;}
        if(profile.jurisdiction!==jurisdiction)continue;
        const key=captainTripKey(profile);
        if(ambiguous.has(key))continue;
        if(profiles.has(key)){
          profiles.delete(key);
          ambiguous.add(key);
          continue;
        }
        profiles.set(key,profile.offerings.filter((trip):trip is CaptainTrip=>trip.jurisdiction!=='US'));
      }
      if(result.nextCursor===null)return {profiles,waBatchAvailable};
      if(!validCursor(result.nextCursor)||(cursor!==null&&result.nextCursor<=cursor)||!result.items.length)
        throw new Error('Invalid public trip cursor');
      cursor=result.nextCursor;
    }
    throw new Error('Public trip batch exceeded its maximum size');
  }
  const {profiles,waBatchAvailable}=await readState('OR');
  if(!waBatchAvailable)return profiles;
  try {
    const {profiles:washington}=await readState('WA');
    return new Map([...profiles,...washington]);
  } catch(error) {
    if(!onWashingtonUnavailable)throw error;
    onWashingtonUnavailable();
    return profiles;
  }
}
