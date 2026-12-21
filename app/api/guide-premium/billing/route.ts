import {createClient} from '@supabase/supabase-js';
import {handleBilling} from '@/lib/guide-premium/billing.mjs';
import {premiumPilotEnabled} from '@/lib/guide-premium/flags';
import {premiumListingSource} from '@/lib/premium-booking/source';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function POST(request:Request) {
  return handleBilling(request, {createClient, env:process.env, pilotEnabled:premiumPilotEnabled(process.env),
    resolveSource:premiumListingSource});
}
