'use client';

import {useCallback,useEffect,useRef,useState} from 'react';
import {selectableTripGearOptions,trollingRodHolderModels} from '@/lib/captain-fishing/catalog.mjs';
import {marineElectronicsCatalog} from '@/lib/trip-features/marine-electronics.mjs';
import {fetchCaptainTripsForProfile,type CaptainTripSource} from '@/lib/public-captain-trips';
import {TripsError,type createCaptainTripsClient,type OwnerEquipment,type EquipmentChange,type EquipmentScope} from './captain-trips-client';
import styles from './captain-trips.module.css';

const gear=selectableTripGearOptions();
const products=marineElectronicsCatalog;
const holderIds=new Set(trollingRodHolderModels.map(item=>item.id));
const gearCategories=gear.filter(item=>!holderIds.has(item.id));
const labels=new Map([...gear.map(item=>[item.id,item.label] as const),
  ...products.map(item=>[item.id,item.brand+' '+item.model] as const)]);
type Target={scopeId:string;label:string};
type Loaded={inventory:OwnerEquipment;targets:Target[]};

function report(scope:EquipmentScope,change:EquipmentChange){
  const aboard=change.kind==='gear'?scope.gearIds:scope.electronicsIds;
  const removed=change.kind==='gear'?scope.unavailableGearIds:scope.unavailableElectronicsIds;
  return aboard.includes(change.id)?true:removed.includes(change.id)?false:undefined;
}

function unavailableCategory(scope:EquipmentScope,changes:EquipmentChange[],productId:string){
  const category=products.find(product=>product.id===productId)?.categoryId;
  if(!category)return;
  const pending=changes.find(change=>change.kind==='gear'&&change.id===category);
  const absent=pending?!pending.present:scope.unavailableGearIds.includes(category);
  return absent?labels.get(category):undefined;
}

export function CurrentGearEditor({api,sourceId,jurisdiction='OR'}:{api:ReturnType<typeof createCaptainTripsClient>;sourceId:string;jurisdiction?:CaptainTripSource['jurisdiction']}){
  const [loaded,setLoaded]=useState<Loaded|null>(null);
  const [target,setTarget]=useState<Target|null>(null);
  const [selected,setSelected]=useState('');
  const [changes,setChanges]=useState<EquipmentChange[]>([]);
  const [busy,setBusy]=useState(false);
  const [stale,setStale]=useState(false);
  const [closed,setClosed]=useState(false);
  const [message,setMessage]=useState('');
  const [loadError,setLoadError]=useState('');
  const active=useRef<AbortController|null>(null);
  const scope=loaded?.inventory.items.find(item=>item.scopeId===target?.scopeId);
  const available=loaded?.targets.some(item=>item.scopeId===target?.scopeId);
  const version=loaded?.inventory.publishedVersion;
  const blockedCategory=scope?changes.filter(change=>change.kind==='electronics'&&change.present)
    .map(change=>unavailableCategory(scope,changes,change.id)).find(Boolean):undefined;

  const reload=useCallback(async({keepChoices=false,open=false}={})=>{
    active.current?.abort();
    const controller=new AbortController();
    active.current=controller;
    setBusy(true);setLoadError('');
    try{
      const [inventory,profile]=await Promise.all([
        api.loadEquipment(controller.signal),
        fetchCaptainTripsForProfile({jurisdiction,sourceId},controller.signal),
      ]);
      if(controller.signal.aborted)return;
      const targets:Target[]=[];
      if(inventory.items.length){
        if(!profile||profile.publishedVersion!==inventory.publishedVersion)throw new Error('Publication changed');
        for(const item of inventory.items){
          const trip=profile.offerings.find(offering=>offering.id===item.offeringId&&offering.vesselId===item.vesselId);
          if(!trip)throw new Error('Published trip unavailable');
          const boat=profile.vessels.find(vessel=>vessel.id===item.vesselId);
          const label=[trip.title,trip.waterway,boat?.label??'No linked boat'].join(' · ');
          targets.push({scopeId:item.scopeId,label});
        }
      }
      setLoaded({inventory,targets});setStale(false);
      if(open)setTarget(targets[0]??null);
      return true;
    }catch(error){
      if(controller.signal.aborted)return;
      if(error instanceof TripsError&&['forbidden','sign_in_required'].includes(error.code)){
        setClosed(true);
      }else if(error instanceof TripsError&&['trip_features_unavailable','launch_unavailable'].includes(error.code)){
        setStale(true);
        setLoadError(keepChoices?'Gear updates are paused. Your pending choices are still here.':'Gear updates are paused. Try again later.');
      }else{
        setStale(true);setLoadError('Couldn’t load the current published gear.');
      }
    }finally{if(!controller.signal.aborted)setBusy(false);}
  },[api,sourceId,jurisdiction]);

  useEffect(()=>()=>active.current?.abort(),[reload]);

  function edit(item:Target|null){
    setTarget(item);setSelected('');setChanges([]);setMessage('');
  }

  function stage(present:boolean){
    if(!scope||!selected)return;
    const kind=products.some(product=>product.id===selected)?'electronics':'gear';
    const category=kind==='electronics'&&present?unavailableCategory(scope,changes,selected):undefined;
    if(category){
      setMessage(`Mark ${category} aboard before adding its product.`);
      return;
    }
    const change:EquipmentChange={kind,id:selected,present};
    const next=changes.filter(item=>item.id!==selected);
    if(report(scope,change)!==present)next.push(change);
    if(next.length>26){setMessage('Save these 26 changes before adding more.');return;}
    setChanges(next);setSelected('');setMessage('');
  }

  async function save(){
    if(!scope||!version||!available||!changes.length||busy||stale||blockedCategory)return;
    const controller=active.current;
    setBusy(true);setMessage('');
    try{
      const inventory=await api.setEquipment(scope,version,changes);
      if(controller?.signal.aborted)return;
      setLoaded(current=>current&&{...current,inventory});
      setChanges([]);setSelected('');
      window.dispatchEvent(new Event('captain-equipment-updated'));
      const verified=await reload();
      setMessage(verified?'Current gear updated on your published trip.':'Gear was saved. Reload current gear to verify it.');
    }catch(error){
      if(controller?.signal.aborted)return;
      if(error instanceof TripsError&&error.code==='conflict'){
        setStale(true);setMessage('The published trip or its gear changed. Review your pending choices against the latest gear before saving again.');
        await reload({keepChoices:true});
      }else if(error instanceof TripsError&&['forbidden','sign_in_required'].includes(error.code)){
        setClosed(true);
      }else if(error instanceof TripsError&&['trip_features_unavailable','launch_unavailable'].includes(error.code)){
        setStale(true);setLoadError('Gear updates are paused. Your pending choices are still here.');
      }else if(error instanceof TripsError&&error.code==='equipment_category_unavailable'){
        setMessage('Mark the equipment category aboard or undo the pending product addition. Your choices are still here.');
      }else if(error instanceof TripsError&&error.code==='invalid_input'){
        setMessage('Check the pending equipment choices and try again.');
      }else{
        setStale(true);setLoadError('Couldn’t confirm the update. Reload current gear to check your pending choices.');
      }
    }finally{if(!controller?.signal.aborted)setBusy(false);}
  }

  if(closed)return null;
  const currentLabel=loaded?.targets.find(item=>item.scopeId===target?.scopeId)?.label??target?.label;
  return <section className={styles.panel} aria-label="Current published gear">
    {!target&&!stale&&(!loaded||loaded.targets.length>0)&&
      <button type="button" disabled={busy} onClick={()=>{
        const first=loaded?.targets[0];
        if(first)edit(first);
        else void reload({open:true});
      }}>Update current gear</button>}
    {!target&&busy&&<p role="status">Loading current gear…</p>}
    {!target&&loaded?.targets.length===0&&!stale&&<p>No published trips are eligible for gear updates.</p>}
    {target&&<>
      <h4>Update current gear</h4>
      <p>Save gear changes directly to this published trip. Other trip edits still use your private draft.</p>
      <fieldset className={styles.panel} disabled={busy}>
        <legend>Published trip and boat</legend>
        {available?<label>Trip and boat
          <select value={scope?.offeringId??''} disabled={!!changes.length} onChange={event=>{
            const next=loaded?.inventory.items.find(item=>item.offeringId===event.target.value);
            const option=loaded?.targets.find(item=>item.scopeId===next?.scopeId);
            if(option)edit(option);
          }}>{loaded?.targets.map((item,index)=><option key={item.scopeId} value={loaded.inventory.items[index].offeringId}>{item.label}</option>)}</select>
        </label>:<p role="alert">{currentLabel} is no longer available for this update. Discard the pending changes to choose another trip.</p>}
        {scope&&available&&<>
          <p><strong>Aboard</strong> · {[...scope.gearIds,...scope.electronicsIds].map(id=>labels.get(id)).filter(Boolean).join(', ')||'None reported'}</p>
          <p><strong>No longer aboard</strong> · {[...scope.unavailableGearIds,...scope.unavailableElectronicsIds].map(id=>labels.get(id)).filter(Boolean).join(', ')||'None reported'}</p>
          <label>Equipment
            <select value={selected} onChange={event=>setSelected(event.target.value)}>
              <option value="">Choose gear or a product</option>
              <optgroup label="Gear categories">{gearCategories.map(item=><option key={item.id} value={item.id}>{item.label}</option>)}</optgroup>
              <optgroup label="Trolling rod holder models (optional)">{trollingRodHolderModels.map(item=><option key={item.id} value={item.id}>{item.label}</option>)}</optgroup>
              <optgroup label="Named electronics">{products.map(item=><option key={item.id} value={item.id}>{labels.get(item.id)}</option>)}</optgroup>
            </select>
          </label>
          <div className={styles.actions}>
            <button type="button" disabled={!selected||stale} onClick={()=>stage(true)}>Mark aboard</button>
            <button type="button" disabled={!selected||stale} onClick={()=>stage(false)}>Mark no longer aboard</button>
          </div>
        </>}
        {!!changes.length&&<>
          <strong>Pending changes</strong>
          <ul>{changes.map(change=><li key={change.id}>{labels.get(change.id)} · {change.present?'Aboard':'No longer aboard'}{' '}
            <button type="button" aria-label={'Undo '+labels.get(change.id)} onClick={()=>setChanges(changes.filter(item=>item.id!==change.id))}>Undo</button>
          </li>)}</ul>
        </>}
        {blockedCategory&&<p role="status">Mark {blockedCategory} aboard or undo the pending product addition.</p>}
        <div className={styles.actions}>
          <button type="button" disabled={!changes.length||!available||stale||!!blockedCategory} onClick={()=>void save()}>Save current gear</button>
          <button type="button" onClick={()=>edit(null)}>{changes.length?'Discard changes and close':'Close gear updates'}</button>
        </div>
      </fieldset>
    </>}
    {loadError&&<p role="alert">{loadError}{' '}<button type="button" disabled={busy} onClick={async()=>{
      if(await reload({keepChoices:changes.length>0,open:!target})&&target)
        setMessage(changes.length?'Current gear reloaded. Review your pending choices before saving.':'Current gear reloaded.');
    }}>Retry loading gear</button></p>}
    {message&&<p role="status">{message}</p>}
  </section>;
}
