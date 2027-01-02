import {createClient} from '@supabase/supabase-js';
import {deliverClaimAlerts} from '@/lib/claim-alerts/delivery.mjs';
import {claimAlertListing} from '@/lib/claim-alerts/listing';
import {deliverDueClaimNotices} from '@/lib/claim-alerts/notices.mjs';

// Patch 31 backup worker: retries claim alert emails the immediate send could not confirm.
// Migration 70: the same run also retries the emails to claimants (received, approved, not approved).
// GET is Vercel Cron (CRON_SECRET), POST is the GitHub workflow (RMG_REVIEW_ALERT_JOB_SECRET); both run the same work.
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;
function deliver(request: Request) {
  return deliverClaimAlerts(request, process.env, createClient, claimAlertListing, fetch,
    [(budgetMs: number) => deliverDueClaimNotices(process.env, createClient, claimAlertListing, fetch, {limit: 10, budgetMs})]);
}
export const GET = deliver;
export const POST = deliver;
