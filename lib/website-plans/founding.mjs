// Founding guide offer, public side: whether spots are left, for the plans section on /guide-websites.
// Only a count is read (rmg_website_founding_spots_v1, migration 29); who qualifies is decided by the database
// when a guide's Checkout starts. Any doubt (no mode, no database, an error, a malformed reply) hides the offer.
import {premiumMode} from '../guide-premium/deployment.mjs';
import {authOptions} from '../guide-premium/stripe.mjs';
import {FOUNDING_OFFER} from './plans.mjs';

export async function foundingSpots({createClient, env, signal}) {
  const mode = premiumMode(env);
  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  const key = env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!mode || !url || !key) return null;
  try {
    let call = createClient(url, key, {auth:authOptions}).rpc('rmg_website_founding_spots_v1', {p_live_mode:mode === 'live'});
    if (signal) call = call.abortSignal(signal);
    const {data, error} = await call;
    if (error || !Number.isSafeInteger(data?.cap) || !Number.isSafeInteger(data.left) || data.left < 0 || data.left > data.cap) return null;
    return data.left > 0 ? {left:data.left, cap:data.cap} : null;
  } catch {
    return null;
  }
}

// The public wording never shows how many spots are left.
export const FOUNDING_HEADLINE = `Founding guide offer: first ${FOUNDING_OFFER.trialDays} days free`;
