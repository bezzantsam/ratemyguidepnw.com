// POST /api/admin-trip-requests: site admins read trip requests and saved Guide Finder conversations.
import {createClient} from '@supabase/supabase-js';
import {handleAdminTripRequests} from '@/lib/trip-requests/handler.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function POST(request: Request): Promise<Response> {
  return handleAdminTripRequests(request, createClient, process.env);
}
