// POST /api/trip-requests: a visitor sends one trip request to one guide who switched on "Receive trip requests".
// Server only. 404 while RMG_TRIP_REQUESTS_ENABLED is off. See lib/trip-requests/handler.mjs.
import {SupabaseCounterStore} from '@/lib/guide-finder/rate-limit-supabase';
import {IP_DAILY, handleTripRequest, serviceRpc} from '@/lib/trip-requests/handler.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

const store = SupabaseCounterStore.fromEnv(() => process.env);

export function POST(request: Request): Promise<Response> {
  return handleTripRequest(request, {
    env: process.env,
    rpc: serviceRpc(process.env),
    // Per-address daily cap, counted in the same store as Guide Finder's limits. The address itself is never stored.
    limit: async (ipHash: string) => (await store.add(`tr:${ipHash}`, 1, 86_400)) <= IP_DAILY,
    log: (line: string) => console.log(line),
  });
}
