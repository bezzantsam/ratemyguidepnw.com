'use client';

import {useId, useState} from 'react';
import {
  fishingPlaceById, namedWaterById, searchFishingRegions, selectableNamedWaters, sharedWaterName, sharedWaterPlace,
  type FishingPlace, type FishingState,
} from '@/lib/trip-features/waters.mjs';

const states = [{code:'OR', label:'Oregon'}, {code:'WA', label:'Washington'}] as const;

export function FishingPlacePicker({value, defaultState, onChange}: {
  value: string | null;
  defaultState?: FishingState;
  onChange: (id: string | null) => void;
}) {
  const id = useId();
  const [query, setQuery] = useState('');
  const [pendingShared, setPendingShared] = useState<string | null>(null);
  const chosen = fishingPlaceById(value);
  const visibleShared = pendingShared ?? sharedWaterName(value);
  const sharedChoices = new Set<string>();
  if (visibleShared) sharedChoices.add(visibleShared);
  const chosenIsWater = Boolean(namedWaterById(value));

  function group(state: FishingState, label: string, matches: FishingPlace[], isWater: boolean) {
    // Keep the current option visible even if the angler searches for a replacement.
    const choices = chosen && chosen.state === state && chosenIsWater === isWater &&
      !matches.some(place => place.id === chosen.id) ? [chosen, ...matches] : matches;
    const individual = choices.filter(place => {
      const shared = sharedWaterName(place.id);
      if (shared) sharedChoices.add(shared);
      return !shared;
    });
    return {label, choices:individual, matchCount:matches.length};
  }
  const groups = states.flatMap(({code, label}) => [
    group(code, label + ' · Rivers, lakes and other waters', selectableNamedWaters(code, query), true),
    group(code, label + ' · Fishing areas and reservations', searchFishingRegions(code, query), false),
  ]);

  return <fieldset>
    <legend>Where did you fish? (optional)</legend>
    <label htmlFor={id + '-filter'}>Find a water or fishing area</label>
    <input id={id + '-filter'} type="search" maxLength={100} value={query}
      onChange={event => setQuery(event.target.value)}
      onKeyDown={event => {if (event.key === 'Enter') event.preventDefault()}}/>
    <label htmlFor={id + '-place'}>Water or fishing area</label>
    <select id={id + '-place'} value={visibleShared ?? value ?? ''} onChange={event => {
      const next = event.target.value;
      if (sharedWaterName(next)) {
        const state = chosen?.state ?? defaultState;
        const place = state && sharedWaterPlace(next, state);
        if (place) {
          onChange(place.id);
          setPendingShared(null);
        } else setPendingShared(next);
      }
      else {
        setPendingShared(null);
        onChange(next || null);
      }
    }}>
      <option value="">Not answered</option>
      {value && !chosen && <option value={value} disabled>Previously selected place (unavailable)</option>}
      {[...sharedChoices].sort().map(name => <option key={name}>{name}</option>)}
      {groups.filter(group => group.choices.length).map(group => <optgroup key={group.label} label={group.label}>
        {group.choices.map(place => <option key={place.id} value={place.id}>{place.name}</option>)}
      </optgroup>)}
    </select>
    {visibleShared && <label>Trip state
      <select required value={pendingShared ? '' : chosen?.state ?? ''} onChange={event => {
        const state = states.find(item => item.code === event.target.value)?.code;
        const place = state && sharedWaterPlace(visibleShared, state);
        if (place) {
          onChange(place.id);
          setPendingShared(null);
        }
      }}>
        <option value="" disabled>Choose the state where you fished</option>
        {states.map(({code, label}) => <option key={code} value={code}>{label}</option>)}
      </select>
    </label>}
    {query && groups.every(group => !group.matchCount) && <p role="status">No matching water or fishing area.</p>}
  </fieldset>;
}
