import {FOUNDING_PREMIUM_OFFER as offer} from './founding-offer.mjs';
import {premiumMode} from './deployment.mjs';
import {createHmac, timingSafeEqual} from 'node:crypto';

// Pin both the REST representation and the webhook endpoint's snapshot version.
export const STRIPE_VERSION = '2024-06-20';
export const bindingPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export const pricePattern = /^price_[A-Za-z0-9]{1,200}$/;
export const customerPattern = /^cus_[A-Za-z0-9]+$/;
export const subscriptionPattern = /^sub_[A-Za-z0-9]+$/;

export function processorEnabled(env) {
  const mode = premiumMode(env);
  const keyMode = /^(?:sk|rk)_(test|live)_[A-Za-z0-9]+$/.exec(env.STRIPE_SECRET_KEY ?? '')?.[1];
  return mode !== null && keyMode === mode;
}

export function billingSiteOrigin(env) {
  let url;
  try { url = new URL(env.NEXT_PUBLIC_SITE_URL); } catch { return null; }
  const local = ['localhost','127.0.0.1','[::1]'].includes(url.hostname);
  return !url.username && !url.password && (url.protocol === 'https:' || (local && url.protocol === 'http:')) ? url.origin : null;
}

export function portalEnabled(env, pilotEnabled) {
  return pilotEnabled && processorEnabled(env) && Boolean(billingSiteOrigin(env) && env.NEXT_PUBLIC_SUPABASE_URL &&
    (env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || env.NEXT_PUBLIC_SUPABASE_ANON_KEY));
}

export function portalLoginUrl(env, pilotEnabled) {
  const live = premiumMode(env) === 'live';
  const url = live ? env.STRIPE_LIVE_BILLING_PORTAL_LOGIN_URL : env.STRIPE_TEST_BILLING_PORTAL_LOGIN_URL;
  if (!pilotEnabled || !processorEnabled(env) || typeof url !== 'string' || url.length > 256 || url !== url.trim()) return null;
  const pattern = live ? /^https:\/\/billing\.stripe\.com\/p\/login\/[A-Za-z0-9]+$/ :
    /^https:\/\/billing\.stripe\.com\/p\/login\/test_[A-Za-z0-9]+$/;
  return pattern.test(url) ? url : null;
}

export function webhookEnabled(env) {
  return processorEnabled(env) && env.RMG_PREMIUM_WEBHOOK_ENABLED === 'true' &&
    /^whsec_[A-Za-z0-9]+$/.test(env.STRIPE_WEBHOOK_SECRET ?? '') &&
    Boolean(env.NEXT_PUBLIC_SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY);
}

export function billingEnabled(env, pilotEnabled) {
  return portalEnabled(env, pilotEnabled) && env.RMG_PREMIUM_BILLING_ENABLED === 'true' &&
    webhookEnabled(env) && pricePattern.test(env.STRIPE_PREMIUM_ANNUAL_PRICE_ID ?? '');
}

export function json(value, status = 200) {
  return Response.json(value, {status, headers: {'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff'}});
}

export async function readBytes(request, limit) {
  const reader = request.body?.getReader();
  if (!reader) throw Error('Missing body');
  const chunks = [];
  let size = 0;
  for (;;) {
    const {value, done} = await reader.read();
    if (done) return Buffer.concat(chunks, size);
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw Error('Body too large');
    }
    chunks.push(value);
  }
}

export function signedEvent(bytes, header, secret, now) {
  // Verify the timestamp and the exact bytes received, including whitespace.
  const parts = (header ?? '').split(',').map(part => part.trim());
  const timestamps = parts.filter(part => /^t=[0-9]{1,12}$/.test(part));
  if (timestamps.length !== 1) throw Error('Invalid timestamp');
  const timestamp = timestamps[0].slice(2);
  if (Math.abs(now - Number(timestamp)) > 300) throw Error('Expired signature');
  const expected = createHmac('sha256', secret).update(timestamp + '.').update(bytes).digest();
  const verified = parts.some(part => /^v1=[0-9a-f]{64}$/i.test(part) &&
    timingSafeEqual(expected, Buffer.from(part.slice(3), 'hex')));
  if (!verified) throw Error('Invalid signature');
  return JSON.parse(bytes.toString('utf8'));
}

export function stripeClient(env, fetchImpl) {
  return async (path, fields, idempotencyKey) => {
    const headers = {'Authorization': 'Bearer ' + env.STRIPE_SECRET_KEY, 'Stripe-Version': STRIPE_VERSION};
    if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
    const response = await fetchImpl('https://api.stripe.com/v1/' + path, {
      method: fields ? 'POST' : 'GET', headers,
      body: fields ? new URLSearchParams(fields) : undefined,
      redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) {
      if (idempotencyKey && path === 'checkout/sessions' && response.status === 400) {
        const failure = await response.json().catch(() => null);
        if (failure?.error?.type === 'idempotency_error') throw new Error('Checkout request changed', {cause:'checkout_idempotency_error'});
      }
      throw Error('Stripe request failed');
    }
    return response.json();
  };
}

export function annualPrice(price, priceId, live) {
  return price?.id === priceId && price.object === 'price' && price.livemode === live &&
    price.type === 'recurring' && price.recurring?.interval === 'year' &&
    price.recurring.interval_count === 1 && price.recurring.usage_type === 'licensed' &&
    Number.isSafeInteger(price.unit_amount) && price.unit_amount > 0;
}

export const authOptions = {persistSession:false, autoRefreshToken:false, detectSessionInUrl:false};

function fixedFoundingAmount(price) {
  return price?.unit_amount === offer.unitAmount && price.custom_unit_amount == null &&
    (price.unit_amount_decimal == null || typeof price.unit_amount_decimal === 'string' &&
      price.unit_amount_decimal.replace(/\.0+$/, '') === String(offer.unitAmount));
}

export function matchesFoundingPrice(price, id, live) {
  if (!annualPrice(price, id, live) || price.currency !== offer.currency || price.billing_scheme !== 'per_unit' ||
    !fixedFoundingAmount(price) || price.transform_quantity != null || price.tiers_mode != null || price.recurring.trial_period_days != null) return false;
  const options = price.currency_options;
  if (options !== null && (typeof options !== 'object' || Array.isArray(options) ||
    !Object.entries(options).every(([currency, option]) => currency === offer.currency && fixedFoundingAmount(option)))) return false;
  return true;
}
