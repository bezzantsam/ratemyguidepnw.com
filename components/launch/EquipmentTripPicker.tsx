'use client';

import {useEffect,useId,useState,type ReactNode} from 'react';
import {CaptainTripDetails} from '../CaptainTripCards';
import {fetchCaptainTripsForProfile,type CaptainTripSource} from '@/lib/public-captain-trips';
import type {EquipmentTrip} from '@/lib/trip-features/model.mjs';

type Profile=Awaited<ReturnType<typeof fetchCaptainTripsForProfile>>;

export function EquipmentTripPicker({source,value,onChange,listedTripDetails}:{
  source:CaptainTripSource;value:EquipmentTrip|null;onChange:(value:EquipmentTrip|null)=>void;listedTripDetails?:ReactNode;
}) {
  const id=useId();
  const [attempt,setAttempt]=useState(0);
  const [result,setResult]=useState<{attempt:number;profile:Profile;failed?:true}|null>(null);
  const {jurisdiction,sourceId}=source;
  useEffect(()=>{
    if(!attempt)return;
    const controller=new AbortController();
    void fetchCaptainTripsForProfile({jurisdiction,sourceId},controller.signal).then(profile=>{
      if(!controller.signal.aborted)setResult({attempt,profile});
    },()=>{
      if(!controller.signal.aborted)setResult({attempt,profile:null,failed:true});
    });
    return ()=>controller.abort();
  },[attempt,jurisdiction,sourceId]);

  const profile=result?.attempt===attempt?result.profile:null;
  const trips=profile?.offerings.filter(trip=>trip.vesselId!==null)??[];
  const current=trips.find(trip=>trip.id===value?.offeringId&&trip.vesselId===value?.vesselId&&
    profile?.publishedVersion===value?.publishedVersion);
  return <details onToggle={event=>{
    if(event.currentTarget.open)setAttempt(value=>value||1);
  }}>
    <summary>This guide’s trips and gear (optional)</summary>
    {attempt>0&&result?.attempt!==attempt&&<p role="status">Loading listed trips…</p>}
    {result?.attempt===attempt&&result.failed&&<p>Couldn’t load this guide’s trips.</p>}
    {result?.attempt===attempt&&!result.failed&&!profile?.offerings.length&&!listedTripDetails&&<p>No trip details listed yet.</p>}
    {value&&!current&&<p>A trip link is saved. Choose a current listing to replace it, or remove the link.</p>}
    {profile&&trips.length>0&&<>
      <label htmlFor={id}>Listed trip and boat</label>
      <select id={id} value={current?.id??''} onChange={event=>{
        const choice=trips.find(trip=>trip.id===event.target.value);
        if(choice?.vesselId)onChange({offeringId:choice.id,vesselId:choice.vesselId,publishedVersion:profile.publishedVersion});
        else onChange(null);
      }}>
        <option value="">Skip</option>
        {trips.map(trip=><option key={trip.id} value={trip.id}>
          {trip.title} · {profile.vessels.find(vessel=>vessel.id===trip.vesselId)?.label}
        </option>)}
      </select>
    </>}
    {current&&<CaptainTripDetails trip={current} vessel={profile?.vessels.find(boat=>boat.id===current.vesselId)}/>}
    {profile?.offerings.filter(trip=>!trip.vesselId).map(trip=>
      <details key={trip.id}><summary>{trip.title}</summary><CaptainTripDetails trip={trip}/></details>
    )}
    {!current&&listedTripDetails&&<div>{listedTripDetails}</div>}
    {value&&<button type="button" onClick={()=>onChange(null)}>Remove trip link</button>}
    {result?.attempt===attempt&&(result.failed||value&&!current)&&<button type="button" onClick={()=>setAttempt(value=>value+1)}>Check listed trips again</button>}
  </details>;
}
