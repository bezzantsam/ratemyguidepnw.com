import {createClient} from '@supabase/supabase-js';
import {handleWebsiteCheckout} from '@/lib/website-plans/checkout.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function POST(request: Request) {
  return handleWebsiteCheckout(request, {createClient, env: process.env});
}
