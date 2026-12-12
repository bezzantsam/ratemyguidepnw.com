import type {Amenities} from './schema.mjs';
export type PublishedAmenities = {jurisdiction:'OR'|'WA'|'US';sourceId:string;amenities:Amenities;facts:string[];updatedAt:string};
export function amenitiesKey(jurisdiction: string, sourceId: string): string;
export function readPublishedAmenities(db: any, signal?: AbortSignal): Promise<Map<string, PublishedAmenities>>;
export function createAmenitiesIndex(createClient: any, env: Readonly<Record<string, string | undefined>>,
  options?: {ttlMs?: number; retryMs?: number; readTimeoutMs?: number; now?: () => number}): {
  get(signal?: AbortSignal): Promise<Map<string, PublishedAmenities>>;
  forGuide(jurisdiction: 'OR'|'WA'|'US', sourceId: string, signal?: AbortSignal): Promise<PublishedAmenities | null>;
  search(query: string, signal?: AbortSignal): Promise<{requirements: string[][]; keys: string[] | null}>;
};
