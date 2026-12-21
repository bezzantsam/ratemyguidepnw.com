'use client';

import {useState} from 'react';
import {fishingGearGroups,matchingFishingGearIds,projectFishingOptionIds,selectableFishingOptions,type FishingOption} from '@/lib/captain-fishing/catalog.mjs';

const commonMethods = new Set(['trolling','jigging','fly-fishing','mooching','bottom-fishing','drift-fishing']);
const gearGroups = fishingGearGroups.filter(group=>group.id!=='boat-comfort');
const gearOptions = gearGroups.filter(group=>group.id!=='rod-holder-models').flatMap(group=>group.options);
const holderOptions = gearGroups.find(group=>group.id==='rod-holder-models')?.options??[];
const methodOptions = selectableFishingOptions('method');

function gearConflicts(present:string,unavailable:string){
  const capability=projectFishingOptionIds([unavailable],'gear')[0];
  return present===unavailable||(capability!==undefined&&matchingFishingGearIds([present]).includes(capability));
}

export function FishingChoices({kind, ids, disabled, onChange, availability,sonarPlacement}: {
  kind: 'method' | 'gear'; ids: readonly string[]; disabled: boolean;
  onChange: (ids: string[]) => void;
  sonarPlacement?:'only'|'omit';
  availability?: {unavailableIds: readonly string[]; onChange: (gearIds:string[],unavailableIds:string[])=>void};
}) {
  const [search, setSearch] = useState('');
  const [expanded, setExpanded] = useState(false);
  const selected = new Set(projectFishingOptionIds(ids,kind));

  const unavailable = new Set(projectFishingOptionIds(availability?.unavailableIds??[],'gear'));
  const withoutChoice = (values:readonly string[],id:string) =>
    values.filter(saved=>projectFishingOptionIds([saved],kind)[0]!==id);

  function toggle(id:string, checked:boolean) {
    if(checked) {
      if(selected.has(id))return;
      const negatives=kind==='gear'&&availability
        ?availability.unavailableIds.filter(saved=>!gearConflicts(id,saved)):undefined;
      if(availability&&negatives&&negatives.length!==availability.unavailableIds.length){
        availability.onChange([...ids,id],negatives);
      }else onChange([...ids,id]);
    } else {
      onChange(withoutChoice(ids,id));
    }
  }

  function unavailableChoice(option:FishingOption) {
    return <label key={option.id}>
      <input type="checkbox" checked={unavailable.has(option.id)}
        onChange={event=>{
          if(!availability)return;
          const checked=event.target.checked;
          availability.onChange(checked?ids.filter(saved=>!gearConflicts(saved,option.id)):[...ids],
            checked?[...availability.unavailableIds,option.id]:withoutChoice(availability.unavailableIds,option.id));
        }}/>{option.label}
    </label>;
  }

  function gearControl(option:FishingOption){
    return <label key={option.id}><input type="checkbox" checked={selected.has(option.id)}
      onChange={event=>toggle(option.id,event.target.checked)}/>{option.label}</label>;
  }
  if(kind==='gear'&&sonarPlacement==='only')return <>{gearOptions.filter(option=>option.id==='forward-facing-sonar').map(gearControl)}</>;
  if(kind==='gear')return <fieldset disabled={disabled}>
    <legend>Gear</legend>
    {gearGroups.map(group=>{
      const controls=group.options.filter(option=>sonarPlacement!=='omit'||option.id!=='forward-facing-sonar').map(gearControl);
      if(group.id==='rod-holder-models')return <details key={group.id}>
        <summary>{group.label} (optional)</summary>
        {controls}
      </details>;
      return <fieldset key={group.id}>
        <legend>{group.label}</legend>
        {group.id==='electronics'&&<p>Select the electronics onboard for this trip.</p>}
        {controls}
      </fieldset>;
    })}
    {availability&&<details>
      <summary>Mark gear no longer aboard</summary>
      <fieldset>
        <legend>No longer aboard</legend>
        <p>Mark equipment that is no longer on this trip, including gear an angler reported.</p>
        {gearOptions.map(unavailableChoice)}
        <details>
          <summary>Trolling rod holder models no longer aboard (optional)</summary>
          {holderOptions.map(unavailableChoice)}
        </details>
      </fieldset>
    </details>}
  </fieldset>;

  const query = search.trim().toLowerCase().replace(/^mixed\s+/, '');
  const visible = methodOptions.filter(option => query
    ? [option.label, ...option.aliases].some(text => text.toLowerCase().includes(query)) ||
      (option.id==='bottom-fishing'&&['bottom fish','groundfish','ground fish'].includes(query))
    : expanded || commonMethods.has(option.id) || selected.has(option.id));
  const selectedCount = methodOptions.filter(option=>selected.has(option.id)).length;

  return <fieldset disabled={disabled}>
    <legend>Fishing methods</legend>
    <details>
      <summary>{selectedCount ? `${selectedCount} selected` : 'Choose fishing methods'}</summary>
      <div>
        <label>Find fishing methods<input type="search" value={search}
          onChange={event => setSearch(event.target.value)}/></label>
        {visible.map(option =>
          <label key={option.id}><input type="checkbox" checked={selected.has(option.id)}
            onChange={event => toggle(option.id, event.target.checked)}/>{option.label}</label>
        )}
        {visible.length === 0 && <p>No matching options.</p>}
        {!query && <button type="button" onClick={() => setExpanded(value => !value)}>
          {expanded ? 'Show common options' : `Show all ${methodOptions.length} options`}
        </button>}
      </div>
    </details>
  </fieldset>;
}
