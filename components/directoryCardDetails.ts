import type {AnglerTrip,DirectoryEntry} from '../lib/directory';
import {directoryGearOption} from '../lib/directory-query';
import {tripDeparturePorts} from '../lib/trip-features/catalog.mjs';
import {fishingPlaceById,resolveFishingPlace} from '../lib/trip-features/waters.mjs';

type State=AnglerTrip['jurisdiction'];
type Location={name:string;state?:State};
type ListingRows=NonNullable<DirectoryEntry['editorialFacts']>;

export function scopedCardSummaries(rows:{jurisdiction:State;summary:string}[],limit:number):string[]{
 const statesBySummary=new Map<string,Set<State>>();
 for(const {summary,jurisdiction} of rows){
  if(!summary)continue;
  const states=statesBySummary.get(summary)??new Set<State>();
  states.add(jurisdiction);
  statesBySummary.set(summary,states);
 }
 return [...statesBySummary].slice(0,limit).map(([summary,states])=>
  states.size>1?summary+' ('+[...states].join(', ')+')':summary);
}

function locationKey({name,state}:Location){
 return (state??'')+':'+name.trim().toLowerCase();
}

function canonicalPort(name:string,state:State):Location {
 const text=name.trim().toLowerCase();
 const port=tripDeparturePorts.find(port=>port.state===state&&port.name.toLowerCase()===text)??
  tripDeparturePorts.find(port=>port.state===state&&port.aliases.some(alias=>alias.toLowerCase()===text));
 return {name:port?.name??name.trim(),state};
}

function locationLabels(locations:Map<string,Location>):string[]{
 const values=[...locations.values()];
 return values.map(place=>place.state&&values.some(other=>other.state!==place.state&&other.name===place.name)
  ?place.name+' ('+place.state+')':place.name);
}

/** These rows have already passed the single-trip matcher. Combine only their card presentation. */
export function directoryCardListing(entry:DirectoryEntry,rows:ListingRows,state:string,advertisedWaters:string[]){
 const amenities=new Set<string>(),gear=new Set<string>(),firstTimers=new Set<State>();
 const waters=new Map<string,Location>(),ports=new Map<string,Location>();
 for(const row of rows){
  if(row.beginnerFriendly){
   amenities.add('Good for first-timers');
   firstTimers.add(row.jurisdiction);
  }
  for(const id of row.boatGearIds??[]){
   const option=directoryGearOption(id);
   if(option){amenities.add(option.label);gear.add(row.jurisdiction+':'+option.id);}
  }
  for(const id of row.waters??[]){
   const place=fishingPlaceById(id);
   if(place?.state===row.jurisdiction)waters.set(locationKey(place),place);
  }
  for(const name of row.departurePorts??[]){
   const port=canonicalPort(name,row.jurisdiction);
   ports.set(locationKey(port),port);
  }
 }
 const hasListingDetails=amenities.size+waters.size+ports.size>0;
 // Older advertised waters may be unscoped. Keep both sides of a border water
 // when its sources actually name both states; never assign a registry's state to an outing.
 let additionalWaters=0;
 for(const name of advertisedWaters){
  const states=state==='Oregon'?['OR' as const]:state==='Washington'?['WA' as const]:
   [...new Set((entry.fisheryOfferings??[]).flatMap(item=>item.relationship?.waterway===name&&item.state?[item.state]:[]))];
  for(const jurisdiction of states.length?states:[undefined]){
   const place=resolveFishingPlace(name,jurisdiction)??{name,state:jurisdiction};
   if(!place.state&&[...waters.values()].some(water=>
    water.name===name||resolveFishingPlace(name,water.state)?.name===water.name))continue;
   const key=locationKey(place);
   if(!waters.has(key)&&additionalWaters<3){waters.set(key,place);additionalWaters++;}
  }
 }
 return {
  hasListingDetails,amenities:[...amenities],waters:locationLabels(waters),ports:locationLabels(ports),
  hasFirstTimers:(state:State)=>firstTimers.has(state),
  hasGear:(state:State,id:string)=>gear.has(state+':'+id),
  hasWater:(place:Location)=>waters.has(locationKey(place)),
  hasPort:(name:string,state:State)=>ports.has(locationKey(canonicalPort(name,state))),
 };
}
