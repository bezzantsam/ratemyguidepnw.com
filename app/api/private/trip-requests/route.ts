// POST /api/private/trip-requests: scheduled job (job secret). Expires requests after 72 hours and sends each guide
// at most one reminder 24 hours after a request was delivered.
import {handleTripRequestJob, serviceRpc} from '@/lib/trip-requests/handler.mjs';

export const runtime = 'nodejs';
export const maxDuration = 60;

export function POST(request: Request): Promise<Response> {
  return handleTripRequestJob(request, {env: process.env, rpc: serviceRpc(process.env, fetch, 15_000), log: (line: string) => console.log(line)});
}
