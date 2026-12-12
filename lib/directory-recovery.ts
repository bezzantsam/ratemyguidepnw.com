import type {DirectoryEntry} from './directory';
import {directoryGearOption,filterDirectoryEntries} from './directory-query';
import {DEFAULT_DIRECTORY_STATE, directoryUrl, type DirectoryState} from './directory-url';

type RecoveryKey = 'state' | 'area' | 'waterway' | 'departurePort' | 'species' | 'method' | 'gear' | 'features' | 'boat' | 'firstTimers' | 'minBoatLengthFt' | 'electronics' | 'rod' | 'reel' | 'month' | 'unavailable' | 'query' | 'filters';
export type DirectoryRecovery = {
  key: RecoveryKey;
  label: string;
  count: number;
  selection: DirectoryState;
};

function countMatches(entries: DirectoryEntry[], value: DirectoryState, tackleDiscovery: boolean, strictWater: boolean): number {
  return filterDirectoryEntries(entries, {
    query: value.query, state: value.state, sourceZone: value.area,
    advertisedWater: value.waterway, departurePort: value.departurePort, strictWater, species: value.species, method: value.method, gear: value.gear, features: value.features, boat: value.boat, firstTimers:value.firstTimers, minBoatLengthFt:value.minBoatLengthFt, electronics:value.electronics, rod:value.rod, reel:value.reel, tackleDiscovery, month: value.month, unavailableFilter:value.unavailableFilter,
  }).length;
}

/** Offer explicit alternatives; never broaden the active search automatically. */
export function directoryRecoveryOptions(entries: DirectoryEntry[], selection: DirectoryState, tackleDiscovery=false, strictWater=false): DirectoryRecovery[] {
  if (countMatches(entries, selection, tackleDiscovery, strictWater) > 0) return [];

  const candidates: {key: RecoveryKey; label: string; patch: Partial<DirectoryState>}[] = [];
  if (selection.state !== 'All') candidates.push({key: 'state', label: 'Search both states', patch: {state: 'All'}});
  if (selection.area !== 'All areas') candidates.push({key: 'area', label: 'Remove imported area filter', patch: {area: 'All areas'}});
  if (selection.waterway !== 'All advertised waters') candidates.push({key: 'waterway', label: 'Remove water filter', patch: {waterway: 'All advertised waters'}});
  if (selection.departurePort) candidates.push({key: 'departurePort', label: 'Remove departure port filter', patch: {departurePort: undefined}});
  if (selection.species !== 'All species') candidates.push({key: 'species', label: 'Remove species filter', patch: {species: 'All species'}});
  if (selection.method !== 'All methods') candidates.push({key: 'method', label: directoryGearOption(selection.method)?'Remove linked gear filter':'Remove fishing method filter', patch: {method: 'All methods'}});
  if (selection.unavailableFilter) candidates.push({key: 'unavailable',label:'Remove unavailable search filter',patch:{unavailableFilter:undefined}});

  if (selection.gear) candidates.push({key: 'gear', label: 'Remove gear filter', patch: {gear: undefined}});
  if (selection.features?.length) candidates.push({key: 'features', label: 'Remove additional feature filters', patch: {features: undefined}});
  if (selection.boat) candidates.push({key: 'boat', label: 'Remove boat filter', patch: {boat: undefined}});
  if (selection.firstTimers) candidates.push({key:'firstTimers',label:'Remove first-timer filter',patch:{firstTimers:undefined}});
  if (selection.minBoatLengthFt) candidates.push({key:'minBoatLengthFt',label:'Remove minimum boat length',patch:{minBoatLengthFt:undefined}});
  if (selection.electronics) candidates.push({key:'electronics',label:'Remove electronics filter',patch:{electronics:undefined}});
  if (selection.rod) candidates.push({key:'rod',label:'Remove rod filter',patch:{rod:undefined}});
  if (selection.reel) candidates.push({key:'reel',label:'Remove reel filter',patch:{reel:undefined}});
  if (selection.month) candidates.push({key: 'month', label: 'Remove month filter', patch: {month: undefined}});

  // If multiple filters conflict, preserve the person's search text as a fallback.
  if (candidates.length > 1) candidates.push({
    key: 'filters', label: selection.query.trim() ? 'Keep search text, remove all filters' : 'Remove all filters',
    patch: {...DEFAULT_DIRECTORY_STATE, query: selection.query, departurePort: undefined, gear: undefined, features: undefined, boat: undefined, firstTimers: undefined, minBoatLengthFt: undefined, electronics: undefined, rod: undefined, reel: undefined, month: undefined, unavailableFilter:undefined},
  });
  if (selection.query.trim()) candidates.push({key: 'query', label: 'Clear search text', patch: {query: ''}});

  const seen = new Set<string>();
  const options: DirectoryRecovery[] = [];
  for (const candidate of candidates) {
    const next = {...selection, ...candidate.patch, page: 1};
    const url = directoryUrl(next);
    if (seen.has(url)) continue;
    seen.add(url);
    const count = countMatches(entries, next, tackleDiscovery, strictWater);
    if (count > 0) options.push({key: candidate.key, label: candidate.label, count, selection: next});
  }
  return options;
}
