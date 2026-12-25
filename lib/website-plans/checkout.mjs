// Online checkout for website plans. Reuses the Premium billing primitives (pinned
// Stripe API version, deployment-gated test/live mode, signed webhook verification,
// hosted-URL checks and the Checkout creation-window proof) without changing them.
import {currentTermInvoice} from '../guide-premium/webhook.mjs';
import {premiumMode} from '../guide-premium/deployment.mjs';
import {
  STRIPE_VERSION, authOptions, billingSiteOrigin, bindingPattern as uuidPattern, customerPattern, json,
  pricePattern, processorEnabled, readBytes, signedEvent, stripeClient, subscriptionPattern,
} from '../guide-premium/stripe.mjs';
import {hostedUrl, outstandingCheckout} from '../guide-premium/billing.mjs';
import {FOUNDING_OFFER, WEBSITE_PLANS, annualPrice as annualDollars, isBilling, isPlan} from './plans.mjs';

export const WEBSITE_PRICE_ENV = Object.freeze({
  starter: Object.freeze({monthly:'STRIPE_WEBSITE_STARTER_MONTHLY_PRICE_ID', annual:'STRIPE_WEBSITE_STARTER_ANNUAL_PRICE_ID'}),
  booked: Object.freeze({monthly:'STRIPE_WEBSITE_BOOKED_MONTHLY_PRICE_ID', annual:'STRIPE_WEBSITE_BOOKED_ANNUAL_PRICE_ID'}),
});
const portalConfigPattern = /^bpc_[A-Za-z0-9]+$/;
const subscriptionStatuses = new Set(['incomplete','incomplete_expired','trialing','active','past_due','canceled','unpaid','paused']);
const CURRENCY = 'usd';

// ---- Configuration gates (all fail closed) ----

export function websiteConfiguredPrices(env) {
  const ids = Object.values(WEBSITE_PRICE_ENV).flatMap(group => Object.values(group)).map(name => env[name]);
  if (!ids.every(id => typeof id === 'string' && pricePattern.test(id)) || new Set(ids).size !== ids.length) return null;
  return {
    starter:{monthly:env[WEBSITE_PRICE_ENV.starter.monthly], annual:env[WEBSITE_PRICE_ENV.starter.annual]},
    booked:{monthly:env[WEBSITE_PRICE_ENV.booked.monthly], annual:env[WEBSITE_PRICE_ENV.booked.annual]},
  };
}

export function websitePortalEnabled(env) {
  const portalConfig = env.STRIPE_WEBSITE_PORTAL_CONFIGURATION_ID;
  return processorEnabled(env) && Boolean(billingSiteOrigin(env) && env.NEXT_PUBLIC_SUPABASE_URL &&
    (env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || env.NEXT_PUBLIC_SUPABASE_ANON_KEY)) &&
    (portalConfig === undefined || portalConfig === '' || portalConfigPattern.test(portalConfig));
}

// A separate endpoint with its own signing secret: never the Premium endpoint's secret.
export function websiteWebhookEnabled(env) {
  const secret = env.STRIPE_WEBSITE_WEBHOOK_SECRET ?? '';
  return processorEnabled(env) && env.RMG_WEBSITE_WEBHOOK_ENABLED === 'true' &&
    /^whsec_[A-Za-z0-9]+$/.test(secret) && secret !== env.STRIPE_WEBHOOK_SECRET &&
    Boolean(env.NEXT_PUBLIC_SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY);
}

// New charges need the webhook in place so a payment is always recorded.
export function websiteCheckoutEnabled(env) {
  return websitePortalEnabled(env) && Boolean(env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY) && env.RMG_WEBSITE_CHECKOUT_ENABLED === 'true' &&
    websiteWebhookEnabled(env) && websiteConfiguredPrices(env) !== null;
}

// ---- Expected amounts come only from plans.mjs ----

export function websiteTerms(plan, billing) {
  const found = WEBSITE_PLANS.find(item => item.id === plan);
  if (!found || !isBilling(billing)) return null;
  return billing === 'annual'
    ? {interval:'year', recurring:annualDollars(found.monthly) * 100}
    : {interval:'month', recurring:found.monthly * 100};
}

// What Checkout must show as due today: nothing during a founding trial, otherwise the first period.
export const dueToday = (terms, founding) => founding ? 0 : terms.recurring;

function fixedAmount(price, amount) {
  return price?.unit_amount === amount && price.custom_unit_amount == null &&
    (price.unit_amount_decimal == null || typeof price.unit_amount_decimal === 'string' &&
      price.unit_amount_decimal.replace(/\.0+$/, '') === String(amount));
}

function singleCurrency(price, amount) {
  if (price.currency !== CURRENCY || !fixedAmount(price, amount)) return false;
  const options = price.currency_options;
  return options === null || (typeof options === 'object' && !Array.isArray(options) &&
    Object.entries(options).every(([currency, option]) => currency === CURRENCY && fixedAmount(option, amount)));
}

export function matchesRecurringPrice(price, id, live, interval, amount) {
  return price?.id === id && price.object === 'price' && price.livemode === live && price.type === 'recurring' &&
    price.billing_scheme === 'per_unit' && price.recurring?.interval === interval && price.recurring.interval_count === 1 &&
    price.recurring.usage_type === 'licensed' && price.recurring.trial_period_days == null &&
    price.transform_quantity == null && price.tiers_mode == null && singleCurrency(price, amount);
}

// Read-only Stripe check that a price charges exactly the plans.mjs amount.
export async function verifyWebsitePrice(stripe, {plan, billing, priceId}, live, requireActive) {
  const terms = websiteTerms(plan, billing);
  if (!terms || !pricePattern.test(priceId ?? '')) return false;
  const price = await stripe('prices/' + priceId + '?expand[]=currency_options');
  return matchesRecurringPrice(price, priceId, live, terms.interval, terms.recurring) &&
    (!requireActive || price.active === true);
}

// ---- HTTP handler: admin offers, owner view/checkout/portal ----

const fail = (status, error) => json({error}, status);
const unavailable = () => fail(503, 'checkout_unavailable');
class Conflict extends Error {}

function ownerFailure(error) {
  switch (error?.code) {
    case '42501': return fail(403, 'forbidden');
    case 'P0002': return fail(404, 'no_offer');
    case '23505': return fail(409, 'already_subscribed');
    case 'P4090': return fail(409, 'conflict');
    case '22023': case '22P02': return fail(400, 'invalid_input');
    default: return unavailable();
  }
}

export function checkoutPagePath(requestId) {
  return '/website-checkout/' + requestId;
}

function offerView(data, terms) {
  return {plan:data.plan, billing:data.billing, expiresAt:data.expiresAt, amounts:{recurring:terms.recurring, currency:CURRENCY}};
}

// Founding offer state from the owner view: counts only, never who holds a spot.
function foundingView(value) {
  const ok = value && typeof value.reserved === 'boolean' && Number.isSafeInteger(value.cap) && Number.isSafeInteger(value.left) &&
    value.cap >= 0 && value.left >= 0 && value.left <= value.cap;
  return ok ? {reserved:value.reserved, spotsLeft:value.left, cap:value.cap, months:FOUNDING_OFFER.months} : null;
}

// Pins the attempt's price and, in the same database transaction, decides once whether this attempt is a
// founding trial (a slot is reserved under a lock, so two checkouts can never both take the last one).
async function attemptPrice(stripe, service, attempt, userId, configured, live) {
  const pinned = attempt.priceId != null;
  const priceId = pinned ? attempt.priceId : configured[attempt.plan][attempt.billing];
  const terms = {plan:attempt.plan, billing:attempt.billing};
  if (!(await verifyWebsitePrice(stripe, {...terms, priceId}, live, !pinned))) {
    if (pinned) throw new Conflict();
    return null;
  }
  const pin = await service.rpc('rmg_website_pin_checkout_v2', {
    p_attempt_id:attempt.attemptId, p_actor_id:userId, p_price_id:priceId, p_live_mode:live,
  });
  if (pin.error || !pricePattern.test(pin.data?.priceId ?? '') || typeof pin.data.founding !== 'boolean') return null;
  if (pin.data.priceId !== priceId && !(await verifyWebsitePrice(stripe, {...terms, priceId:pin.data.priceId}, live, false))) {
    throw new Conflict();
  }
  return {priceId:pin.data.priceId, founding:pin.data.founding};
}

function sessionLinesMatch(lines, priceId) {
  return lines?.has_more === false && Array.isArray(lines.data) && lines.data.length === 1 &&
    lines.data[0].quantity === 1 && lines.data[0].price?.id === priceId;
}

export async function handleWebsiteCheckout(request, {createClient, env, fetchImpl = fetch}) {
  if (!websitePortalEnabled(env)) return unavailable();
  const live = premiumMode(env) === 'live';
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return fail(415, 'json_required');
  const token = request.headers.get('authorization')?.match(/^Bearer ([^\s]+)$/i)?.[1];
  if (!token) return fail(401, 'sign_in_required');
  let input;
  try { input = JSON.parse((await readBytes(request, 4096)).toString('utf8')); }
  catch { return fail(400, 'invalid_input'); }
  if (!input || typeof input !== 'object' || Array.isArray(input)) return fail(400, 'invalid_input');
  const keys = Object.keys(input).sort().join(',');
  const offer = input.operation === 'offer';
  if (offer ? keys !== 'billing,id,operation,plan' || !uuidPattern.test(input.id ?? '') || !isPlan(input.plan) || !isBilling(input.billing)
    : keys !== 'operation,requestId' || !['view','checkout','portal'].includes(input.operation) || !uuidPattern.test(input.requestId ?? '')) {
    return fail(400, 'invalid_input');
  }
  const checkoutOn = websiteCheckoutEnabled(env);
  if ((offer || input.operation === 'checkout') && !checkoutOn) return unavailable();
  try {
    const publicKey = env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    const client = createClient(env.NEXT_PUBLIC_SUPABASE_URL, publicKey, {
      auth:authOptions, global:{headers:{Authorization:'Bearer ' + token}},
    });
    const session = await client.auth.getUser(token);
    if (session.error && (!session.error.status || session.error.status >= 500)) return unavailable();
    const user = session.data?.user;
    if (session.error || !user?.email_confirmed_at || !uuidPattern.test(user.id ?? '') || user.is_anonymous) return fail(401, 'sign_in_required');
    const stripe = stripeClient(env, fetchImpl);
    const origin = billingSiteOrigin(env);

    if (offer) {
      // Cheap admin gate before any Stripe read; the offer RPC re-checks admin itself.
      const admin = await client.rpc('is_site_admin');
      if (admin.error) return unavailable();
      if (admin.data !== true) return fail(403, 'forbidden');
      const priceId = websiteConfiguredPrices(env)[input.plan][input.billing];
      if (!(await verifyWebsitePrice(stripe, {plan:input.plan, billing:input.billing, priceId}, live, true))) return unavailable();
      const {data, error} = await client.rpc('rmg_website_checkout_offer_v1', {
        p_id:input.id, p_plan:input.plan, p_billing:input.billing, p_live_mode:live,
      });
      if (error) return ownerFailure(error);
      if (data?.requestId !== input.id || data.plan !== input.plan || data.billing !== input.billing ||
        data.liveMode !== live || !Number.isFinite(Date.parse(data.expiresAt))) return unavailable();
      return json({link:new URL(checkoutPagePath(input.id), origin).href, plan:data.plan, billing:data.billing, expiresAt:data.expiresAt});
    }

    const ownerCall = () => client.rpc('rmg_website_checkout_owner_v1', {
      p_request_id:input.requestId, p_action:input.operation, p_live_mode:live,
    });
    let {data, error} = await ownerCall();
    if (error) return ownerFailure(error);
    if (data?.requestId !== input.requestId) return unavailable();
    const pageUrl = new URL(checkoutPagePath(input.requestId), origin).href;

    if (input.operation === 'view') {
      const offerTerms = data.offer ? websiteTerms(data.offer.plan, data.offer.billing) : null;
      if (data.offer && !offerTerms) return unavailable();
      const sub = data.subscription;
      if (sub && (!subscriptionStatuses.has(sub.status) || typeof sub.active !== 'boolean' || !isPlan(sub.plan) || !isBilling(sub.billing))) return unavailable();
      const founding = foundingView(data.founding);
      if (!founding) return unavailable();
      return json({
        requestId:data.requestId, businessName:typeof data.businessName === 'string' ? data.businessName : '',
        offer:data.offer ? offerView(data.offer, offerTerms) : null, founding,
        subscription:sub ? {plan:sub.plan, billing:sub.billing, status:sub.status, active:sub.active,
          currentPeriodEnd:typeof sub.currentPeriodEnd === 'string' ? sub.currentPeriodEnd : null} : null,
        canPay:Boolean(data.offer) && checkoutOn, canManage:data.hasCustomer === true,
      });
    }

    if (input.operation === 'portal') {
      if (data.liveMode !== live || !customerPattern.test(data.customerId ?? '')) return unavailable();
      const fields = {customer:data.customerId, return_url:pageUrl};
      if (env.STRIPE_WEBSITE_PORTAL_CONFIGURATION_ID) fields.configuration = env.STRIPE_WEBSITE_PORTAL_CONFIGURATION_ID;
      const portal = await stripe('billing_portal/sessions', fields);
      if (portal.customer !== data.customerId) return unavailable();
      return hostedUrl(portal, 'billing.stripe.com', live);
    }

    // checkout
    const service = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {auth:authOptions});
    const validAttempt = attempt => uuidPattern.test(attempt?.attemptId ?? '') && attempt.requestId === input.requestId &&
      attempt.liveMode === live && websiteTerms(attempt.plan, attempt.billing) !== null;
    if (!validAttempt(data)) return unavailable();
    let expiresAt = Math.floor(Date.parse(data.expiresAt) / 1000);
    if (!Number.isSafeInteger(expiresAt)) return unavailable();
    if (expiresAt <= Date.now() / 1000) {
      // Same rule as Premium: rotate only after proving no open/completed session exists.
      if (await outstandingCheckout(stripe, data.attemptId, expiresAt, live)) return fail(409, 'conflict');
      const retired = await service.rpc('rmg_website_retire_checkout_v1', {p_attempt_id:data.attemptId, p_live_mode:live});
      if (retired.error) return unavailable();
      if (retired.data !== true) return fail(409, 'conflict');
      const renewed = await ownerCall();
      if (renewed.error) return ownerFailure(renewed.error);
      if (!validAttempt(renewed.data) || renewed.data.attemptId === data.attemptId) return unavailable();
      data = renewed.data;
      expiresAt = Math.floor(Date.parse(data.expiresAt) / 1000);
      if (!Number.isSafeInteger(expiresAt) || expiresAt <= Date.now() / 1000) return unavailable();
    }
    const pinned = await attemptPrice(stripe, service, data, user.id, websiteConfiguredPrices(env), live);
    if (!pinned) return unavailable();
    const total = dueToday(websiteTerms(data.plan, data.billing), pinned.founding);
    const fields = {
      mode:'subscription', 'line_items[0][price]':pinned.priceId, 'line_items[0][quantity]':'1',
      // The card is always collected up front, so billing starts on its own when a founding trial ends.
      'payment_method_types[0]':'card', payment_method_collection:'always', client_reference_id:data.attemptId,
      'metadata[website_attempt_id]':data.attemptId, 'metadata[website_request_id]':data.requestId,
      'subscription_data[metadata][website_attempt_id]':data.attemptId,
      'subscription_data[metadata][website_request_id]':data.requestId,
      success_url:pageUrl + '?checkout=return', cancel_url:pageUrl + '?checkout=cancelled', expires_at:String(expiresAt),
      currency:CURRENCY, 'adaptive_pricing[enabled]':'false',
    };
    if (pinned.founding) {
      fields['subscription_data[trial_period_days]'] = String(FOUNDING_OFFER.trialDays);
      fields['subscription_data[trial_settings][end_behavior][missing_payment_method]'] = 'cancel';
    }
    let checkout;
    try {
      checkout = await stripe('checkout/sessions', fields, 'rmg-website-checkout-' + data.attemptId);
    } catch (failure) {
      if (failure.cause !== 'checkout_idempotency_error') throw failure;
      const prior = await outstandingCheckout(stripe, data.attemptId, expiresAt, live);
      const sessionId = live ? /^cs_live_[A-Za-z0-9]+$/ : /^cs_test_[A-Za-z0-9]+$/;
      if (!prior || prior.status !== 'open' || !sessionId.test(prior.id)) return fail(409, 'conflict');
      checkout = await stripe('checkout/sessions/' + prior.id + '?expand[]=line_items');
      if (checkout.id !== prior.id || !sessionLinesMatch(checkout.line_items, pinned.priceId)) return unavailable();
    }
    if (checkout.mode !== 'subscription' || checkout.status !== 'open' || checkout.client_reference_id !== data.attemptId ||
      checkout.currency !== CURRENCY || checkout.amount_subtotal !== total || checkout.amount_total !== total ||
      checkout.payment_method_collection !== 'always') return unavailable();
    return hostedUrl(checkout, 'checkout.stripe.com', live);
  } catch (failure) {
    if (failure instanceof Conflict) return fail(409, 'conflict');
    return unavailable();
  }
}

// ---- Webhook ----

const subscriptionEvents = new Set([
  'customer.subscription.created', 'customer.subscription.updated', 'customer.subscription.deleted',
  'customer.subscription.paused', 'customer.subscription.resumed',
]);
const invoiceEvents = new Set(['invoice.paid', 'invoice.payment_failed', 'invoice.voided', 'invoice.marked_uncollectible']);
const chargeEvents = new Set(['charge.refunded', 'charge.dispute.created', 'charge.dispute.closed', 'charge.dispute.updated']);
export const WEBSITE_WEBHOOK_EVENTS = Object.freeze([...subscriptionEvents, ...invoiceEvents, ...chargeEvents, 'checkout.session.completed',
  'checkout.session.expired']);

async function eventSubscription(event, stripe, live) {
  const object = event.data.object;
  if (subscriptionEvents.has(event.type)) return {id:object.id, hint:object.metadata?.website_attempt_id};
  if (event.type === 'checkout.session.completed') {
    return object.mode === 'subscription' ? {id:object.subscription, hint:object.client_reference_id} : {};
  }
  let invoice = object;
  if (chargeEvents.has(event.type)) {
    let charge = object;
    if (event.type.startsWith('charge.dispute.')) {
      if (!/^ch_[A-Za-z0-9]+$/.test(object.charge ?? '')) throw Error('Invalid dispute charge');
      charge = await stripe('charges/' + object.charge);
      if (charge.id !== object.charge || charge.livemode !== live) throw Error('Unexpected charge');
    }
    if (!charge.invoice) return {};
    if (!/^in_[A-Za-z0-9]+$/.test(charge.invoice)) throw Error('Invalid charge invoice');
    invoice = await stripe('invoices/' + charge.invoice);
    if (invoice.id !== charge.invoice || invoice.livemode !== live) throw Error('Unexpected invoice');
  }
  return {id:invoice.subscription, hint:invoice.subscription_details?.metadata?.website_attempt_id};
}

async function currentSubscription(stripe, id, live) {
  const sub = await stripe('subscriptions/' + id + '?expand[]=latest_invoice.charge&expand[]=items.data.price.currency_options');
  if (sub.object !== 'subscription' || sub.id !== id || sub.livemode !== live ||
    !customerPattern.test(sub.customer ?? '') || !subscriptionStatuses.has(sub.status)) throw Error('Unexpected subscription');
  return sub;
}

async function findBinding(client, attemptId, subscriptionId, live) {
  const {data, error} = await client.rpc('rmg_website_billing_version_v1', {
    p_attempt_id:uuidPattern.test(attemptId ?? '') ? attemptId : null, p_subscription_id:subscriptionId, p_live_mode:live,
  });
  if (!error && data?.superseded === true) return data;
  if (error || (data !== null && (!uuidPattern.test(data?.attemptId ?? '') || !uuidPattern.test(data.requestId ?? '') ||
    !Number.isSafeInteger(data.version) || data.version < 0 || typeof data.bound !== 'boolean' || typeof data.founding !== 'boolean' ||
    !websiteTerms(data.plan, data.billing) || !pricePattern.test(data.priceId ?? '')))) throw Error('Cannot read binding');
  return data;
}

// First binding must be proven by the completed Checkout session of this attempt.
async function verifiedCheckout(stripe, sub, binding, live) {
  const sessions = await stripe('checkout/sessions?subscription=' + sub.id + '&limit=1');
  const session = sessions.data?.[0];
  const total = dueToday(websiteTerms(binding.plan, binding.billing), binding.founding);
  return sessions.has_more === false && session?.object === 'checkout.session' && session.livemode === live &&
    session.mode === 'subscription' && session.status === 'complete' && session.customer === sub.customer &&
    session.subscription === sub.id && session.client_reference_id === binding.attemptId &&
    session.currency === CURRENCY && session.amount_total === total;
}

// Current on exactly the attempt's pinned plan price: paid, or (founding attempts only) in the free trial
// with a card on file, so the first charge happens automatically when the trial ends.
export function activePeriod(sub, binding, live, now, disputes = null) {
  const terms = websiteTerms(binding.plan, binding.billing);
  const trial = sub.status === 'trialing';
  if (trial && !(binding.founding && Number.isSafeInteger(sub.trial_end) && sub.trial_end > now &&
    typeof sub.default_payment_method === 'string' && sub.default_payment_method.startsWith('pm_'))) return null;
  if ((sub.status !== 'active' && !trial) || sub.pause_collection || sub.collection_method !== 'charge_automatically' ||
    sub.metadata?.website_attempt_id !== binding.attemptId || sub.items?.has_more !== false ||
    sub.items?.data?.length !== 1 || !Number.isSafeInteger(sub.current_period_end)) return null;
  const item = sub.items.data[0];
  if (item.quantity !== 1 || !matchesRecurringPrice(item.price, binding.priceId, live, terms.interval, terms.recurring)) return null;
  const invoice = sub.latest_invoice;
  if (invoice?.object !== 'invoice' || invoice.livemode !== live || invoice.subscription !== sub.id ||
    invoice.customer !== sub.customer || invoice.status !== 'paid' || invoice.amount_remaining !== 0 ||
    invoice.paid_out_of_band !== false) return null;
  if (trial) {
    if (invoice.amount_paid !== 0) return null;
  } else {
    const charge = invoice.charge;
    if (!Number.isSafeInteger(sub.current_period_start) || sub.current_period_start > now ||
      invoice.currency !== CURRENCY || invoice.amount_paid !== terms.recurring ||
      charge?.object !== 'charge' || charge.livemode !== live || charge.invoice !== invoice.id ||
      charge.customer !== sub.customer || charge.paid !== true || charge.status !== 'succeeded' || charge.captured !== true ||
      charge.amount_captured !== terms.recurring || charge.currency !== CURRENCY || charge.amount_refunded !== 0) return null;
    if (charge.disputed !== false && !(charge.disputed === true && disputes?.has_more === false &&
      disputes.data?.length && disputes.data.every(row => row.charge === charge.id && row.livemode === live &&
        ['won','warning_closed'].includes(row.status)))) return null;
  }
  const end = Math.min(sub.current_period_end, sub.cancel_at ?? Infinity, trial ? sub.trial_end : Infinity);
  if (!Number.isSafeInteger(end) || end <= now) return null;
  return new Date(end * 1000).toISOString();
}

// A paid adjustment or an invoice from a previous period is not proof of renewal.
// Reuse Premium's bounded search for a non-prorated subscription line for this exact term.
async function verifiedPeriod(stripe, sub, binding, live, now) {
  if (sub.status !== 'active') return activePeriod(sub, binding, live, now);
  const item = sub.items?.data?.[0];
  if (!item?.id || item.price?.id !== binding.priceId) return null;
  const invoice = await currentTermInvoice(sub, item, stripe, live);
  if (!invoice) return null;
  let disputes;
  if (invoice.charge?.disputed === true) {
    if (!/^ch_[A-Za-z0-9]+$/.test(invoice.charge.id ?? '')) throw Error('Invalid charge');
    disputes = await stripe('disputes?charge=' + invoice.charge.id + '&limit=100');
  }
  return activePeriod({...sub, latest_invoice:invoice}, binding, live, now, disputes);
}

export async function handleWebsiteWebhook(request, {createClient, env, fetchImpl = fetch, now = Date.now}) {
  const unavailableHook = () => json({error:'billing_unavailable'}, 503);
  if (!websiteWebhookEnabled(env)) return unavailableHook();
  const live = premiumMode(env) === 'live';
  const timestamp = Math.floor(now() / 1000);
  let event;
  try {
    event = signedEvent(await readBytes(request, 1024 * 1024), request.headers.get('stripe-signature'),
      env.STRIPE_WEBSITE_WEBHOOK_SECRET, timestamp);
    if (event?.object !== 'event' || event.livemode !== live || !/^evt_[A-Za-z0-9]+$/.test(event.id ?? '') ||
      !Number.isSafeInteger(event.created) || event.created <= 0 || event.account || event.context ||
      typeof event.type !== 'string' || !event.data?.object ||
      (event.data.object.livemode !== undefined && event.data.object.livemode !== live)) throw Error('Invalid event');
  } catch { return json({error:'invalid_webhook'}, 400); }
  const received = () => json({received:true});
  if (!WEBSITE_WEBHOOK_EVENTS.includes(event.type)) return received();
  if (event.api_version !== STRIPE_VERSION) return json({error:'webhook_version_mismatch'}, 400);
  if (event.type === 'checkout.session.expired') {
    // An expired session can never complete: retire it and release any reservation.
    const session = event.data.object;
    if (session.mode !== 'subscription' || session.status !== 'expired' || !uuidPattern.test(session.client_reference_id ?? '') ||
      session.metadata?.website_attempt_id !== session.client_reference_id) {
      return received();
    }
    try {
      const client = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {auth:authOptions});
      const {data, error} = await client.rpc('rmg_website_release_founding_v1', {
        p_attempt_id:session.client_reference_id, p_live_mode:live,
      });
      return error || typeof data !== 'boolean' ? unavailableHook() : received();
    } catch { return unavailableHook(); }
  }
  try {
    const stripe = stripeClient(env, fetchImpl);
    const {id, hint} = await eventSubscription(event, stripe, live);
    if (!id) return event.data.object.metadata?.website_attempt_id ? unavailableHook() : received();
    if (!subscriptionPattern.test(id)) throw Error('Invalid subscription ID');
    const client = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {auth:authOptions});
    let binding = await findBinding(client, hint, id, live);
    if (!binding) {
      // Invoice events can precede subscription.created; Premium subscriptions never carry this metadata.
      const discovery = await currentSubscription(stripe, id, live);
      const attemptId = discovery.metadata?.website_attempt_id;
      if (!uuidPattern.test(attemptId ?? '')) {
        const obj = event.data.object;
        return attemptId || discovery.metadata?.website_request_id || obj.metadata?.website_attempt_id ||
          obj.subscription_details?.metadata?.website_attempt_id ? unavailableHook() : received();
      }
      binding = await findBinding(client, attemptId, id, live);
      // The subscription identifies our checkout. An unresolved binding needs
      // redelivery and an operator alert, even when a different subscription won.
      if (!binding) return unavailableHook();
    }
    if (binding.superseded) return received();
    // Read the version BEFORE the snapshot so an older snapshot cannot overwrite a newer one.
    const sub = await currentSubscription(stripe, id, live);
    if (sub.metadata?.website_attempt_id !== binding.attemptId) throw Error('Attempt mismatch');
    if (!binding.bound && !(await verifiedCheckout(stripe, sub, binding, live))) return unavailableHook();
    if (['active','trialing'].includes(sub.status) &&
      sub.items?.data?.[0]?.price?.currency_options === undefined) return unavailableHook();
    const periodEnd = await verifiedPeriod(stripe, sub, binding, live, timestamp);
    const recordedEnd = Number.isSafeInteger(sub.current_period_end) ? new Date(sub.current_period_end * 1000).toISOString() : null;
    const {data, error} = await client.rpc('rmg_website_reconcile_subscription_v1', {
      p_attempt_id:binding.attemptId, p_subscription_id:id, p_customer_id:sub.customer, p_status:sub.status,
      p_active:Boolean(periodEnd), p_period_end:periodEnd ?? recordedEnd,
      p_event_id:event.id, p_event_created:event.created, p_expected_version:binding.version, p_live_mode:live,
    });
    if (error || data !== true) return unavailableHook();
    return received();
  } catch { return unavailableHook(); }
}
