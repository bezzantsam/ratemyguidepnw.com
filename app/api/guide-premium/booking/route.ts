import {createClient} from '@supabase/supabase-js';
import {premiumPilotEnabled} from '@/lib/guide-premium/flags';
import {handlePremiumBooking} from '@/lib/premium-booking/handler.mjs';
import {premiumListingSource} from '@/lib/premium-booking/source';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  return handlePremiumBooking(request, createClient, process.env, premiumPilotEnabled(), premiumListingSource);
}

export const GET = POST;
