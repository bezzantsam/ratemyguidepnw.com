import {createClient} from '@supabase/supabase-js';
import {deliverClaimAlerts} from '@/lib/claim-alerts/delivery.mjs';
import {claimAlertListing} from '@/lib/claim-alerts/listing';
import {deliverDueClaimNotices} from '@/lib/claim-alerts/notices.mjs';

// Patch 31 backup worker: retries claim alert emails the immediate send could not confirm.
// Migration 70: the same run also retries the emails to claimants (received, approved, not approved).
export const runtime = 'nodejs';
export const maxDuration = 60;
export function POST(request: Request) {
  return deliverClaimAlerts(request, process.env, createClient, claimAlertListing, fetch,
    [(budgetMs: number) => deliverDueClaimNotices(process.env, createClient, claimAlertListing, fetch, {limit: 10, budgetMs})]);
}
