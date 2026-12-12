'use client';

import {useId,useState,type ReactNode} from 'react';
import {amenitySections,amenityText,normalizeAmenities,normalizeWebsite,type Amenities,type AmenityField} from '@/lib/guide-amenities/schema.mjs';
import {selectableNamedWaters,sharedWaterName,type FishingState} from '@/lib/trip-features/waters.mjs';
import {methodSplit,speciesFromListing,speciesSplit,watersFromListing,type QuickPickRegion} from '@/lib/guide-amenities/quick-picks.mjs';

/** Patch 38: the one intro line for the claim form's questions and the owner's editor. */
export const INTAKE_INTRO='Anglers search by river, fish and boat. Guides who fill this in show up in more searches.';

/** Form state: numbers are kept as typed text; undefined / '' / [] mean "not answered". */
export type AmenityDraft = Record<string, boolean|string|string[]|undefined>;

export function draftFromAmenities(amenities:Amenities|null|undefined):AmenityDraft {
  const draft:AmenityDraft={};
  for(const [key,value] of Object.entries(amenities??{})){
    draft[key]=typeof value==='number'?String(value):Array.isArray(value)?[...value]:value as boolean|string;
  }
  return draft;
}

/** The payload to save, or null when a typed value is out of range (the message says which). */
export function amenitiesFromDraft(draft:AmenityDraft):{amenities:Amenities|null;problem:string|null} {
  const out:Record<string,unknown>={};
  for(const section of amenitySections)for(const field of section.fields){
    const value=draft[field.key];
    if(value===undefined||value===''||(Array.isArray(value)&&!value.length))continue;
    if(field.kind==='integer'||field.kind==='length'){
      const n=Number(String(value).trim());
      if(!Number.isFinite(n))return {amenities:null,problem:`${field.label}: enter a number.`};
      out[field.key]=n;
    }else out[field.key]=typeof value==='string'?value.trim():value;
  }
  const amenities=normalizeAmenities(out);
  if(amenities)return {amenities,problem:null};
  for(const field of amenitySections.flatMap(section=>section.fields)){
    if(!(field.key in out))continue;
    if(!normalizeAmenities({...(field.key==='minAge'?{kidFriendly:true}:{}),[field.key]:out[field.key]})){
      const hint=field.kind==='integer'?` Use a whole number from ${field.min} to ${field.max}.`:
        field.kind==='length'?' Use 4 to 200 feet.':field.kind==='url'?' Use your full web address, for example https://yourguideservice.com.':
        field.kind==='text'?` Up to ${field.max} characters, no links, emails or phone numbers.`:'';
      return {amenities:null,problem:`${field.label}: check this answer.${hint}`};
    }
  }
  return {amenities:null,problem:'Some answers conflict. Check life jackets and minimum age.'};
}

/**
 * What the claim form knows from the listing page. waters: names the listing shows (service areas, advertised waters,
 * directory notes), matched to the catalog for its jurisdiction; species: the listing's own species labels.
 */
export type ClaimListing={businessName?:string|null;website?:string|null;jurisdiction?:'OR'|'WA'|'US';
  waters?:readonly string[];species?:readonly string[]};

/** Claim-time prefill from what the listing already shows; anything the checklist would not accept is left blank. */
export function draftFromListing(listing:ClaimListing|undefined):AmenityDraft {
  const draft:AmenityDraft={};
  const name=listing?.businessName?amenityText(listing.businessName,120):undefined;
  if(name)draft.businessName=name;
  const website=listing?.website&&/^https:/i.test(listing.website)?normalizeWebsite(listing.website):undefined;
  if(website)draft.website=website;
  const waters=watersFromListing(listing?.waters??[],listing?.jurisdiction);
  if(waters.length)draft.waters=waters;
  const {species,speciesOther}=speciesFromListing(listing?.species??[]);
  if(species.length)draft.species=species;
  if(speciesOther)draft.speciesOther=speciesOther;
  return draft;
}

// Named-waters picker: type to search the Oregon and Washington catalog; picks show as removable chips.
function WatersPicker({id,label,selected,onChange,disabled,options,max}:{id:string;label:string;selected:string[];
  onChange:(next:string[])=>void;disabled:boolean;options:readonly {value:string;label:string}[];max:number}) {
  const [query,setQuery]=useState('');
  const name=(value:string)=>sharedWaterName(value)??options.find(option=>option.value===value)?.label??value;
  const matches=query.trim().length<2?[]:(['OR','WA'] as FishingState[]).flatMap(state=>selectableNamedWaters(state,query)
    .map(water=>({value:water.id,label:`${water.name}${sharedWaterName(water.id)?'':` (${state==='OR'?'Oregon':'Washington'})`}`})))
    .filter(match=>!selected.includes(match.value)).slice(0,8);
  return <fieldset className="amenity-row"><legend>{label}</legend>
    {selected.length>0&&<p className="amenity-chips">{selected.map(value=><button key={value} type="button" disabled={disabled}
      aria-label={`Remove ${name(value)}`} onClick={()=>onChange(selected.filter(item=>item!==value))}>{name(value)} ×</button>)}</p>}
    {selected.length<max&&<><label htmlFor={id}>Search rivers, bays and lakes</label>{' '}
      <input id={id} type="search" autoComplete="off" disabled={disabled} value={query} placeholder="e.g. Siletz"
        onChange={event=>setQuery(event.target.value)}/>
      {matches.length>0&&<ul className="amenity-matches">{matches.map(match=><li key={match.value}>
        <button type="button" disabled={disabled} onClick={()=>{onChange([...selected,match.value]);setQuery('');}}>+ {match.label}</button>
      </li>)}</ul>}
      {query.trim().length>=2&&!matches.length&&<p className="muted">Not in our list? Add it under “Other waters”.</p>}</>}
  </fieldset>;
}

const answeredIn=(fields:readonly AmenityField[],draft:AmenityDraft)=>fields.filter(field=>{
  const value=draft[field.key];return !(value===undefined||value===''||(Array.isArray(value)&&!value.length));
}).length;

// Hidden while their parent answer makes them meaningless; their values are cleared at the same moment.
function hidden(field:AmenityField,draft:AmenityDraft){
  if(field.key==='minAge')return draft.kidFriendly!==true;
  if(field.key==='lifeJacketTypes'||field.key==='kidsLifeJackets')return draft.lifeJackets===false;
  return false;
}

/**
 * region: which species show first ('pnw' for Oregon / Washington listings). listingSpecies: the listing's own species,
 * shown first. omit: fields asked elsewhere (the claim form asks for the website in its own step).
 * The first section ("Your business & where you fish") is open; the others are collapsed rows with an answered count.
 */
export function AmenitiesChecklist({value,onChange,intro,disabled=false,region='pnw',listingSpecies=[],omit=[]}:{value:AmenityDraft;
  onChange:(next:AmenityDraft)=>void;intro?:ReactNode;disabled?:boolean;region?:QuickPickRegion;listingSpecies?:readonly string[];omit?:readonly string[]}) {
  const prefix=useId();
  function set(key:string,next:AmenityDraft[string]){
    const draft={...value,[key]:next};
    if(key==='kidFriendly'&&next!==true)delete draft.minAge;
    if(key==='lifeJackets'&&next===false){delete draft.lifeJacketTypes;delete draft.kidsLifeJackets;}
    onChange(draft);
  }
  function control(field:AmenityField){
    const id=`${prefix}-${field.key}`;
    const current=value[field.key];
    switch(field.kind){
      case 'boolean':
        return <p key={field.key} className="amenity-row"><label htmlFor={id}>{field.label}</label>{' '}
          <select id={id} disabled={disabled} value={current===true?'yes':current===false?'no':''}
            onChange={event=>set(field.key,event.target.value==='yes'?true:event.target.value==='no'?false:undefined)}>
            <option value="">Not answered</option><option value="yes">Yes</option><option value="no">No</option>
          </select></p>;
      case 'enum':
        return <p key={field.key} className="amenity-row"><label htmlFor={id}>{field.label}</label>{' '}
          <select id={id} disabled={disabled} value={typeof current==='string'?current:''}
            onChange={event=>set(field.key,event.target.value||undefined)}>
            <option value="">Not answered</option>
            {field.options.map(option=><option key={option.value} value={option.value}>{option.label}</option>)}
          </select></p>;
      case 'list': {
        const selected=Array.isArray(current)?current:[];
        const box=(option:{value:string;label:string})=><label key={option.value} className="amenity-choice">
          <input type="checkbox" disabled={disabled} checked={selected.includes(option.value)}
            onChange={event=>set(field.key,event.target.checked?[...selected,option.value]:selected.filter(item=>item!==option.value))}/>
          {' '}{option.label}</label>;
        // Species and methods: the common choices first, the rest behind "More species" / "More methods".
        const split=field.key==='species'?speciesSplit(region,selected,listingSpecies):field.key==='methods'?methodSplit(selected):null;
        if(!split)return <fieldset key={field.key} className="amenity-row"><legend>{field.label}</legend>{field.options.map(box)}</fieldset>;
        return <fieldset key={field.key} className="amenity-row"><legend>{field.label}</legend>
          {split.top.map(box)}
          {split.more.length>0&&<details className="amenity-more">
            <summary>{field.key==='species'?'More species':'More methods'}</summary>
            {split.more.map(box)}
          </details>}
        </fieldset>;
      }
      case 'waters':
        return <WatersPicker key={field.key} id={id} label={field.label} disabled={disabled} options={field.options} max={field.max}
          selected={Array.isArray(current)?current:[]} onChange={next=>set(field.key,next)}/>;
      case 'url':
        return <p key={field.key} className="amenity-row"><label htmlFor={id}>{field.label}</label>{' '}
          <input id={id} type="url" inputMode="url" autoComplete="url" placeholder="https://" disabled={disabled} maxLength={field.max}
            value={typeof current==='string'?current:''} onChange={event=>set(field.key,event.target.value)}/></p>;
      case 'integer': case 'length':
        return <p key={field.key} className="amenity-row"><label htmlFor={id}>{field.label}</label>{' '}
          <input id={id} type="number" inputMode={field.kind==='integer'?'numeric':'decimal'} disabled={disabled}
            min={field.kind==='integer'?field.min:4} max={field.kind==='integer'?field.max:200} step={field.kind==='integer'?1:0.1}
            value={typeof current==='string'?current:''} onChange={event=>set(field.key,event.target.value)}/></p>;
      case 'text':
        return <p key={field.key} className="amenity-row"><label htmlFor={id}>{field.label}</label>{' '}
          <input id={id} type="text" disabled={disabled} maxLength={field.max} value={typeof current==='string'?current:''}
            onChange={event=>set(field.key,event.target.value)}/>
          {field.max>=200&&<small> {Array.from(typeof current==='string'?current:'').length}/{field.max}</small>}</p>;
    }
  }
  return <div className="amenities-checklist">
    {intro}
    {amenitySections.map((section,index)=>{
      const fields=section.fields.filter(field=>!omit.includes(field.key));
      const answered=answeredIn(fields,value);
      return <details key={section.id} open={index===0} className={index===0?'amenity-section-main':'amenity-section-row'}>
        <summary>{section.label}{index>0&&<span className="amenity-count">{answered>0?`${answered} answered`:'Not answered'}</span>}</summary>
        {fields.filter(field=>!hidden(field,value)).map(control)}
      </details>;
    })}
  </div>;
}
