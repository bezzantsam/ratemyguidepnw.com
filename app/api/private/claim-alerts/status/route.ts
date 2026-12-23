import {createClient} from '@supabase/supabase-js';
import {after} from 'next/server';
import {deliverDueClaimAlerts} from '@/lib/claim-alerts/delivery.mjs';
import {claimAlertListing} from '@/lib/claim-alerts/listing';
import {deliverDueClaimNotices} from '@/lib/claim-alerts/notices.mjs';
import {handleClaimAlertStatus} from '@/lib/claim-alerts/status.mjs';

// Patch 40: admin claim cards read their email alert status here; a confirmed admin load also retries due alerts.
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;
export function POST(request: Request) {
  return handleClaimAlertStatus(request, createClient, process.env,
    (task: () => Promise<unknown>) => after(task),
    // Migration 70: the same admin load retries due emails to claimants.
    async () => {
      await deliverDueClaimAlerts(process.env, createClient, claimAlertListing, fetch, {limit: 5});
      await deliverDueClaimNotices(process.env, createClient, claimAlertListing, fetch, {limit: 5});
    });
}
