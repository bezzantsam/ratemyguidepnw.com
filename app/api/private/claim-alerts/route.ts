import {createClient} from '@supabase/supabase-js';
import {deliverClaimAlerts} from '@/lib/claim-alerts/delivery.mjs';
import {claimAlertListing} from '@/lib/claim-alerts/listing';

// Patch 31 backup worker: retries claim alert emails the immediate send could not confirm.
export const runtime = 'nodejs';
export const maxDuration = 60;
export function POST(request: Request) {
  return deliverClaimAlerts(request, process.env, createClient, claimAlertListing);
}
