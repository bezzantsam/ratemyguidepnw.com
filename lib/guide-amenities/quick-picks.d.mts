import type {AmenityChoice} from './schema.mjs';
export type QuickPickRegion = 'pnw' | 'general';
export const PNW_SPECIES: readonly string[];
export const GENERAL_SPECIES: readonly string[];
export const TOP_METHODS: readonly string[];
export const TOP_SPECIES_COUNT: number;
export function quickPickRegion(source?: {jurisdiction: string; sourceId?: string} | null): QuickPickRegion;
export function splitChoices(options: readonly AmenityChoice[], featured: readonly string[], selected?: readonly string[],
  listingFirst?: readonly string[], count?: number): {top: AmenityChoice[]; more: AmenityChoice[]};
export function speciesSplit(region: QuickPickRegion, selected?: readonly string[], listingSpecies?: readonly string[]): {top: AmenityChoice[]; more: AmenityChoice[]};
export function methodSplit(selected?: readonly string[]): {top: AmenityChoice[]; more: AmenityChoice[]};
export function speciesFromListing(names?: readonly string[]): {species: string[]; speciesOther: string | undefined};
export function watersFromListing(names?: readonly string[], jurisdiction?: string): string[];
