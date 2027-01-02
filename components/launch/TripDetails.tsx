'use client';

import {Fragment,useId} from 'react';
import {saltwaterFirstSpecies,selectableSpeciesLabels,speciesChoiceLabel,updateSpeciesChoice} from '../../lib/trip-features/catalog.mjs';
import StarRating from './StarRating';
import {BOAT_AMENITY_FIELDS,CATCH_CARE_FIELDS,FISH_LANDED_MAX,GUIDE_SMOKED_FIELD,REVIEW_SPECIES,selectedSpecies,TRIP_FIELDS,isTripHighlight,type TripDraft,type TripField} from './trip-responses';

/** Optional, versioned questions; the caller must validate before submission. */
export function TripDetails({draft,onChange,children,showBoatAmenities=true,inlineFields=[],inlineQuestions}:{draft:TripDraft;onChange:(draft:TripDraft)=>void;children?:React.ReactNode;inlineQuestions?:React.ReactNode;inlineFields?:readonly TripField[];showBoatAmenities?:boolean}) {
  return <details>
    <summary>Tell us more</summary>
    <h4>Tell us more about your trip</h4>
    <p>These questions are optional. Answer only what applies to your experience; please leave out names and other personal details.</p>
    {children}
    <details>
      <summary>Catch care (optional)</summary>
      <TripFields fields={CATCH_CARE_FIELDS} draft={draft} onChange={onChange}/>
    </details>
    <TripFields fields={(showBoatAmenities?otherTripFields:tripFieldsWithoutBoatAmenities).filter(field=>!inlineFields.includes(field))} draft={draft} onChange={onChange} afterSetting={inlineQuestions}/>
  </details>;
}

// Earlier effort responses remain in the draft without asking for the typed effort rating twice.
const otherTripFields=TRIP_FIELDS.filter(field=>field.key!=='effort'&&field!==GUIDE_SMOKED_FIELD&&!isTripHighlight(field.key)&&!CATCH_CARE_FIELDS.includes(field));
const tripFieldsWithoutBoatAmenities=otherTripFields.filter(field=>!BOAT_AMENITY_FIELDS.includes(field));

export function TripFields({fields,draft,onChange,afterSetting}:{
  fields:readonly TripField[];
  afterSetting?:React.ReactNode;
  draft:TripDraft;
  onChange:(draft:TripDraft)=>void;
}) {
  const prefix=useId();
  function update(key:string,value:string|string[]) {
    const next={...draft};
    if(value==='') delete next[key]; else next[key]=value;
    if(key==='forward_sonar'&&value!=='value:used'){
      for(const field of TRIP_FIELDS)if(field.requiresSonarUse)delete next[field.key];
    }
    onChange(next);
  }
  return <>{fields.map(field=>{
      if(field.requiresSonarUse&&draft.forward_sonar!=='value:used')return null;
      const id=`${prefix}-${field.key}`, entry=draft[field.key]??'';
      if(field.kind==='species')return <SpeciesChoices key={field.key} field={field} entry={entry} onChange={value=>update(field.key,value)}/>;
      if(typeof entry!=='string')return null;
      const highlight=isTripHighlight(field.key);
      if(field.kind==='rating')return <StarRating key={field.key} label={field.label}
        value={entry.startsWith('value:')?entry.slice(6):highlight?'':entry}
        notApplicableLabel={highlight||field.notApplicableLabel===false?undefined:field.notApplicableLabel??'Not applicable'}
        onChange={value=>update(field.key,value===''||value==='na'?value:`value:${value}`)}/>;
      const minuteMode=entry==='na'?'na':entry.startsWith('value:')?'value':'';
      const choices=field.kind==='boolean'?[{value:'yes',label:'Yes'},{value:'no',label:'No'}]:(field.options??[]);
      if(field.kind==='count')return <div key={field.key}>
        <label htmlFor={id}>{field.label} (optional)</label>
        <input id={id} type="number" inputMode="numeric" min={0} max={FISH_LANDED_MAX} step={1}
          aria-describedby={`${id}-help`} value={entry.startsWith('value:')?entry.slice(6):''}
          onChange={event=>update(field.key,event.target.value===''?'':`value:${event.target.value}`)}/>
        <p id={`${id}-help`}>Include fish your group released. Enter 0 if none landed.</p>
      </div>;
      return <Fragment key={field.key}><div>
        <label htmlFor={id}>{field.label}</label>
        {field.kind==='minutes' ? <>
          <select id={id} value={minuteMode} onChange={event=>update(field.key,event.target.value==='value'?'value:':event.target.value)}>
            <option value="">Not answered</option><option value="na">Not applicable</option><option value="value">Enter minutes</option>
          </select>
          {minuteMode==='value' && <><label htmlFor={`${id}-minutes`}>Minutes</label><input id={`${id}-minutes`} type="number" min="0" max="1440" step="1" value={entry.slice(6)} onChange={event=>update(field.key,`value:${event.target.value}`)}/></>}
        </> : <select id={id} value={highlight&&entry==='na'?'':entry} onChange={event=>update(field.key,event.target.value)}>
          <option value="">Not answered</option>{!highlight&&field.notApplicableLabel!==false&&<option value="na">{field.notApplicableLabel??'Not applicable'}</option>}{choices.map(choice=><option key={choice.value} value={`value:${choice.value}`}>{choice.label}</option>)}
        </select>}
      </div>{field.key==='setting'&&afterSetting}</Fragment>;
    })}</>;
}

// Sort suggestions only. A stored review keeps its original target order.
const orderedSpecies=saltwaterFirstSpecies(selectableSpeciesLabels(REVIEW_SPECIES));
const commonSpecies=new Set(['Chinook Salmon','Coho Salmon','Steelhead','Sturgeon','Walleye','Striped bass','Tuna','Halibut','Rockfish','Lingcod','Other','Unknown']);

export function SpeciesChoices({field,entry,onChange}:{
  field:TripField;entry:string|string[];onChange:(value:string|string[])=>void;
}) {
  const selected=selectedSpecies(entry);
  const visibleSelected=selectableSpeciesLabels(selected);
  function choice(species:string){
    return <label key={species}>
      <input type="checkbox" checked={visibleSelected.includes(species)} onChange={event=>{
        const next=updateSpeciesChoice(selected,species,event.target.checked);
        onChange(next.length?next:'');
      }}/>{species}
    </label>;
  }
  const moreSelected=visibleSelected.filter(species=>!commonSpecies.has(species));
  return <fieldset>
    <legend>{field.label}</legend>
    <p>Select all that apply.</p>
    <div className="trip-species-choices">{orderedSpecies.filter(species=>commonSpecies.has(species)).map(choice)}</div>
    <details><summary>Other species{moreSelected.length?' ('+moreSelected.join(', ')+')':''}</summary>
      <div className="trip-species-choices">{orderedSpecies.filter(species=>!commonSpecies.has(species)).map(choice)}</div>
    </details>
    {selected.filter(value=>speciesChoiceLabel(value)===null).map(value=><button key={value} type="button" onClick={()=>{
      const next=selected.filter(item=>item!==value);onChange(next.length?next:'');
    }}>Remove previously saved {value}</button>)}
    <label><input type="checkbox" checked={entry==='na'} onChange={event=>onChange(event.target.checked?'na':'')}/>Not applicable</label>
  </fieldset>;
}
