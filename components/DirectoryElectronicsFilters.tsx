'use client';

import {useState} from 'react';
import {directoryElectronicsBrands,directoryElectronicsCategories,directoryElectronicsSelection,type DirectoryElectronicsFilter} from '@/lib/directory-query';
import {getMarineElectronicsProduct,searchMarineElectronics} from '@/lib/trip-features/marine-electronics.mjs';

export default function DirectoryElectronicsFilters({selection,disabled,onChange}:{
 selection?:DirectoryElectronicsFilter;
 disabled:boolean;
 onChange:(selection?:DirectoryElectronicsFilter)=>void;
}){
 const [showModels,setShowModels]=useState(false);
 const [modelQuery,setModelQuery]=useState('');
 const category=selection?.categoryId??'';
 const brand=selection?.brand??'';
 const chosen=getMarineElectronicsProduct(selection?.productId);
 const candidates=showModels&&(modelQuery.trim()||brand)
  ?searchMarineElectronics(modelQuery,category).filter(product=>!brand||product.brand===brand).slice(0,20)
  :[];
 const models=chosen&&!candidates.some(product=>product.id===chosen.id)?[chosen,...candidates]:candidates;

 return <div className="directory-electronics-filter">
  <label>Electronics capability
   <select value={category} disabled={disabled} onChange={event=>{
    setModelQuery('');
    onChange(directoryElectronicsSelection(event.target.value));
   }}>
    <option value="">Any electronics</option>
    {directoryElectronicsCategories.map(({id,label})=><option key={id} value={id}>{label}</option>)}
   </select>
  </label>
  {category&&<details onToggle={event=>setShowModels(event.currentTarget.open)}>
   <summary>Exact electronics brand or model{selection?.brand||chosen?' (filtered)':''}</summary>
   {showModels&&<div className="directory-boat-choices">
    <label>Electronics brand
     <select value={brand} disabled={disabled} onChange={event=>{
      setModelQuery('');
      onChange(directoryElectronicsSelection(category,event.target.value));
     }}>
      <option value="">Any brand</option>
      {directoryElectronicsBrands(category).map(name=><option key={name}>{name}</option>)}
     </select>
    </label>
    <label>Find an electronics model
     <input type="search" value={modelQuery} maxLength={100} disabled={disabled}
      placeholder="Model name or number" onChange={event=>setModelQuery(event.target.value)}/>
    </label>
    <label>Exact electronics model
     <select value={chosen?.id??''} disabled={disabled} onChange={event=>onChange(directoryElectronicsSelection(category,brand,event.target.value))}>
      <option value="">Any model</option>
      {models.map(product=><option key={product.id} value={product.id}>{product.brand} {product.model}</option>)}
     </select>
    </label>
    {modelQuery.trim()&&!candidates.length&&<p role="status">No catalog models match this text.</p>}
   </div>}
  </details>}
 </div>;
}
