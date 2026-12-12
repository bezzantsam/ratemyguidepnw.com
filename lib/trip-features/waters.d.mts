export type FishingState = 'OR' | 'WA';
export type WaterKind = 'river' | 'river-section' | 'creek' | 'lake' | 'reservoir' | 'channel' | 'estuary' | 'marine' | 'bay';
export type RegionKind = 'region' | 'reservation';

type Place<Kind> = {
  id: string;
  state: FishingState;
  kind: Kind;
  name: string;
  regionIds: string[];
  parentWaterId?: string;
  aliases: string[];
  source: string;
};

export type NamedWater = Place<WaterKind>;
export type FishingRegion = Place<RegionKind>;
export type FishingPlace = NamedWater | FishingRegion;
export const namedWaters: NamedWater[];
export const fishingRegions: FishingRegion[];
export function namedWaterById(id: unknown): NamedWater | undefined;
export function fishingPlaceById(id: unknown): FishingPlace | undefined;
export function resolveFishingPlace(value: unknown, state?: FishingState): FishingPlace | undefined;
export function searchNamedWaters(state: FishingState, query: string): NamedWater[];
export function searchFishingRegions(state: FishingState, query: string): FishingRegion[];
export const sharedWaterNames: readonly string[];
export function sharedWaterName(value: unknown): string | undefined;
export function sharedWaterPlace(name: string, state: FishingState): NamedWater | undefined;
export function sharedWaterAliases(name: string): string[];
export function selectableNamedWaters(state: FishingState, query: string): NamedWater[];
