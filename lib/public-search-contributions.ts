import type {AnglerTrip,DirectoryTackle} from './directory';
import {validBoatLengthFt,maxTripElectronics} from './trip-features/model.mjs';
import {getMarineElectronicsProduct} from './trip-features/marine-electronics.mjs';
import {fishingOptions,selectableFishingOptions} from './captain-fishing/catalog.mjs';
import {equipmentCatalog,publicBoatEquipment,tripDeparturePorts} from './trip-features/catalog.mjs';
import {fishingPlaceById, namedWaterById} from './trip-features/waters.mjs';
import {reviewSpecies} from './guide-offerings/review-species.mjs';

type State = 'OR' | 'WA';
export type PublicContributionRole = 'angler' | 'captain';
export type PublicSearchContributions = {byGuide: Map<string, AnglerTrip[]>; unavailable: State[]};
const pageSize = 100;
const maxPagesPerState = 32;
const speciesNames = new Set(reviewSpecies.filter(name => name !== 'Other' && name !== 'Unknown'));
const methods = new Set(fishingOptions.filter(item => item.kind === 'method').map(item => item.id));
const gear = new Set([...fishingOptions.filter(item => item.kind === 'gear'),...selectableFishingOptions('gear')].map(item => item.id).filter(id=>id!=='onboard-restroom'));
const portNames = new Set(tripDeparturePorts.map(port => port.state + ':' + port.name));
const sources = {OR: /^OG\.\d{7}(?:\.[A-Z0-9&]+)?$/, WA: /^wa-\d{3,9}$/};
const isRecord = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const isState = (x: unknown): x is State => x === 'OR' || x === 'WA';
const stringList = (x: unknown, max: number): x is string[] =>
  Array.isArray(x) && x.length <= max && x.every(s => typeof s === 'string') && new Set(x).size === x.length;

function readTackle(value:unknown,kind:'rod'|'reel'):DirectoryTackle[] {
 if(!Array.isArray(value)||value.length>8)return [];
 const result:DirectoryTackle[]=[];
 for(const item of value){
  if(!isRecord(item))continue;
  const group=equipmentCatalog[kind].find(entry=>entry.brand===item.brand);
  if(!group)continue;
  const model=typeof item.model==='string'&&group.models.includes(item.model)?item.model:undefined;
  if(!result.some(entry=>entry.brand===group.brand&&entry.model===model)){
   result.push({brand:group.brand,...(model?{model}:{})});
  }
 }
 return result;
}

function readTrip(value: unknown, role: PublicContributionRole): AnglerTrip | undefined {
  if (!isRecord(value)) return;
  const {jurisdiction, waterwayId, species, waters, areas, methodIds, gearIds, months, ports} = value;
  if (!isState(jurisdiction) || !stringList(species, 128) || !species.every(name => speciesNames.has(name)) ||
    !stringList(waters, 1) || !stringList(areas, 1) || !stringList(methodIds, 64) || !stringList(gearIds, 64) ||
    !Array.isArray(months) || months.length > (role === 'captain' ? 12 : 1) || new Set(months).size !== months.length || !months.every(n => Number.isInteger(n) && n >= 1 && n <= 12) ||
    !Array.isArray(ports) || ports.length > 16) return;
  const place = fishingPlaceById(waterwayId);
  if (waterwayId !== null && (!place || place.state !== jurisdiction)) return;
  const water = namedWaterById(waterwayId);
  if (waters.length !== (water ? 1 : 0) || (water && waters[0] !== water.name) ||
    areas.length !== (place && !water ? 1 : 0) || (areas.length && areas[0] !== place?.name)) return;
  const publicPorts: NonNullable<AnglerTrip['ports']> = [];
  for (const port of ports) {
    if (!isRecord(port) || !isState(port.state) || typeof port.name !== 'string' || !portNames.has(port.state + ':' + port.name)) return;
    publicPorts.push({state: port.state, name: port.name});
  }
  const knownBoat = publicBoatEquipment(value.boat);
  const boat = knownBoat ? {make:knownBoat.brand,...(knownBoat.model ? {model:knownBoat.model} : {})} : undefined;
  const boatLengthFt=validBoatLengthFt(value.boatLengthFt)?value.boatLengthFt:undefined;
  const onboardRestroom=typeof value.onboardRestroom==='boolean'?value.onboardRestroom:undefined;
  const beginnerFriendly=typeof value.beginnerFriendly==='boolean'?value.beginnerFriendly:undefined;
  const rods=readTackle(value.rods,'rod'),reels=readTackle(value.reels,'reel');
  const electronicsIds=stringList(value.electronicsIds,maxTripElectronics)&&value.electronicsIds.every(id=>getMarineElectronicsProduct(id))
    ?value.electronicsIds:undefined;
  const trip = {jurisdiction, species, waters: place ? [place.id] : [], methodIds: methodIds.filter(id => methods.has(id)),
    gearIds: gearIds.filter(id => gear.has(id)), months, ports: publicPorts,...(boat ? {boat} : {}),...(boatLengthFt!==undefined?{boatLengthFt}:{}),
    ...(onboardRestroom!==undefined?{onboardRestroom}:{}),...(beginnerFriendly!==undefined?{beginnerFriendly}:{}),...(electronicsIds?.length?{electronicsIds}:{}),
    ...(rods.length?{rods}:{}),...(reels.length?{reels}:{})};
  return boat || boatLengthFt!==undefined || beginnerFriendly!==undefined || onboardRestroom!==undefined || electronicsIds?.length || rods.length || reels.length || trip.species.length || trip.waters.length || trip.methodIds.length || trip.gearIds.length || trip.months.length || publicPorts.length ? trip : undefined;
}

async function readState(state: State, role: PublicContributionRole, signal: AbortSignal, request: typeof fetch): Promise<Map<string, AnglerTrip[]>> {
  const bySource = new Map<string, AnglerTrip[]>();
  const captain = role === 'captain';
  const seenCaptainCursors = new Set<string>();
  const seenCaptainSources = new Set<string>();
  let afterCursor: string | null = null;
  for (let page = 0; page < maxPagesPerState; page++) {
    const response = await request('/api/launch', {
      method: 'POST', headers: {'Content-Type': 'application/json'}, credentials: 'same-origin', mode: 'same-origin',
      redirect: 'error', cache: 'no-store', signal,
      body: JSON.stringify(captain
        ? {operation: 'public_captain_trip_evidence', jurisdiction: state, afterSourceId: afterCursor, limit: pageSize}
        : {operation: 'public_trip_evidence', jurisdiction: state, afterCursor, limit: pageSize}),
    });
    if (!response.ok) throw new Error('Public search contributions unavailable');
    const data: unknown = await response.json();
    if (!isRecord(data) || !Array.isArray(data.items) || data.items.length > pageSize * (captain ? 8 : 1)) throw new Error('Invalid contribution page');
    const pageSources = new Map<string, number>();
    for (const item of data.items) {
      if (!isRecord(item) || item.sourceJurisdiction !== state || typeof item.sourceId !== 'string' ||
        item.sourceId.length > 100 || !sources[state].test(item.sourceId)) throw new Error('Invalid contribution source');
      if (captain) {
        const count = (pageSources.get(item.sourceId) ?? 0) + 1;
        pageSources.set(item.sourceId, count);
        if (seenCaptainSources.has(item.sourceId) || count > 8 || pageSources.size > pageSize) throw new Error('Invalid captain contribution page');
      }
      const trip = readTrip(item.trip, role);
      if (!trip) continue;
      const key = state + ':' + item.sourceId;
      const trips = bySource.get(key);
      if (trips) trips.push(trip);
      else bySource.set(key, [trip]);
    }
    if (data.nextCursor === null) return bySource;
    const cursor = data.nextCursor;
    if (typeof cursor !== 'string' || cursor.length > 165) throw new Error('Invalid contribution cursor');
    if (captain) {
      // The approved source index orders IDs with its database collation. Validate
      // progress without imposing a different client sort on Oregon suffixes.
      if (!sources[state].test(cursor) || seenCaptainCursors.has(cursor)) throw new Error('Invalid captain contribution cursor');
      seenCaptainCursors.add(cursor);
      for (const source of pageSources.keys()) seenCaptainSources.add(source);
    } else {
      const [source, digest, extra] = cursor.split('~');
      if (data.items.length !== pageSize || extra !== undefined || !sources[state].test(source) || !/^[0-9a-f]{64}$/.test(digest ?? ''))
        throw new Error('Invalid angler contribution cursor');
      if (afterCursor !== null) {
        const [priorSource, priorDigest] = afterCursor.split('~');
        if (source < priorSource || (source === priorSource && digest <= priorDigest)) throw new Error('Contribution cursor did not advance');
      }
    }
    afterCursor = cursor;
  }
  throw new Error('Contribution index exceeds its page limit');
}

/** `request` defaults to the browser's fetch. A server caller passes a function that hands the same request to the /api/launch handler in-process. */
export async function fetchPublicSearchContributions(signal: AbortSignal, role: PublicContributionRole = 'angler', request: typeof fetch = fetch): Promise<PublicSearchContributions> {
  const states = ['OR', 'WA'] as const;
  const pages = await Promise.allSettled(states.map(state => readState(state, role, signal, request)));
  const byGuide = new Map<string, AnglerTrip[]>();
  const unavailable: State[] = [];
  for (const [index, page] of pages.entries()) {
    if (page.status === 'rejected') unavailable.push(states[index]);
    else for (const [source, trips] of page.value) byGuide.set(source, trips);
  }
  return {byGuide, unavailable};
}
