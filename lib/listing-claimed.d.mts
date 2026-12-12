export const MAX_LISTINGS: number;
export function readClaimedListings(db: any, listings: readonly {jurisdiction: string; sourceId: string}[], signal?: AbortSignal): Promise<Set<string>>;
export function createClaimedReader(createClient: any, env: Readonly<Record<string, string | undefined>>,
  options?: {ttlMs?: number; now?: () => number}): {isClaimed(jurisdiction: string, sourceId: string, signal?: AbortSignal): Promise<boolean | null>};
