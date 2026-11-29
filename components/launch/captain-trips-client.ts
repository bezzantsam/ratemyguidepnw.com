import {normalizeTripAmenities} from '@/lib/guide-offerings/amenities.mjs';
import type {Trip,TripPayload} from './CaptainTripFields';

export type OwnerTrips = {
  draft: TripPayload & {revision:number};
  proposal:{id:string;revision:number;status:'pending'|'approved'|'rejected';reason:string|null}|null;
  publishedVersion:number|null;
};

export class TripsError extends Error {
  constructor(readonly code:string){super(code);}
}

const strings=(value:unknown):value is string[]=>Array.isArray(value)&&value.every(item=>typeof item==='string');
const row=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
const textFields=(value:Record<string,unknown>,keys:string[])=>keys.every(key=>typeof value[key]==='string');

function normalizeTrip(trip:Record<string,unknown>):Trip|null {
  const amenities=normalizeTripAmenities(trip.amenityIds);
  if(!textFields(trip,['id','title','waterway','launchArea'])||
    (trip.jurisdiction!=='OR'&&trip.jurisdiction!=='WA')||!strings(trip.species)||
    !strings(trip.methodIds)||!strings(trip.gearIds)||amenities===null||
    !Array.isArray(trip.months)||!trip.months.every(Number.isInteger)||
    (trip.vesselId!==null&&typeof trip.vesselId!=='string')||
    !['call_to_confirm','per_seat','private_boat','both'].includes(String(trip.bookingStyle))||
    !['unspecified','half_day','full_day','multi_day'].includes(String(trip.duration)))return null;
  return {
    id:String(trip.id),title:String(trip.title),jurisdiction:trip.jurisdiction,waterway:String(trip.waterway),
    launchArea:String(trip.launchArea),species:trip.species,months:trip.months as number[],
    methodIds:trip.methodIds,gearIds:trip.gearIds,amenityIds:amenities,vesselId:trip.vesselId as string|null,
    bookingStyle:trip.bookingStyle as Trip['bookingStyle'],duration:trip.duration as Trip['duration'],
  };
}

function draftShape(value:unknown):OwnerTrips['draft']|null{
  if(!row(value)||!Number.isSafeInteger(value.revision)||Number(value.revision)<0||
     !Array.isArray(value.vessels)||!Array.isArray(value.offerings))return null;
  const vessels=value.vessels;
  if(!vessels.every(boat=>row(boat)&&textFields(boat,['id','label','type'])&&
      typeof boat.covered==='boolean'&&typeof boat.heated==='boolean'&&
      (boat.maxAnglers===null||Number.isInteger(boat.maxAnglers))&&strings(boat.fishCare)))return null;
  const offerings=[];
  for(const trip of value.offerings){
    if(!row(trip))return null;
    const normalized=normalizeTrip(trip);
    if(!normalized)return null;
    offerings.push(normalized);
  }
  return {revision:Number(value.revision),vessels:vessels as TripPayload['vessels'],offerings};
}

function ownerState(value:unknown):OwnerTrips {
  const state=value as Partial<OwnerTrips>|null;
  const draft=state?draftShape(state.draft):null;
  if(!state||!draft||
    (state.publishedVersion!==null&&(!Number.isSafeInteger(state.publishedVersion)||Number(state.publishedVersion)<1))||
    (state.proposal!==null&&(!state.proposal||typeof state.proposal.id!=='string'||
      !Number.isSafeInteger(state.proposal.revision)||!['pending','approved','rejected'].includes(state.proposal.status)||
      (state.proposal.reason!==null&&typeof state.proposal.reason!=='string'))))
    throw new TripsError('service_unavailable');
  return {...state,draft} as OwnerTrips;
}

export function createCaptainTripsClient(sourceId:string,getToken:()=>Promise<string|null>){
  async function request(operation:'owner_get'|'owner_save'|'owner_submit',fields:Record<string,unknown>={}){
    const token=await getToken();
    if(!token)throw new TripsError('sign_in_required');
    const response=await fetch('/api/guide-offerings',{
      method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',
      headers:{'content-type':'application/json',authorization:`Bearer ${token}`},
      body:JSON.stringify({operation,jurisdiction:'OR',sourceId,...fields}),
    });
    const result=await response.json();
    if(!response.ok)throw new TripsError(typeof result?.error==='string'?result.error:'service_unavailable');
    return ownerState(result);
  }
  return {
    load:()=>request('owner_get'),
    async save(expectedRevision:number,draft:TripPayload){
      const state=await request('owner_save',{expectedRevision,draft});
      if(state.draft.revision!==expectedRevision+1)throw new TripsError('service_unavailable');
      return state;
    },
    async submit(expectedRevision:number){
      const state=await request('owner_submit',{expectedRevision});
      if(state.proposal?.revision!==expectedRevision)throw new TripsError('service_unavailable');
      return state;
    },
  };
}
