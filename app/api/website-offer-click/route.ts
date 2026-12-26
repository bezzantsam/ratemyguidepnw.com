import {handleOfferClick} from '@/lib/website-plans/clicks.mjs';

// Patch 71: which link to /guide-websites was clicked. Counts only; see lib/website-plans/clicks.mjs.
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export function POST(request: Request) {
  return handleOfferClick(request, process.env);
}
