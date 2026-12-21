import {createClient} from '@supabase/supabase-js';
import {handleStripeWebhook} from '@/lib/guide-premium/webhook.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function POST(request:Request) {
  return handleStripeWebhook(request, {createClient, env:process.env});
}
