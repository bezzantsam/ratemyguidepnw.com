import {premiumMode} from './deployment.mjs';
import {
  STRIPE_VERSION, annualPrice, authOptions, bindingPattern, customerPattern,
  json, pricePattern, readBytes, signedEvent, stripeClient, subscriptionPattern, webhookEnabled,
} from './stripe.mjs';

const subscriptionEvents = new Set([
  'customer.subscription.created', 'customer.subscription.updated', 'customer.subscription.deleted',
  'customer.subscription.paused', 'customer.subscription.resumed',
]);
const invoiceEvents = new Set([
  'invoice.paid', 'invoice.payment_succeeded', 'invoice.payment_failed', 'invoice.voided', 'invoice.marked_uncollectible',
]);
const chargeEvents = new Set(['charge.refunded', 'charge.dispute.created', 'charge.dispute.closed']);
export const STRIPE_WEBHOOK_EVENTS = Object.freeze([
  ...subscriptionEvents, ...invoiceEvents, ...chargeEvents, 'checkout.session.completed',
]);
const supported = type => STRIPE_WEBHOOK_EVENTS.includes(type);

async function eventSubscription(event, stripe, live) {
  const object = event.data.object;
  if (subscriptionEvents.has(event.type)) return {id:object.id, hint:object.metadata?.binding_id};
  if (event.type === 'checkout.session.completed') {
    if (object.mode === 'subscription') return {id:object.subscription, hint:object.client_reference_id};
    return {};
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
  return {id:invoice.subscription, hint:invoice.subscription_details?.metadata?.binding_id};
}

async function currentSubscription(stripe, id, live) {
  const subscription = await stripe('subscriptions/' + id + '?expand[]=latest_invoice.charge');
  if (subscription.object !== 'subscription' || subscription.id !== id || subscription.livemode !== live ||
    !customerPattern.test(subscription.customer ?? '')) throw Error('Unexpected subscription');
  return subscription;
}

async function findVersion(client, id, hint, live) {
  const {data, error} = await client.rpc('rmg_premium_reconcile_version_v1', {
    p_binding_id:bindingPattern.test(hint ?? '') ? hint : null, p_subscription_id:id, p_live_mode:live,
  });
  if (error || (data !== null && (!bindingPattern.test(data?.bindingId ?? '') ||
    !Number.isSafeInteger(data.version) || data.version < 0))) throw Error('Cannot read binding');
  return data;
}

async function verifiedCheckout(stripe, subscription, bindingId, live) {
  const sessions = await stripe('checkout/sessions?subscription=' + subscription.id + '&limit=1');
  const session = sessions.data?.[0];
  return sessions.has_more === false && session?.object === 'checkout.session' && session.livemode === live &&
    session.mode === 'subscription' && session.status === 'complete' && session.customer === subscription.customer &&
    session.subscription === subscription.id && session.client_reference_id === bindingId;
}

const invoicePattern = /^in_[A-Za-z0-9]+$/;
const adjustmentReasons = new Set(['manual','subscription_update','subscription_threshold','automatic_pending_invoice_item_invoice']);

// Stripe list endpoints return newest first. Include all statuses so an unpaid,
// voided, or refunded renewal cannot be skipped in favor of another invoice.
async function* recentInvoices(sub, stripe) {
  yield sub.latest_invoice;
  const query = new URLSearchParams({
    customer:sub.customer, subscription:sub.id, limit:'25', 'expand[]':'data.charge', starting_after:sub.latest_invoice.id,
  });
  for (let page = 0; page < 2; page++) {
    const invoices = await stripe('invoices?' + query);
    if (!Array.isArray(invoices.data) || invoices.data.length > 25 || typeof invoices.has_more !== 'boolean') {
      throw Error('Invalid invoice list');
    }
    yield* invoices.data;
    if (!invoices.has_more) return;
    const cursor = invoices.data.at(-1)?.id;
    if (!invoicePattern.test(cursor ?? '') || query.get('starting_after') === cursor) throw Error('Invalid invoice cursor');
    query.set('starting_after', cursor);
  }
}

export async function currentTermInvoice(sub, item, stripe, live) {
  const matchesTerm = line => line.type === 'subscription' && line.subscription_item === item.id &&
    line.price?.id === item.price.id && line.proration === false &&
    line.period?.start === sub.current_period_start && line.period?.end === sub.current_period_end;
  let expandedLineLists = 0;
  for await (const invoice of recentInvoices(sub, stripe)) {
    if (invoice?.object !== 'invoice' || !invoicePattern.test(invoice.id ?? '') || invoice.livemode !== live ||
      invoice.subscription !== sub.id || invoice.customer !== sub.customer || !Array.isArray(invoice.lines?.data)) return null;
    let lines = invoice.lines;
    let term = lines.data.find(matchesTerm);
    if (!term && lines.has_more === true) {
      if (expandedLineLists >= 2) return null;
      expandedLineLists++;
      lines = await stripe('invoices/' + invoice.id + '/lines?limit=100');
      if (!Array.isArray(lines.data) || typeof lines.has_more !== 'boolean') throw Error('Invalid invoice lines');
      term = lines.data.find(matchesTerm);
    }
    if (term) return term.quantity === 1 && term.amount > 0 ? invoice : null;
    if (lines.has_more !== false) return null;
    const freeAddon = line => line.type === 'subscription' && typeof line.subscription_item === 'string' &&
      line.subscription_item !== item.id && pricePattern.test(line.price?.id ?? '') && line.price.id !== item.price.id &&
      line.price.unit_amount === 0 && line.amount === 0;
    const onlyFreeAddons = invoice.amount_due === 0 && lines.data.length > 0 && lines.data.every(freeAddon);
    if (!onlyFreeAddons && (!adjustmentReasons.has(invoice.billing_reason) ||
      !lines.data.every(line => line.type === 'invoiceitem' || line.proration === true || freeAddon(line)))) return null;
  }
  return null;
}

async function eligiblePeriod(sub, bindingId, priceId, stripe, now, live) {
  if (!pricePattern.test(priceId ?? '') || sub.metadata?.binding_id !== bindingId || sub.status !== 'active' || sub.pause_collection ||
    sub.collection_method !== 'charge_automatically' || sub.items?.has_more !== false || sub.items?.data?.length !== 1 ||
    !Number.isSafeInteger(sub.current_period_start) || sub.current_period_start > now ||
    !Number.isSafeInteger(sub.current_period_end)) return null;
  const item = sub.items.data[0];
  if (!annualPrice(item.price, priceId, live) || item.quantity !== 1) return null;
  const end = sub.cancel_at == null ? sub.current_period_end : Math.min(sub.current_period_end, sub.cancel_at);
  if (!Number.isSafeInteger(end) || end <= now) return null;
  const invoice = await currentTermInvoice(sub, item, stripe, live);
  if (!invoice || invoice.status !== 'paid' || invoice.paid_out_of_band !== false ||
    !Number.isSafeInteger(invoice.amount_paid) || invoice.amount_paid <= 0 || invoice.amount_remaining !== 0) return null;
  const charge = invoice.charge;
  if (charge?.object !== 'charge' || charge.livemode !== live || charge.invoice !== invoice.id ||
    charge.customer !== sub.customer || charge.status !== 'succeeded' || charge.paid !== true ||
    charge.captured !== true || charge.amount_refunded !== 0 || typeof charge.disputed !== 'boolean') return null;
  if (charge.disputed) {
    if (!/^ch_[A-Za-z0-9]+$/.test(charge.id ?? '')) return null;
    const disputes = await stripe('disputes?charge=' + charge.id + '&limit=100');
    if (disputes.has_more !== false || !disputes.data?.length ||
      !disputes.data.every(row => row.charge === charge.id && row.livemode === live &&
        (row.status === 'won' || row.status === 'warning_closed'))) return null;
  }
  return new Date(end * 1000).toISOString();
}

export async function handleStripeWebhook(request, {createClient, env, fetchImpl = fetch, now = Date.now}) {
  const unavailable = () => json({error:'billing_unavailable'}, 503);
  if (!webhookEnabled(env)) return unavailable();
  const live = premiumMode(env) === 'live';
  const timestamp = Math.floor(now() / 1000);
  let event;
  try {
    event = signedEvent(await readBytes(request, 1024 * 1024), request.headers.get('stripe-signature'), env.STRIPE_WEBHOOK_SECRET, timestamp);
    if (event?.object !== 'event' || event.livemode !== live || !/^evt_[A-Za-z0-9]+$/.test(event.id ?? '') ||
      !Number.isSafeInteger(event.created) || event.created <= 0 || event.account || event.context ||
      typeof event.type !== 'string' || !event.data?.object ||
      (event.data.object.livemode !== undefined && event.data.object.livemode !== live)) throw Error('Invalid event');
  } catch { return json({error:'invalid_webhook'}, 400); }
  const received = () => json({received:true});
  if (!supported(event.type)) return received();
  if (event.api_version !== STRIPE_VERSION) return json({error:'webhook_version_mismatch'}, 400);
  try {
    const stripe = stripeClient(env, fetchImpl);
    const {id, hint} = await eventSubscription(event, stripe, live);
    if (!id) return received();
    if (!subscriptionPattern.test(id)) throw Error('Invalid subscription ID');
    const client = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {auth:authOptions});
    let binding = await findVersion(client, id, hint, live);
    if (!binding) {
      // Some invoice/charge events arrive before subscription.created and lack metadata.
      const discovery = await currentSubscription(stripe, id, live);
      if (!bindingPattern.test(discovery.metadata?.binding_id ?? '')) return received();
      binding = await findVersion(client, id, discovery.metadata.binding_id, live);
      if (!binding) return received();
    }
    // Read the binding version BEFORE retrieving Stripe so a concurrent worker cannot
    // commit an older snapshot over a newer one. A 40001 conflict requests redelivery.
    const sub = await currentSubscription(stripe, id, live);
    if (binding.version === 0 && !(await verifiedCheckout(stripe, sub, binding.bindingId, live))) {
      // Checkout can still be completing when the first subscription event arrives.
      return unavailable();
    }
    const validUntil = await eligiblePeriod(sub, binding.bindingId, binding.priceId, stripe, timestamp, live);
    const {data, error} = await client.rpc('rmg_reconcile_premium_subscription_v1', {
      p_binding_id:binding.bindingId, p_subscription_id:id, p_customer_id:sub.customer,
      p_event_id:event.id, p_event_created:event.created, p_expected_version:binding.version,
      p_active:Boolean(validUntil), p_valid_until:validUntil,
      p_terminal:['canceled','incomplete_expired'].includes(sub.status), p_live_mode:live,
    });
    if (error || typeof data !== 'boolean') return unavailable();
    return received();
  } catch { return unavailable(); }
}
