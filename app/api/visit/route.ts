import {handleVisit} from '@/lib/site-visits.mjs';

// Patch 49: first-party visit beacon. Counts only (two integers per day); never stores IP, user agent, path or user id.
// Bots get 403, everything else 204 without a body; a database problem (or migration 49 not applied) is invisible to visitors.
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export function POST(request: Request) {
  return handleVisit(request, process.env);
}
