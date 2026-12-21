import {fishingOptions,selectableFishingOptions} from '../captain-fishing/catalog.mjs';
import {reviewSpecies} from '../guide-offerings/review-species.mjs';
import {publicBoatEquipment,publicRodReelEquipment,tripDeparturePorts} from '../trip-features/catalog.mjs';
import {validBoatLengthFt,validTripFeatures} from '../trip-features/model.mjs';
import {fishingPlaceById,namedWaterById} from '../trip-features/waters.mjs';
import {washingtonReviewSource} from './wa-review-source.mjs';

const sources={OR:/^OG\.[0-9]{7}(\.[A-Z0-9&]+)?$/,WA:/^wa-[0-9]{3,9}$/};
const methodNames=new Set(fishingOptions.filter(option=>option.kind==='method').map(option=>option.id));
const gearNames=new Set([...fishingOptions.filter(option=>option.kind==='gear'),...selectableFishingOptions('gear')]
 .map(option=>option.id).filter(id=>id!=='onboard-restroom'));
const speciesNames=new Set(reviewSpecies.filter(value=>value!=='Other'&&value!=='Unknown'));
const portNames=new Set(tripDeparturePorts.map(port=>port.state+':'+port.name));

export const emptyTripEvidence={items:[],nextCursor:null};
export function tripEvidenceSourceId(jurisdiction,id){
 return typeof id==='string'&&id===id.trim()&&id.length<=100&&Object.hasOwn(sources,jurisdiction)&&sources[jurisdiction].test(id);
}
export function tripEvidenceCursor(jurisdiction,value){
 if(value===null)return true;
 if(typeof value!=='string'||value.length>165)return false;
 const [id,key,extra]=value.split('~');
 return extra===undefined&&tripEvidenceSourceId(jurisdiction,id)&&typeof key==='string'&&key.length===64&&/^[0-9a-f]{64}$/.test(key);
}

export function tripEvidenceWashingtonSources(sourceIds,env,versionFor){
 const versions=new Map();
 for(const sourceId of sourceIds){
  const version=washingtonReviewSource(sourceId,env,versionFor);
  if(version&&version.kind!=='prospective')versions.set(sourceId,version.sourceId);
 }
 return versions;
}

export function captainTripWashingtonListings(sourceIds,env,versionFor){
 const versions=new Map();
 if(env.RMG_CLAIMS_ENABLED!=='true'||env.RMG_WA_CLAIMS_ENABLED!=='true')return versions;
 for(const sourceId of sourceIds){
  if(!tripEvidenceSourceId('WA',sourceId)||versions.has(sourceId))continue;
  const listingSha256=versionFor?.(sourceId,'catalog');
  if(typeof listingSha256==='string'&&listingSha256.length===64&&/^[0-9a-f]{64}$/.test(listingSha256))
   versions.set(sourceId,{sourceId,listingSha256});
 }
 return versions;
}

const list=(value,max,check)=>Array.isArray(value)&&value.length<=max&&value.every(check);
function projectTackle(value, kind){
 if(!Array.isArray(value)||value.length>8)return [];
 const seen=new Set();
 const items=[];
 for(const entry of value){
  const item=publicRodReelEquipment(entry,kind);
  if(!item)continue;
  const key=JSON.stringify(item);
  if(seen.has(key))continue;
  seen.add(key);
  items.push(item);
 }
 return items;
}

export function projectTripEvidencePage(data,jurisdiction,limit,waSources,captain=false){
 const cursorValid=captain
  ?data?.nextCursor===null||tripEvidenceSourceId(jurisdiction,data?.nextCursor)
  :tripEvidenceCursor(jurisdiction,data?.nextCursor);
 if(!list(data?.items,captain?limit*8:limit,item=>item&&item.sourceJurisdiction===jurisdiction&&
  tripEvidenceSourceId(jurisdiction,item.sourceId)&&(jurisdiction!=='WA'||waSources.has(item.sourceId)))||
  !cursorValid||(!captain&&data.nextCursor!==null&&data.items.length!==limit))return null;
 const tripsBySource=new Map();
 const items=[];
 for(const {sourceId,trip} of data.items){
  if(!trip||!Object.hasOwn(sources,trip.jurisdiction))return null;
  if(captain){
   tripsBySource.set(sourceId,(tripsBySource.get(sourceId)??0)+1);
   if(tripsBySource.size>limit||tripsBySource.get(sourceId)>8)return null;
  }
  const {jurisdiction:tripState,species,waterwayId,waters,areas,methodIds,gearIds,months,ports}=trip;
  const boat=publicBoatEquipment(trip.boat);
  const rods=projectTackle(trip.rods,'rod');
  const reels=projectTackle(trip.reels,'reel');
  const {boatLengthFt,beginnerFriendly,onboardRestroom,electronicsIds}=trip;
  const place=waterwayId===null?null:fishingPlaceById(waterwayId);
  if(waterwayId!==null&&(!place||place.state!==tripState))return null;
  const isWater=place&&!!namedWaterById(waterwayId);
  if(!list(species,speciesNames.size,value=>speciesNames.has(value))||
   !list(waters,isWater?1:0,value=>value===place.name)||waters.length!==(isWater?1:0)||
   !list(areas,place&&!isWater?1:0,value=>value===place.name)||areas.length!==(place&&!isWater?1:0)||
   !list(methodIds,methodNames.size,value=>methodNames.has(value))||!list(gearIds,gearNames.size,value=>gearNames.has(value))||
   !list(months,captain?12:1,value=>Number.isInteger(value)&&value>=1&&value<=12)||
   !list(ports,16,port=>port&&typeof port.state==='string'&&typeof port.name==='string'&&portNames.has(port.state+':'+port.name)))return null;
  items.push({sourceJurisdiction:jurisdiction,sourceId,trip:{jurisdiction:tripState,species,waterwayId,waters,areas,methodIds,gearIds,months,
   ports:ports.map(({state,name})=>({state,name})),...(boat?{boat}:{}),
   ...(rods.length?{rods}:{}),...(reels.length?{reels}:{}),
   ...(validBoatLengthFt(boatLengthFt)?{boatLengthFt}:{}),
   ...(typeof beginnerFriendly==='boolean'?{beginnerFriendly}:{}),
   ...(typeof onboardRestroom==='boolean'?{onboardRestroom}:{}),
   ...(electronicsIds!==undefined&&validTripFeatures({electronicsIds},'angler')?{electronicsIds}:{})}});
 }
 return {items,nextCursor:data.nextCursor};
}
