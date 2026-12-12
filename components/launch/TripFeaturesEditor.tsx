'use client';

import {useId,useRef,useState,type KeyboardEvent,type ReactNode} from 'react';
import {
  fishingGearGroups,projectFishingOptionIds,selectableFishingOptions,trollingRodHolderModels,
  type FishingOption,type FishingOptionKind,
} from '@/lib/captain-fishing/catalog.mjs';
import {canonicalDepartureName,equipmentCatalog,matchEquipmentBrand,matchEquipmentModel,tripDeparturePorts} from '@/lib/trip-features/catalog.mjs';
import {getMarineElectronicsProduct,marineElectronicsCatalog} from '@/lib/trip-features/marine-electronics.mjs';
import {
  maxTripElectronics,tripPortStates,validBoatLengthFt,validGuideTripFeaturesDraft,validTripFeatureName,validTripFeatures,
  type GuideTripFeaturesDraft,type DeparturePort,type PortState,type TripJurisdiction,type Equipment,type FeeBasis,type FishService,type LimitAnswer,type Money,
  type PriceBasis,type ServiceStatus,type TripFeatureRole,type TripFeatures,
} from '@/lib/trip-features/model.mjs';
import styles from './TripFeaturesEditor.module.css';

type EquipmentKind='boat'|'rod'|'reel';
const equipmentLabels={boat:'Boat',rod:'Rod',reel:'Reel'} as const;
// Port states by USPS code. Only Oregon and Washington have a sourced port list to suggest from (tripDeparturePorts);
// a national trip's port elsewhere is typed in full (patch 25c).
const states:Readonly<Record<PortState,string>>={AL:'Alabama',AK:'Alaska',AZ:'Arizona',AR:'Arkansas',CA:'California',CO:'Colorado',
  CT:'Connecticut',DE:'Delaware',DC:'District of Columbia',FL:'Florida',GA:'Georgia',HI:'Hawaii',ID:'Idaho',IL:'Illinois',IN:'Indiana',
  IA:'Iowa',KS:'Kansas',KY:'Kentucky',LA:'Louisiana',ME:'Maine',MD:'Maryland',MA:'Massachusetts',MI:'Michigan',MN:'Minnesota',
  MS:'Mississippi',MO:'Missouri',MT:'Montana',NE:'Nebraska',NV:'Nevada',NH:'New Hampshire',NJ:'New Jersey',NM:'New Mexico',
  NY:'New York',NC:'North Carolina',ND:'North Dakota',OH:'Ohio',OK:'Oklahoma',OR:'Oregon',PA:'Pennsylvania',RI:'Rhode Island',
  SC:'South Carolina',SD:'South Dakota',TN:'Tennessee',TX:'Texas',UT:'Utah',VT:'Vermont',VA:'Virginia',WA:'Washington',
  WV:'West Virginia',WI:'Wisconsin',WY:'Wyoming'};
const priceBases=['per_person','per_boat'] as const;
const feeBases=[...priceBases,'per_fish','per_pound'] as const;
const basisLabels={per_person:'Per person',per_boat:'Whole boat',per_fish:'Per fish',per_pound:'Per pound'};
const serviceLabels={included:'Included',extra:'Extra charge',unavailable:'Unavailable',unsure:'Unsure'};
const limitLabels={yes:'Yes',no:'No',unsure:'Unsure',not_applicable:'Not applicable'};
const fishingMethodOptions=selectableFishingOptions('method');
const electronicOptions=fishingGearGroups.find(group=>group.id==='electronics')?.options??[];
const fishingGearOptions=fishingGearGroups.find(group=>group.id==='fishing-gear')?.options??[];
const electronicsLabel=(option:FishingOption)=>option.id==='thermal-camera'?`${option.label} (e.g., FLIR)`:option.label;
const months=[
  'January','February','March','April','May','June',
  'July','August','September','October','November','December',
] as const;
const electronicsBrands=Array.from(new Set(marineElectronicsCatalog.map(product=>product.brand))).sort((a,b)=>a.localeCompare(b));
const invalidName='Use names up to 80 characters. Leave out contact details, links and markup.';

const searchKey=(value:string)=>value.trim().normalize('NFC').toLowerCase();
const equipmentText=({brand,model}:Equipment)=>[brand,model].filter(Boolean).join(' ');
const portText=({state,name}:DeparturePort)=>`${canonicalDepartureName(name,state)}, ${state}`;
const dollars=(cents:number)=>`${Math.floor(cents/100)}.${String(cents%100).padStart(2,'0')}`;
const integerFormat=new Intl.NumberFormat('en-US');

function moneyText({cents,basis}:Money) {
  const amount=`$${integerFormat.format(Math.floor(cents/100))}.${String(cents%100).padStart(2,'0')}`;
  return `${amount} · ${basisLabels[basis]}`;
}

type NameOption={name:string;aliases?:readonly string[]};

function NameInput({label,browseLabel,value,onChange,onCommit,options}:{
  label:string;browseLabel:string;value:string;onChange:(value:string)=>void;onCommit:()=>void;
  options:readonly NameOption[];
}) {
  const id=useId();
  const input=useRef<HTMLInputElement>(null);
  const toggle=useRef<HTMLButtonElement>(null);
  const choices=useRef<HTMLUListElement>(null);
  const [mode,setMode]=useState<'closed'|'matches'|'all'>('closed');
  const query=mode==='matches'?searchKey(value):'';
  const expanded=(mode==='all'||!!query)&&options.length>0;
  const visible=expanded?options.filter(({name,aliases})=>
    !query||[name,...(aliases??[])].some(candidate=>searchKey(candidate).includes(query))):[];

  function close(event:KeyboardEvent) {
    event.preventDefault();
    setMode('closed');
    if(event.target!==input.current)toggle.current?.focus();
  }

  function navigate(event:KeyboardEvent<HTMLUListElement>) {
    if(!['Home','End','ArrowDown','ArrowUp'].includes(event.key))return;
    const buttons=Array.from(event.currentTarget.querySelectorAll('button'));
    const index=buttons.findIndex(button=>button===event.target);
    if(index<0)return;
    const target=event.key==='Home'?buttons[0]:event.key==='End'?buttons.at(-1):
      event.key==='ArrowDown'?buttons[index+1]:event.key==='ArrowUp'?buttons[index-1]:undefined;
    if(target){event.preventDefault();target.focus();}
  }

  return <div className={styles.control}>
    <label htmlFor={id}>{label}</label>
    <input ref={input} id={id} type="text" value={value} autoComplete="off"
      onChange={event=>{
        const text=event.target.value;
        onChange(text);
        setMode(searchKey(text)?'matches':'closed');
      }} onKeyDown={event=>{
        if(event.nativeEvent.isComposing)return;
        if(event.key==='Enter'){event.preventDefault();onCommit();}
        if(event.key==='Escape'&&expanded)close(event);
        if(event.key==='ArrowDown'&&expanded){
          const first=choices.current?.querySelector('button');
          if(first){event.preventDefault();first.focus();}
        }
      }}/>
    {options.length>0&&<button ref={toggle} type="button" aria-expanded={expanded}
      aria-controls={`${id}-options`} onClick={()=>setMode(expanded?'closed':'all')}
      onKeyDown={event=>{if(event.key==='Escape'&&expanded)close(event);}}>
      {expanded?'Hide':'Browse'} {browseLabel}
    </button>}
    <div id={`${id}-options`} hidden={!expanded} className={styles.catalog}
      onKeyDown={event=>{if(event.key==='Escape')close(event);}}>
      {expanded&&mode==='matches'&&visible.length<options.length&&
        <button type="button" onClick={()=>{setMode('all');toggle.current?.focus();}}>
          Show all {browseLabel}
        </button>}
      {expanded&&(visible.length>0
        ? <ul ref={choices} className={styles.suggestions} aria-label={`${label} suggestions`} onKeyDown={navigate}>
          {visible.map(({name})=><li key={name}><button type="button" onClick={()=>{
            onChange(name);
            setMode('closed');
            input.current?.focus();
          }}>{name}</button></li>)}
        </ul>
        : <p role="status">No catalog matches. You can enter your own name.</p>)}
    </div>
  </div>;
}

function SelectionList({labels,onRemove}:{labels:readonly string[];onRemove:(index:number)=>void}) {
  if(!labels.length)return null;
  return <ul className={styles.selection}>
    {labels.map((label,index)=><li key={`${label}-${index}`}>
      <span>{label}</span><button type="button" aria-label={`Remove ${label}`} onClick={()=>onRemove(index)}>Remove</button>
    </li>)}
  </ul>;
}

function EquipmentEditor({kind,items,onChange}:{
  kind:EquipmentKind;items:readonly Equipment[];onChange:(items:Equipment[])=>void;
}) {
  const [brand,setBrand]=useState('');
  const [model,setModel]=useState('');
  const [error,setError]=useState('');
  const catalog=equipmentCatalog[kind];
  const label=equipmentLabels[kind];
  const knownBrand=matchEquipmentBrand(kind,brand);
  const brandKey=searchKey(knownBrand?.brand??brand);
  const brandOptions=catalog.map(entry=>({
    name:entry.brand,aliases:[...entry.aliases,...Object.values(entry.modelAliases??{}).flat()],
  }));
  const modelOptions=(knownBrand?.models??[]).map(name=>({name,aliases:knownBrand?.modelAliases?.[name]}));
  const canAdd=kind==='boat'||items.length<8;
  function changeMake(value:string) {
    const next=matchEquipmentBrand(kind,value);
    if(searchKey(next?.brand??value)!==brandKey)setModel('');
    setBrand(value);
    setError('');
  }
  function add() {
    const enteredBrand=brand.trim();
    const enteredModel=model.trim();
    if(!validTripFeatureName(enteredBrand)||(enteredModel&&!validTripFeatureName(enteredModel))){
      setError(invalidName);
      return;
    }
    const chosenBrand=knownBrand?.brand??enteredBrand;
    const chosenModel=(kind==='rod'?matchEquipmentModel(knownBrand,enteredModel):
      knownBrand?.models.find(name=>searchKey(name)===searchKey(enteredModel)))??enteredModel;
    if(kind!=='boat'&&items.some(item=>searchKey(item.brand)===searchKey(chosenBrand)&&searchKey(item.model??'')===searchKey(chosenModel))){
      setError('This make and model is already listed.');
      return;
    }
    const entry={brand:chosenBrand,...(chosenModel?{model:chosenModel}:{})};
    onChange(kind==='boat'?[entry]:[...items,entry]);
    setBrand('');
    setModel('');
    setError('');
  }
  return <fieldset className={styles.group}>
    <legend>{kind==='boat'?'Boat':kind==='rod'?'Rods':'Reels'}</legend>
    <SelectionList labels={items.map(equipmentText)} onRemove={index=>onChange(items.filter((_,i)=>i!==index))}/>
    {canAdd&&<>
      <div className={styles.grid}>
        <NameInput label={`${label} make`} browseLabel={`${kind} makes`} value={brand} options={brandOptions}
          onCommit={add} onChange={changeMake}/>
        <NameInput key={brandKey} label={`${label} model (optional)`} browseLabel={`${kind} models`}
          value={model} options={modelOptions} onCommit={add} onChange={value=>{setModel(value);setError('');}}/>
      </div>
      <button type="button" disabled={!brand.trim()} onClick={add}>
        {kind==='boat'?(items.length?'Replace boat':'Add boat'):`Add ${kind}`}
      </button>
    </>}
    {error&&<p role="alert">{error}</p>}
  </fieldset>;
}

function PortsEditor({items,tripJurisdiction,onChange}:{items:readonly DeparturePort[];tripJurisdiction?:TripJurisdiction;onChange:(items:DeparturePort[])=>void}) {
  const id=useId();
  const [state,setState]=useState<DeparturePort['state']|''>('');
  const portStates=tripPortStates(tripJurisdiction);
  const [name,setName]=useState('');
  const [error,setError]=useState('');
  const available=tripDeparturePorts.filter(port=>port.state===state);
  function add() {
    if(!state)return;
    const entered=name.trim();
    if(!validTripFeatureName(entered)){setError(invalidName);return;}
    const canonical=available.find(port=>[port.name,...port.aliases].some(alias=>searchKey(alias)===searchKey(entered)));
    const chosen=canonical?.name??entered;
    if(items.some(port=>port.state===state&&searchKey(canonicalDepartureName(port.name,state))===searchKey(chosen))){
      setError('This port is already listed.');
      return;
    }
    onChange([...items,{state,name:chosen}]);
    setName('');
    setError('');
  }
  return <fieldset className={styles.group}>
    <legend>Departure ports</legend>
    <SelectionList labels={items.map(portText)} onRemove={index=>onChange(items.filter((_,i)=>i!==index))}/>
    {items.length<16&&<>
      <div className={styles.grid}>
        <div className={styles.control}><label htmlFor={id}>Port state</label>
          <select id={id} value={state} onChange={event=>{setState(event.target.value as DeparturePort['state']|'');setError('');}}>
            <option value="">Choose state</option>
            {portStates.map(code=><option key={code} value={code}>{states[code]}</option>)}
          </select>
        </div>
        <NameInput key={state} label="Port name" browseLabel="ports" value={name} options={available}
          onCommit={add} onChange={value=>{setName(value);setError('');}}/>
      </div>
      {state&&!available.length&&<p>Type the marina, ramp or town you leave from.</p>}
      <button type="button" disabled={!state||!name.trim()} onClick={add}>Add port</button>
    </>}
    {error&&<p role="alert">{error}</p>}
  </fieldset>;
}

function MoneyEditor<Basis extends FeeBasis>({label,bases,value,onChange}:{
  label:string;bases:readonly Basis[];value:Money<Basis>|undefined;onChange:(amount:Money<Basis>|undefined)=>void;
}) {
  const id=useId();
  const [localBasis,setLocalBasis]=useState<Basis|''>('');
  const [input,setInput]=useState<{text:string; cents:number|undefined}>();
  const [error,setError]=useState(false);
  const basis=value?.basis??localBasis;
  const amount=input&&input.cents===value?.cents?input.text:value?dollars(value.cents):'';
  function changeBasis(next:Basis|'') {
    setLocalBasis(next);
    setError(false);
    if(!next){setInput(undefined);onChange(undefined);}
    else if(value)onChange({...value,basis:next});
  }
  function changeAmount(text:string) {
    if(!basis)return;
    if(!text||text==='.'){
      setError(false);
      setInput(text?{text,cents:undefined}:undefined);
      onChange(undefined);
      return;
    }
    const match=/^(\d{0,14})(?:\.(\d{0,2}))?$/.exec(text);
    const cents=match?Number((match[1]||'0')+(match[2]??'').padEnd(2,'0')):NaN;
    if(!Number.isSafeInteger(cents)){setError(true);return;}
    setError(false);
    setInput({text,cents});
    onChange({cents,basis});
  }
  return <div className={styles.grid}>
    <div className={styles.control}>
      <label htmlFor={`${id}-basis`}>{label} basis</label>
      <select id={`${id}-basis`} value={basis} onChange={event=>changeBasis(event.target.value as Basis|'')}>
        <option value="">Choose basis</option>
        {bases.map(key=><option key={key} value={key}>{basisLabels[key]}</option>)}
      </select>
    </div>
    <div className={styles.control}>
      <label htmlFor={`${id}-amount`}>{label} amount (USD)</label>
      <input id={`${id}-amount`} inputMode="decimal" type="text" disabled={!basis}
        value={amount} aria-invalid={error} aria-describedby={error?`${id}-error`:undefined}
        onChange={event=>changeAmount(event.target.value)} onKeyDown={event=>{
          if(event.key==='Enter'&&!event.nativeEvent.isComposing)event.preventDefault();
        }}/>
      {error&&<p id={`${id}-error`} role="alert">Enter dollars with up to two decimal places.</p>}
    </div>
  </div>;
}

function ServiceEditor({label,value,onChange}:{label:string;value:FishService|undefined;onChange:(service:FishService|undefined)=>void}) {
  const id=useId();
  return <fieldset className={styles.group}>
    <legend>{label}</legend>
    <div className={styles.control}>
      <label htmlFor={id}>{label} availability</label>
      <select id={id} value={value?.status??''} onChange={event=>{
        const status=event.target.value as ServiceStatus|'';
        onChange(status?{status}:undefined);
      }}>
        <option value="">Skip</option>
        {Object.entries(serviceLabels).map(([key,text])=><option key={key} value={key}>{text}</option>)}
      </select>
    </div>
    {value?.status==='extra'&&<MoneyEditor label={`${label} fee`} bases={feeBases} value={value.fee}
      onChange={fee=>onChange(fee?{status:'extra',fee}:{status:'extra'})}/>}
  </fieldset>;
}

function ObservationOptions({kind,label,options,value,onChange}:{
  kind:FishingOptionKind;label:string;options:readonly FishingOption[];value:readonly string[];
  onChange:(ids:readonly string[]|undefined)=>void;
}) {
  const displayed=projectFishingOptionIds(value,kind);
  const selected=options.filter(option=>displayed.includes(option.id)).map(option=>option.id);
  return <details>
    <summary>{label}{selected.length>0&&` (${selected.length})`}</summary>
    <ul className={styles.observationOptions}>
      {options.map(option=><li key={option.id}><label>
        <input type="checkbox" checked={selected.includes(option.id)} onChange={event=>{
          const next=event.target.checked
            ? [...value,option.id]
            : value.filter(choice=>!projectFishingOptionIds([choice],kind).includes(option.id));
          onChange(next.length?next:undefined);
        }}/>
        {electronicsLabel(option)}
      </label></li>)}
    </ul>
  </details>;
}

function ElectronicsProducts({value,onChange}:{value:readonly string[];onChange:(value:readonly string[])=>void}) {
  const id=useId();
  const [expanded,setExpanded]=useState(false);
  const [brand,setBrand]=useState('');
  const [productId,setProductId]=useState('');
  const products=expanded&&brand?marineElectronicsCatalog.filter(product=>product.brand===brand&&!value.includes(product.id)):[];
  return <details onToggle={event=>setExpanded(event.currentTarget.open)}>
    <summary>Electronics brands and products (optional)</summary>
    <SelectionList labels={value.map(electronicsProductLabel)} onRemove={index=>onChange(value.filter((_,i)=>i!==index))}/>
    {expanded&&value.length<maxTripElectronics&&<div className={styles.grid}>
      <div className={styles.control}>
        <label htmlFor={`${id}-brand`}>Electronics brand</label>
        <select id={`${id}-brand`} value={brand} onChange={event=>{setBrand(event.target.value);setProductId('');}}>
          <option value="">Choose a brand</option>
          {electronicsBrands.map(brand=><option key={brand}>{brand}</option>)}
        </select>
      </div>
      <div className={styles.control}>
        <label htmlFor={`${id}-product`}>Electronics product</label>
        <select id={`${id}-product`} value={productId} disabled={!products.length}
          onChange={event=>setProductId(event.target.value)}>
          <option value="">Choose a product</option>
          {products.map(product=><option key={product.id} value={product.id}>{product.model}</option>)}
        </select>
      </div>
      <button type="button" disabled={!products.some(product=>product.id===productId)} onClick={()=>{
        onChange([...value,productId]);
        setProductId('');
      }}>Add electronics product</button>
    </div>}
  </details>;
}

function electronicsProductLabel(id:string) {
  const product=getMarineElectronicsProduct(id);
  return product?`${product.brand} ${product.model}`:'';
}

function electronicsSummaryLabel(id:string) {
  const product=getMarineElectronicsProduct(id);
  if(!product)return '';
  const category=electronicOptions.find(option=>option.id===product.categoryId);
  const label=electronicsProductLabel(id);
  return category?`${label} · ${category.label}`:label;
}

function BoatLengthField({value,onChange}:{value:number|undefined;onChange:(value:number|undefined)=>void}) {
  const id=useId();
  const [invalidText,setInvalidText]=useState<string|null>(null);
  return <div className={styles.control}>
    <label htmlFor={id}>Boat length in feet (optional)</label>
    <input id={id} type="number" inputMode="decimal" min={4} max={200} step={0.1}
      aria-describedby={invalidText!==null?`${id}-hint`:undefined} aria-invalid={invalidText!==null}
      value={invalidText??value??''} onInvalid={event=>{
        for(let parent=event.currentTarget.parentElement;parent;parent=parent.parentElement){
          if(parent instanceof HTMLDetailsElement)parent.open=true;
        }
      }} onChange={event=>{
        const input=event.currentTarget;
        if(input.validity.badInput||input.validity.rangeOverflow||input.validity.rangeUnderflow||input.validity.stepMismatch){
          setInvalidText(input.value);
          return;
        }
        setInvalidText(null);
        if(input.value==='')onChange(undefined);
        else if(validBoatLengthFt(input.valueAsNumber))onChange(input.valueAsNumber);
      }}/>
    {invalidText!==null&&<p id={`${id}-hint`}>Enter 4 to 200 feet, to the nearest tenth.</p>}
  </div>;
}

export function RestroomQuestion({role,value,onChange}:{
  role:TripFeatureRole;value?:boolean|null;onChange:(answer:boolean|undefined)=>void;
}){
  const id=useId();
  return <div className={styles.control}>
    <label htmlFor={id}>{role==='guide'?'Is there an onboard restroom on this trip?':'Was there an onboard restroom on this trip?'}</label>
    <select id={id} value={typeof value==='boolean'?String(value):''}
      onChange={event=>onChange(event.target.value===''?undefined:event.target.value==='true')}>
      <option value="">Skip</option><option value="true">Yes</option><option value="false">No</option>
    </select>
  </div>;
}

export function TripFeaturesEditor({
  role,value,onChange,allowObservedFishing=false,allowObservedMonth=true,fallbackFishedMonth,boatAmenities,inlineRestroom=false,inlineSonar=false,tripJurisdiction,
}:(
  {role:'guide';value:GuideTripFeaturesDraft;onChange:(value:GuideTripFeaturesDraft)=>void} |
  {role:'angler';value:TripFeatures;onChange:(value:TripFeatures)=>void}
)&{
  allowObservedFishing?:boolean;allowObservedMonth?:boolean;fallbackFishedMonth?:number;boatAmenities?:ReactNode;inlineRestroom?:boolean;inlineSonar?:boolean;
  /** A captain trip's jurisdiction: a national ('US') trip may name departure ports in any state. */
  tripJurisdiction?:TripJurisdiction;
}) {
  const id=useId();
  const [error,setError]=useState('');
  function update<Key extends keyof GuideTripFeaturesDraft>(key:Key,entry:GuideTripFeaturesDraft[Key]) {
    const next={...value};
    if(entry===undefined)delete next[key];
    else next[key]=entry;
    if(role==='guide'&&validGuideTripFeaturesDraft(next,[],tripJurisdiction))onChange(next);
    else if(role==='angler'&&validTripFeatures(next,role))onChange(next);
    else {setError('These details are too long or contain duplicate entries.');return;}
    setError('');
  }
  const priceLabel=role==='guide'?'Advertised trip rate':'Price paid';
  const fallbackMonth=fallbackFishedMonth&&Number.isInteger(fallbackFishedMonth)
    ? months[fallbackFishedMonth-1]
    : undefined;
  const showObservations=role==='angler'&&allowObservedFishing;
  const boat=<>
    <EquipmentEditor kind="boat" items={value.boat?[value.boat]:[]} onChange={items=>update('boat',items[0])}/>
    {showObservations&&<BoatLengthField value={value.boatLengthFt} onChange={entry=>update('boatLengthFt',entry)}/>}
  </>;
  // A captain's explicit last-model removal must survive the owner_save patch.
  const electronics=<ElectronicsProducts value={value.electronicsIds??[]}
    onChange={ids=>update('electronicsIds',ids.length||role==='guide'?ids:undefined)}/>;
  return <div className={styles.editor}>
    <p>Search by name or type a custom make, model or port.</p>
    {showObservations?<fieldset className={styles.group}>
      <legend>Boat and electronics</legend>
      {boat}
      {boatAmenities}
      <ObservationOptions kind="gear" label="Electronics used" options={inlineSonar?electronicOptions.filter(option=>option.id!=='forward-facing-sonar'):electronicOptions} value={value.gearIds??[]}
        onChange={entry=>update('gearIds',entry)}/>
      {electronics}
    </fieldset>:<>{boat}{role==='guide'&&electronics}</>}
    {showObservations&&<fieldset className={styles.group}>
      <legend>Fishing on this trip</legend>
      <ObservationOptions kind="method" label="Fishing methods used" options={fishingMethodOptions} value={value.methodIds??[]}
        onChange={entry=>update('methodIds',entry)}/>
      <ObservationOptions kind="gear" label="Fishing gear used" options={fishingGearOptions} value={value.gearIds??[]}
        onChange={entry=>update('gearIds',entry)}/>
      <ObservationOptions kind="gear" label="Trolling rod holder models (optional)" options={trollingRodHolderModels} value={value.gearIds??[]}
        onChange={entry=>update('gearIds',entry)}/>
      {allowObservedMonth&&<div className={styles.control}>
        <label htmlFor={`${id}-fished-month`}>Month fished (optional)</label>
        <select id={`${id}-fished-month`} value={value.fishedMonth??''} onChange={event=>{
          update('fishedMonth',event.target.value?Number(event.target.value):undefined);
        }}>
          <option value="">{fallbackMonth?`${fallbackMonth} (from saved trip date)`:'Skip'}</option>
          {months.map((month,index)=><option key={month} value={index+1}>{month}</option>)}
        </select>
      </div>}
    </fieldset>}
    {(role==='guide'||showObservations)&&!inlineRestroom&&<RestroomQuestion role={role} value={value.onboardRestroom}
      onChange={answer=>update('onboardRestroom',answer===undefined&&role==='guide'?null:answer)}/>}
    {(role==='guide'||showObservations)&&<div className={styles.control}>
      <label htmlFor={`${id}-first-timers`}>{role==='angler'
        ?'Was this trip good for a first-time angler?':'Do you welcome first-time anglers on this trip?'}</label>
      <select id={`${id}-first-timers`} value={value.beginnerFriendly==null?'':String(value.beginnerFriendly)}
        onChange={event=>{
          const answer=event.target.value;
          if(answer)update('beginnerFriendly',answer==='true');
          else if(value.beginnerFriendly!=null)update('beginnerFriendly',role==='guide'?null:undefined);
        }}>
        <option value="">Skip</option>
        <option value="true">Yes</option>
        <option value="false">No</option>
      </select>
    </div>}
    <EquipmentEditor kind="rod" items={value.rods??[]} onChange={items=>update('rods',items.length?items:undefined)}/>
    <EquipmentEditor kind="reel" items={value.reels??[]} onChange={items=>update('reels',items.length?items:undefined)}/>
    <PortsEditor items={value.ports??[]} tripJurisdiction={role==='guide'?tripJurisdiction:undefined} onChange={items=>update('ports',items.length?items:undefined)}/>
    <ServiceEditor label="Filleting" value={value.filleting} onChange={entry=>update('filleting',entry)}/>
    <ServiceEditor label="Bagging" value={value.bagging} onChange={entry=>update('bagging',entry)}/>
    <fieldset className={styles.group}>
      <legend>{priceLabel}</legend>
      <MoneyEditor<PriceBasis> label={priceLabel} bases={priceBases} value={value.price} onChange={entry=>update('price',entry)}/>
    </fieldset>
    {role==='angler'&&<div className={styles.control}>
      <label htmlFor={id}>Did your group catch its limit?</label>
      <select id={id} value={value.limitReached??''}
        onChange={event=>update('limitReached',(event.target.value||undefined) as LimitAnswer|undefined)}>
        <option value="">Skip</option>
        {Object.entries(limitLabels).map(([key,label])=><option key={key} value={key}>{label}</option>)}
      </select>
    </div>}
    {error&&<p role="alert">{error}</p>}
  </div>;
}

function observedLabels(kind:FishingOptionKind,options:readonly FishingOption[],ids:readonly string[]|undefined) {
  if(!ids?.length)return undefined;
  const displayed=projectFishingOptionIds(ids,kind);
  return options.filter(option=>displayed.includes(option.id)).map(electronicsLabel).join(', ');
}

function serviceText(service:FishService) {
  return service.fee?`${serviceLabels[service.status]} · ${moneyText(service.fee)}`:serviceLabels[service.status];
}

export function TripFeaturesSummary({role,value,tripJurisdiction}:{role:TripFeatureRole;value:TripFeatures;tripJurisdiction?:TripJurisdiction}) {
  if(!validTripFeatures(value,role,[],tripJurisdiction)||!Object.keys(value).length)return null;
  const rows=[
    ['Fishing methods used',observedLabels('method',fishingMethodOptions,value.methodIds)],
    ['Electronics used',observedLabels('gear',electronicOptions,value.gearIds)],
    ['Electronics products',value.electronicsIds?.map(electronicsSummaryLabel).join(', ')],
    ['Fishing gear used',observedLabels('gear',fishingGearOptions,value.gearIds)],
    ['Trolling rod holders',observedLabels('gear',trollingRodHolderModels,value.gearIds)],
    ['Month fished',value.fishedMonth&&months[value.fishedMonth-1]],
    ['Boat',value.boat&&equipmentText(value.boat)],
    ['Onboard restroom',value.onboardRestroom===undefined?undefined:value.onboardRestroom?'Yes':'No'],
    ['Boat length',value.boatLengthFt===undefined?undefined:`${value.boatLengthFt} ft`],
    [role==='angler'?'Good for a first-time angler':'Welcomes first-time anglers',
      value.beginnerFriendly===undefined?undefined:value.beginnerFriendly?'Yes':'No'],
    ['Rods',value.rods?.map(equipmentText).join(', ')],
    ['Reels',value.reels?.map(equipmentText).join(', ')],
    ['Departure ports',value.ports?.map(portText).join(' · ')],
    ['Filleting',value.filleting&&serviceText(value.filleting)],
    ['Bagging',value.bagging&&serviceText(value.bagging)],
    [role==='guide'?'Advertised trip rate':'Price paid',value.price&&moneyText(value.price)],
    ['Group caught its limit',value.limitReached&&limitLabels[value.limitReached]],
  ];
  return <dl className={styles.summary}>
    {rows.map(([label,description])=>description&&<div key={label}><dt>{label}</dt><dd>{description}</dd></div>)}
  </dl>;
}
