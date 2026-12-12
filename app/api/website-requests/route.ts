import {createClient} from '@supabase/supabase-js';
import {handleWebsiteRequests} from '@/lib/website-plans/handler.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function POST(request: Request) {
  return handleWebsiteRequests(request, createClient, process.env);
}
