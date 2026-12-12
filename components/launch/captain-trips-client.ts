import type {CaptainTripSource} from '@/lib/public-captain-trips';
import type {Boat,Trip,TripPayload} from './CaptainTripFields';
import {validBoatLengthFt,validGuideTripFeaturesDraft,type TripFeatures} from '@/lib/trip-features/model.mjs';

export type EquipmentChange = {kind:'gear'|'electronics';id:string;present:boolean};
export type EquipmentScope = {
  scopeId:string;offeringId:string;vesselId:string|null;equipmentRevision:number;
  gearIds:string[];electronicsIds:string[];unavailableGearIds:string[];unavailableElectronicsIds:string[];
};
export type OwnerEquipment = {publishedVersion:number|null;items:EquipmentScope[]};

export type OwnerTrips = {
  draft:{vessels:Boat[];offerings:(Omit<Trip,'tripFeatures'> & {tripFeatures?:TripFeatures|null})[];revision:number};
  proposal:{id:string;revision:number;status:'pending'|'approved'|'rejected';reason:string|null}|null;
  publishedVersion:number|null;
};

export class TripsError extends Error {
  constructor(readonly code:string){super(code);}
}

const strings=(value:unknown):value is string[]=>Array.isArray(value)&&value.every(item=>typeof item==='string');
const row=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
const textFields=(value:Record<string,unknown>,keys:string[])=>keys.every(key=>typeof value[key]==='string');

function draftShape(value:unknown):value is OwnerTrips['draft']{
  if(!row(value)||!Number.isSafeInteger(value.revision)||Number(value.revision)<0||
     !Array.isArray(value.vessels)||!Array.isArray(value.offerings))return false;
  return value.vessels.every(boat=>row(boat)&&textFields(boat,['id','label','type'])&&
      typeof boat.covered==='boolean'&&typeof boat.heated==='boolean'&&
      (boat.maxAnglers===null||Number.isInteger(boat.maxAnglers))&&strings(boat.fishCare)&&
      (boat.lengthFt===undefined||validBoatLengthFt(boat.lengthFt)))&&
    value.offerings.every(trip=>row(trip)&&textFields(trip,['id','title','waterway','launchArea'])&&
      (trip.jurisdiction==='OR'||trip.jurisdiction==='WA'||trip.jurisdiction==='US')&&strings(trip.species)&&
      strings(trip.methodIds)&&strings(trip.gearIds)&&
      (trip.tripFeatures==null||(validGuideTripFeaturesDraft(trip.tripFeatures,trip.gearIds,trip.jurisdiction)&&
        trip.tripFeatures.electronicsIds?.length!==0&&trip.tripFeatures.beginnerFriendly!==null&&trip.tripFeatures.onboardRestroom!==null))&&
      Array.isArray(trip.months)&&trip.months.every(Number.isInteger)&&
      (trip.vesselId===null||typeof trip.vesselId==='string')&&
      ['call_to_confirm','per_seat','private_boat','both'].includes(String(trip.bookingStyle))&&
      ['unspecified','half_day','full_day','multi_day'].includes(String(trip.duration)));
}

function ownerState(value:unknown):OwnerTrips {
  const state=value as Partial<OwnerTrips>|null;
  if(!state||!draftShape(state.draft)||
    (state.publishedVersion!==null&&(!Number.isSafeInteger(state.publishedVersion)||Number(state.publishedVersion)<1))||
    (state.proposal!==null&&(!state.proposal||typeof state.proposal.id!=='string'||
      !Number.isSafeInteger(state.proposal.revision)||!['pending','approved','rejected'].includes(state.proposal.status)||
      (state.proposal.reason!==null&&typeof state.proposal.reason!=='string'))))
    throw new TripsError('service_unavailable');
  return state as OwnerTrips;
}

function equipmentState(value:unknown):OwnerEquipment {
  if(!row(value)||!(value.publishedVersion===null||Number.isSafeInteger(value.publishedVersion)&&Number(value.publishedVersion)>0)||
    !Array.isArray(value.items)||!value.items.every(item=>row(item)&&
      typeof item.scopeId==='string'&&typeof item.offeringId==='string'&&(item.vesselId===null||typeof item.vesselId==='string')&&
      Number.isSafeInteger(item.equipmentRevision)&&Number(item.equipmentRevision)>=0&&
      strings(item.gearIds)&&strings(item.electronicsIds)&&strings(item.unavailableGearIds)&&strings(item.unavailableElectronicsIds)))
    throw new TripsError('service_unavailable');
  return value as OwnerEquipment;
}

export function createCaptainTripsClient(sourceId:string,getToken:()=>Promise<string|null>,jurisdiction:CaptainTripSource['jurisdiction']='OR'){
  async function request(operation:'owner_get'|'owner_save'|'owner_submit'|'owner_equipment_get'|'owner_equipment_set',fields:Record<string,unknown>={},signal?:AbortSignal){
    const token=await getToken();
    if(!token)throw new TripsError('sign_in_required');
    const response=await fetch('/api/guide-offerings',{
      method:'POST',signal,credentials:'same-origin',cache:'no-store',redirect:'error',
      headers:{'content-type':'application/json',authorization:`Bearer ${token}`},
      body:JSON.stringify({operation,jurisdiction,sourceId,...fields}),
    });
    const result=await response.json();
    if(!response.ok)throw new TripsError(typeof result?.error==='string'?result.error:'service_unavailable');
    return result as unknown;
  }
  return {
    load:async()=>ownerState(await request('owner_get')),
    loadEquipment:async(signal:AbortSignal)=>equipmentState(await request('owner_equipment_get',{},signal)),
    setEquipment:async(scope:EquipmentScope,expectedPublishedVersion:number,changes:EquipmentChange[])=>
      equipmentState(await request('owner_equipment_set',{scopeId:scope.scopeId,expectedPublishedVersion,
        expectedEquipmentRevision:scope.equipmentRevision,changes})),
    async save(expectedRevision:number,draft:TripPayload){
      const state=ownerState(await request('owner_save',{expectedRevision,draft}));
      if(state.draft.revision!==expectedRevision+1)throw new TripsError('service_unavailable');
      return state;
    },
    async submit(expectedRevision:number){
      const state=ownerState(await request('owner_submit',{expectedRevision}));
      if(state.proposal?.revision!==expectedRevision)throw new TripsError('service_unavailable');
      return state;
    },
  };
}
