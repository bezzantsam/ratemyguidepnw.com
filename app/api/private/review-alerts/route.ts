import {createClient} from '@supabase/supabase-js';
import {deliverReviewAlerts} from '@/lib/review-alerts/delivery.mjs';
import {distinctAlertListings} from '@/lib/review-alerts/listings';

export const runtime = 'nodejs';
export const maxDuration = 60;
export function POST(request: Request) {
  return deliverReviewAlerts(request, process.env, createClient, distinctAlertListings);
}
