import type {Amenities} from './schema.mjs';
export type OwnerAmenitiesState = {claimStatus:'pending'|'approved'|'denied';revision:number;amenities:Amenities;published:boolean;updatedAt:string|null};
export function validRequest(operation: unknown, input: Record<string, unknown>): boolean;
export function dbFailure(error: unknown): Response;
export function parseOwnerState(value: unknown): OwnerAmenitiesState | null;
export function parsePublicProfile(value: unknown): {amenities:null} | {amenities:Amenities;updatedAt:string} | undefined;
export function amenitiesEnabled(env: Readonly<Record<string, string | undefined>>): boolean;
export function handleGuideAmenities(request: Request, createClient: any, env: Readonly<Record<string, string | undefined>>,
  versionFor: (sourceId: string, kind: 'catalog') => string | undefined, nationalProfiles?: ReadonlyMap<string, string>): Promise<Response>;
