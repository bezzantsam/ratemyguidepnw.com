'use client';

import {useEffect,useId,useRef,useState} from 'react';
import speciesCatalog from '@/lib/guide-offerings/species.json';
import {canonicalFisheryLabel,normalizeGuideSearch} from '@/lib/directory-query';
import {captainTripGearLabels} from '@/lib/public-captain-trips';
import {fishingOptions} from '@/lib/captain-fishing/catalog.mjs';
import {canonicalDepartureName,saltwaterFirstSpecies,selectableSpeciesLabels,speciesChoiceLabel,tripDeparturePorts,updateSpeciesChoice} from '@/lib/trip-features/catalog.mjs';
import {searchFishingRegions,selectableNamedWaters,sharedWaterName} from '@/lib/trip-features/waters.mjs';
import type {GuideTripFeaturesDraft,TripFeatures} from '@/lib/trip-features/model.mjs';
import {suggestedTripGear,type SuggestedTripGearId} from '../../lib/trip-features/context-options.mjs';
import {RestroomQuestion,TripFeaturesEditor,TripFeaturesSummary} from './TripFeaturesEditor';
import {FishingChoices} from './CaptainFishingChoices';
import styles from './captain-trips.module.css';

const booking = {
  call_to_confirm:'Contact me to confirm', per_seat:'Individual seats',
  private_boat:'Private boat', both:'Seats or private boat',
};
const duration = {unspecified:'Not specified',half_day:'Half day',full_day:'Full day',multi_day:'Multi-day'};
const vesselTypes = ['Sled / jet boat','Ocean charter boat','Drift boat','Raft','Surf-launched dory','Catamaran','Other / varies'];
const fishCare = ['Bleeding','Icing','Filleting','Bagging'];
const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const legacyPorts = {
  OR:['Astoria','Hammond','Garibaldi','Pacific City','Depoe Bay','Newport','Charleston','Bandon','Port Orford','Gold Beach','Brookings'],
  WA:['Ilwaco','Westport','La Push','Neah Bay','Port Angeles','Sekiu','Long Beach','Anacortes'],
};
const commonSpecies = new Set(['Chinook Salmon','Coho Salmon','Steelhead','Trout','Sturgeon','Lingcod','Rockfish','Tuna','Halibut','Walleye','Bass','Striped bass','Crabbing']);
const orderedSpecies = saltwaterFirstSpecies(selectableSpeciesLabels(speciesCatalog));

export type Boat = {
  id:string; label:string; type:string; covered:boolean; heated:boolean; maxAnglers:number|null; fishCare:string[]; lengthFt?:number|null;
};
export type Trip = {
  // US: a national card's trip. Its state is the card's state; the Oregon and Washington water and port lists do not apply.
  id:string; title:string; jurisdiction:'OR'|'WA'|'US'; waterway:string; launchArea:string;
  species:string[]; months:number[]; methodIds:string[]; gearIds:string[]; vesselId:string|null;
  bookingStyle:keyof typeof booking; duration:keyof typeof duration;
  tripFeatures?:GuideTripFeaturesDraft|null;
};
export type TripPayload = {vessels:Boat[];offerings:Trip[]};

export function newTrip(id:string,jurisdiction:Trip['jurisdiction']='OR'):Trip {
  return {id,title:'',jurisdiction,waterway:'',launchArea:'',species:[],months:[],
    methodIds:[],gearIds:[],vesselId:null,bookingStyle:'call_to_confirm',duration:'unspecified'};
}
/** The state shown with a trip. A national card's trip names no state: the profile page already does. */
export function tripStateName(jurisdiction:Trip['jurisdiction']):string {
  return jurisdiction==='OR'?'Oregon':jurisdiction==='WA'?'Washington':'';
}
export function newBoat(id:string):Boat {
  return {id,label:'',type:'Other / varies',covered:false,heated:false,maxAnglers:null,fishCare:[]};
}

function toggle<T>(values:T[], value:T, selected:boolean):T[] {
  return selected?[...values,value]:values.filter(item=>item!==value);
}

function WaterwayField({state,value,onChange}:{state:Trip['jurisdiction'];value:string;onChange:(value:string)=>void}){
  const id=useId();
  const input=useRef<HTMLInputElement>(null);
  const [suggesting,setSuggesting]=useState(false);
  const showSuggestions=suggesting&&value.trim().length>=2;
  // The named-water and region lists cover Oregon and Washington only.
  const waters=showSuggestions&&state!=='US'?selectableNamedWaters(state,value).slice(0,5):[];
  const regions=showSuggestions&&state!=='US'?searchFishingRegions(state,value).slice(0,3):[];
  function choose(name:string){
    onChange(name);
    setSuggesting(false);
    input.current?.focus();
  }
  return <div onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget)){
      const shared=suggesting&&sharedWaterName(value);
      if(shared)onChange(shared);
      setSuggesting(false);
    }}}
    onKeyDown={event=>{if(event.key==='Escape'){setSuggesting(false);input.current?.focus();}}}>
    <label htmlFor={id}>Waterway or fishing region</label>
    <input ref={input} id={id} maxLength={80} value={suggesting?value:sharedWaterName(value)??value} aria-describedby={id+'-help'}
      onChange={event=>{onChange(event.target.value);setSuggesting(true);}}/>
    <p id={id+'-help'}>Choose a suggestion or enter your own waterway or region.</p>
    {[{label:'Fishing regions',matches:regions},{label:'Named waters',matches:waters}].map(({label,matches})=>
      matches.length>0&&<ul key={label} className={styles.placeSuggestions} aria-label={label}>
        {matches.map(place=><li key={place.id}><button type="button" onClick={()=>choose(place.name)}>{place.name}</button></li>)}
      </ul>)}
  </div>;
}

function Species({selected,onChange}:{selected:string[];onChange:(values:string[])=>void}){
  const [search,setSearch]=useState('');
  const query=normalizeGuideSearch(search).replace(/^mixed\s+/,'');
  const canonical=query&&speciesChoiceLabel(canonicalFisheryLabel(query));
  const visibleSelected=selectableSpeciesLabels(selected);
  const crabSearch=['crab','crabbing','dungeness crabbing'].includes(query);
  const choices=orderedSpecies.filter(value=>!query||visibleSelected.includes(value)||normalizeGuideSearch(value).includes(query)||
    value===canonical||(crabSearch&&['Crabbing','Dungeness crab'].includes(value)));
  const other=choices.filter(value=>!commonSpecies.has(value));
  function choice(value:string) {
    const checked=visibleSelected.includes(value);
    return <label key={value}><input type="checkbox" checked={checked} disabled={selected.length>=8&&!checked}
      onChange={event=>onChange(updateSpeciesChoice(selected,value,event.target.checked))}/>{value}</label>;
  }
  const otherSelected=visibleSelected.filter(value=>!commonSpecies.has(value));
  return <fieldset>
    <legend>Target species</legend>
    <p>For a mixed trip without a named target, choose Bottom fishing under methods.</p>
    <label>Find a species<input type="search" value={search} onChange={event=>setSearch(event.target.value)}/></label>
    <div className={styles.choices}>{choices.filter(value=>commonSpecies.has(value)).map(choice)}</div>
    {other.length>0&&<details key={query?'search':'browse'} open={query?true:undefined}>
      <summary>Other species{otherSelected.length?' ('+otherSelected.join(', ')+')':''}</summary>
      <div className={styles.choices}>{other.map(choice)}</div>
    </details>}
    {selected.filter(value=>speciesChoiceLabel(value)===null).map(value=><button key={value} type="button"
      onClick={()=>onChange(selected.filter(item=>item!==value))}>Remove previously saved {value}</button>)}
    {!choices.length&&<p>No matching species.</p>}
  </fieldset>;
}

export function captainGearPrompts(trip:Trip,boats:Boat[]){
  return suggestedTripGear({species:trip.species,water:trip.waterway,method:trip.methodIds.join(' '),
    boatType:boats.find(boat=>boat.id===trip.vesselId)?.type,query:trip.title});
}

export function TripFields({trip,boats,prompts=[],onBoatChange,tripFeaturesEnabled,onChange,onDone}:{trip:Trip;boats:Boat[];
  prompts?:SuggestedTripGearId[];onBoatChange:(id:string,patch:Partial<Boat>)=>void;tripFeaturesEnabled:boolean;onChange:(patch:Partial<Trip>)=>void;onDone:()=>void}){
  const id=useId();
  const name=useRef<HTMLInputElement>(null);
  useEffect(()=>{name.current?.focus();},[]);
  const ports=trip.jurisdiction==='US'?[]:[...new Set([...legacyPorts[trip.jurisdiction],...tripDeparturePorts.filter(port=>port.state===trip.jurisdiction).map(port=>port.name)])];
  const vessel=boats.find(boat=>boat.id===trip.vesselId);
  const inlineComfort=prompts.includes('covered-boat')||prompts.includes('heated-boat');
  const inlineSonar=prompts.includes('forward-facing-sonar');
  const inlineRestroom=tripFeaturesEnabled&&prompts.includes('onboard-restroom');
  const unavailableGearIds=trip.tripFeatures?.unavailableGearIds??[];
  const boatSelector=<div><label htmlFor={id+'-boat'}>Boat (optional)</label><select id={id+'-boat'} value={trip.vesselId??''} onChange={event=>{
          const vesselId=event.target.value||null;
          onChange({vesselId,...(tripFeaturesEnabled&&vesselId!==trip.vesselId&&unavailableGearIds.length?
            {tripFeatures:{...trip.tripFeatures,unavailableGearIds:[]}}:{})});
        }}>
          <option value="">No boat selected</option>{boats.map(boat=><option key={boat.id} value={boat.id}>{boat.label.trim()||'Unnamed boat'}</option>)}
        </select></div>;
  const gearChoices=(sonarPlacement?:'only'|'omit')=><FishingChoices kind="gear" sonarPlacement={sonarPlacement} ids={trip.gearIds} disabled={false}
          onChange={gearIds=>onChange({gearIds})}
          availability={tripFeaturesEnabled?{unavailableIds:unavailableGearIds,
            onChange:(gearIds,unavailableGearIds)=>onChange({gearIds,
              tripFeatures:{...trip.tripFeatures,unavailableGearIds}})}:undefined}/>;
  return <fieldset className={styles.panel}>
    <legend>{trip.title.trim()?'Edit trip':'Add trip'}</legend>
    <label>Trip name<input ref={name} maxLength={80} value={trip.title} onChange={event=>onChange({title:event.target.value})}/></label>
    <div className={styles.fields}>
      {trip.jurisdiction!=='US'&&<div><label htmlFor={id+'-state'}>State</label><select id={id+'-state'} value={trip.jurisdiction} onChange={event=>onChange({jurisdiction:event.target.value as Trip['jurisdiction']})}>
        <option value="OR">Oregon</option><option value="WA">Washington</option>
      </select></div>}
      <WaterwayField key={trip.jurisdiction} state={trip.jurisdiction} value={trip.waterway} onChange={waterway=>onChange({waterway})}/>
      <label>Launch town or port<input maxLength={80} list={id+'-ports'} value={trip.launchArea} onChange={event=>onChange({launchArea:event.target.value})}
        onBlur={event=>{if(trip.jurisdiction==='US')return;const name=canonicalDepartureName(event.target.value,trip.jurisdiction);if(name!==event.target.value)onChange({launchArea:name});}}/></label>
      <datalist id={id+'-ports'}>{ports.map(value=><option key={value} value={value}/>)}</datalist>
    </div>
    <Species selected={trip.species} onChange={species=>onChange({species})}/>
    {(inlineSonar||inlineComfort||inlineRestroom)&&<fieldset>
      <legend>Suggested trip details</legend>
      {inlineSonar&&gearChoices('only')}
      {inlineComfort&&<>{boatSelector}{vessel?<BoatComfort boat={vessel}
        covered={prompts.includes('covered-boat')} heated={prompts.includes('heated-boat')}
        onChange={patch=>onBoatChange(vessel.id,patch)}/>:<p>{boats.length?'Select the boat for this trip to answer about heating and cover.':'Add a boat under Manage boats to answer about heating and cover.'}</p>}</>}
      {inlineRestroom&&<RestroomQuestion role="guide" value={trip.tripFeatures?.onboardRestroom}
        onChange={answer=>onChange({tripFeatures:{...trip.tripFeatures,onboardRestroom:answer??null}})}/>}
    </fieldset>}
    <details>
      <summary>Season, methods and gear</summary>
      <div>
        <fieldset><legend>Operating months (optional)</legend>
          <div className={styles.choices}>{months.map((month,index)=>{
            const selected=trip.months.includes(index+1);
            return <button key={month} type="button" aria-pressed={selected} className={selected?styles.selected:undefined}
              onClick={()=>onChange({months:toggle(trip.months,index+1,!selected).sort((a,b)=>a-b)})}>{month}</button>;
          })}</div>
        </fieldset>
        <FishingChoices kind="method" ids={trip.methodIds} disabled={false}
          onChange={methodIds=>onChange({methodIds})}/>
        {gearChoices(inlineSonar?'omit':undefined)}
      </div>
    </details>
    <details>
      <summary>Boat, duration and booking</summary>
      <div className={styles.fields}>
        {!inlineComfort&&boatSelector}
        <div><label htmlFor={id+'-duration'}>Duration</label><select id={id+'-duration'} value={trip.duration} onChange={event=>onChange({duration:event.target.value as Trip['duration']})}>
          {Object.entries(duration).map(([key,label])=><option key={key} value={key}>{label}</option>)}
        </select></div>
        <div><label htmlFor={id+'-booking'}>Booking style</label><select id={id+'-booking'} value={trip.bookingStyle} onChange={event=>onChange({bookingStyle:event.target.value as Trip['bookingStyle']})}>
          {Object.entries(booking).map(([key,label])=><option key={key} value={key}>{label}</option>)}
        </select></div>
      </div>
    </details>
    {tripFeaturesEnabled&&<details>
      <summary>Equipment, departure ports and rates (optional)</summary>
      <TripFeaturesEditor role="guide" tripJurisdiction={trip.jurisdiction} inlineRestroom={inlineRestroom} value={trip.tripFeatures??{}}
        onChange={value=>onChange({tripFeatures:Object.keys(value).length?value:null})}/>
    </details>}
    <div className={styles.actions}><button type="button" onClick={onDone}>Done editing trip</button></div>
  </fieldset>;
}

function BoatComfort({boat,covered,heated,onChange}:{boat:Boat;covered:boolean;heated:boolean;onChange:(patch:Partial<Boat>)=>void}){
  if(!covered&&!heated)return null;
  return <fieldset><legend>Boat comfort</legend>
    <p>Applies to trips that use {boat.label.trim()||'this boat'}.</p>
    <div className={styles.choices}>
      {covered&&<label><input type="checkbox" checked={boat.covered} onChange={event=>onChange({covered:event.target.checked})}/>Covered</label>}
      {heated&&<label><input type="checkbox" checked={boat.heated} onChange={event=>onChange({heated:event.target.checked})}/>Heated</label>}
    </div>
  </fieldset>;
}

export function BoatFields({boat,used,inlineComfort=[],onChange,onRemove}:{boat:Boat;inlineComfort?:SuggestedTripGearId[];used:boolean;onChange:(patch:Partial<Boat>)=>void;onRemove:()=>void}){
  const id=useId();
  return <fieldset className={styles.panel}>
    <legend>{boat.label.trim()||'Unnamed boat'}</legend>
    <div className={styles.fields}>
      <label>Boat name<input maxLength={80} value={boat.label} onChange={event=>onChange({label:event.target.value})}/></label>
      <div><label htmlFor={id+'-style'}>Boat style</label><select id={id+'-style'} value={boat.type} onChange={event=>onChange({type:event.target.value})}>
        {vesselTypes.map(type=><option key={type}>{type}</option>)}
      </select></div>
      <label>Boat length in feet (optional)<input type="number" min="4" max="200" step="0.1"
        inputMode="decimal" value={boat.lengthFt??''} aria-describedby={id+'-length-help'}
        onChange={event=>onChange({lengthFt:event.target.value===''?null:event.target.valueAsNumber})}/>
        <small id={id+'-length-help'}>Enter 4–200 ft, using up to one decimal place.</small></label>
      <label>Maximum anglers (optional)<input type="number" min="1" max="30" value={boat.maxAnglers??''}
        onChange={event=>onChange({maxAnglers:event.target.value===''?null:Number(event.target.value)})}/></label>
    </div>
    <BoatComfort boat={boat} covered={!inlineComfort.includes('covered-boat')}
      heated={!inlineComfort.includes('heated-boat')} onChange={onChange}/>
    <fieldset><legend>Fish care (optional)</legend>
      <div className={styles.choices}>{fishCare.map(value=><label key={value}>
        <input type="checkbox" checked={boat.fishCare.includes(value)}
          onChange={event=>onChange({fishCare:toggle(boat.fishCare,value,event.target.checked)})}/>{value}
      </label>)}</div>
    </fieldset>
    {used?<p>Remove this boat from its trips before deleting it.</p>:<div className={styles.actions}>
      <button type="button" onClick={onRemove}>Remove boat</button>
    </div>}
  </fieldset>;
}

export function tripLocation(trip:Trip){
  return [trip.waterway.trim(),trip.launchArea.trim(),tripStateName(trip.jurisdiction)].filter(Boolean).join(' · ');
}

// Private edit markers have no meaning in a publication preview or a new trip.
export function withoutDraftClearMarkers(value:GuideTripFeaturesDraft):TripFeatures{
  const {beginnerFriendly,onboardRestroom,...features}=value;
  if(features.electronicsIds?.length===0)delete features.electronicsIds;
  if(features.unavailableGearIds?.length===0)delete features.unavailableGearIds;
  return {...features,...(typeof beginnerFriendly==='boolean'?{beginnerFriendly}:{}),
    ...(typeof onboardRestroom==='boolean'?{onboardRestroom}:{})};
}

export function TripPreview({trip,boat}:{trip:Trip;boat?:Boat}){
  const methods=fishingOptions.filter(option=>option.kind==='method'&&trip.methodIds.includes(option.id));
  const {electronics,gear}=captainTripGearLabels(trip.gearIds);
  const unavailable=captainTripGearLabels(trip.tripFeatures?.unavailableGearIds??[]);
  return <li className={styles.trip}>
    <div>
      <strong>{trip.title}</strong>
      <p>{tripLocation(trip)}</p>
      {trip.species.length>0&&<p>{trip.species.join(', ')}</p>}
      {trip.months.length>0&&<p>{trip.months.map(month=>months[month-1]).join(', ')}</p>}
      {methods.length>0&&<p><strong>Methods:</strong> {methods.map(option=>option.label).join(', ')}</p>}
      {electronics.length>0&&<p><strong>Electronics:</strong> {electronics.join(', ')}</p>}
      {gear.length>0&&<p><strong>Gear:</strong> {gear.join(', ')}</p>}
      {unavailable.electronics.length+unavailable.gear.length>0&&
        <p><strong>No longer aboard:</strong> {[...unavailable.electronics,...unavailable.gear].join(', ')}</p>}
      {boat&&<p>{[boat.label,boat.type,boat.lengthFt!=null&&`${boat.lengthFt} ft`,boat.maxAnglers&&`${boat.maxAnglers} anglers`,boat.covered&&'Covered',
        boat.heated&&'Heated',...boat.fishCare.filter(item=>
          !(item==='Filleting'&&trip.tripFeatures?.filleting)&&!(item==='Bagging'&&trip.tripFeatures?.bagging))].filter(Boolean).join(' · ')}</p>}
      <p>{[trip.duration!=='unspecified'&&duration[trip.duration],booking[trip.bookingStyle]].filter(Boolean).join(' · ')}</p>
      {trip.tripFeatures&&<TripFeaturesSummary role="guide" tripJurisdiction={trip.jurisdiction} value={withoutDraftClearMarkers(trip.tripFeatures)}/>}
    </div>
  </li>;
}
