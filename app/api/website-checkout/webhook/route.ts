import {createClient} from '@supabase/supabase-js';
import {handleWebsiteWebhook} from '@/lib/website-plans/checkout.mjs';

// Separate Stripe endpoint and signing secret from /api/guide-premium/webhook, so the
// Premium entitlement path is untouched and each endpoint retries independently.
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function POST(request: Request) {
  return handleWebsiteWebhook(request, {createClient, env: process.env});
}
