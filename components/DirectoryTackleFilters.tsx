'use client';

import {useState} from 'react';
import type {DirectoryTackle} from '@/lib/directory';
import {directoryTackleSelection,normalizeGuideSearch,type DirectoryTackleKind} from '@/lib/directory-query';
import {equipmentCatalog,type EquipmentBrand} from '@/lib/trip-features/catalog.mjs';

export default function DirectoryTackleFilters({kind,selection,disabled,onChange}:{
 kind:DirectoryTackleKind;
 selection?:DirectoryTackle;
 disabled:boolean;
 onChange:(selection?:DirectoryTackle)=>void;
}) {
 const [search,setSearch]=useState('');
 const query=normalizeGuideSearch(search);
 const groups=equipmentCatalog[kind];
 const brand=selection?.brand??'';
 const model=selection?.model??'';
 const selected=groups.find(group=>group.brand===brand);
 const matches=(value:string)=>normalizeGuideSearch(value).includes(query);
 const brandMatches=(group:typeof groups[number])=>[group.brand,...group.aliases].some(matches);
 const modelMatches=(group:EquipmentBrand,value:string)=>[value,...(group.modelAliases?.[value]??[])].some(matches);
 const choices=groups.filter(group=>group===selected||brandMatches(group)||group.models.some(value=>modelMatches(group,value)));
 const models=selected?.models.filter(value=>value===model||brandMatches(selected)||modelMatches(selected,value))??[];
 const label=kind==='rod'?'Rod':'Reel';

 return <fieldset className="directory-boat-choices" disabled={disabled}>
  <legend>{label}</legend>
  <label>Find a {kind} brand or model
   <input type="search" value={search} maxLength={100} onChange={event=>setSearch(event.target.value)}/>
  </label>
  <label>{label} brand
   <select value={brand} onChange={event=>onChange(directoryTackleSelection(kind,event.target.value))}>
    <option value="">Any brand</option>
    {choices.map(group=><option key={group.brand}>{group.brand}</option>)}
   </select>
  </label>
  <label>{label} model
   <select value={model} disabled={!selected} onChange={event=>onChange(directoryTackleSelection(kind,brand,event.target.value))}>
    <option value="">Any model</option>
    {models.map(value=><option key={value}>{value}</option>)}
   </select>
  </label>
  {query&&(!choices.length||Boolean(selected&&!models.length))&&<p role="status">No matching {kind} choices.</p>}
 </fieldset>;
}
