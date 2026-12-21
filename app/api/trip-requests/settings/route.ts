// POST /api/trip-requests/settings: an approved owner reads or sets "Receive trip requests" for their listing.
import {createClient} from '@supabase/supabase-js';
import {handleTripRequestSettings} from '@/lib/trip-requests/handler.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function POST(request: Request): Promise<Response> {
  return handleTripRequestSettings(request, createClient, process.env);
}
