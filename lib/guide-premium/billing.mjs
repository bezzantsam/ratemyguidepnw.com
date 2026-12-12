import {premiumMode} from './deployment.mjs';
import {FOUNDING_PREMIUM_OFFER as offer} from './founding-offer.mjs';
import {matchesFoundingPrice, authOptions, billingEnabled, billingSiteOrigin, bindingPattern, customerPattern, json, portalEnabled, pricePattern, readBytes, stripeClient} from './stripe.mjs';

class PinnedPriceConflict extends Error {}

export function hostedUrl(session, host, live) {
  const url = new URL(session.url);
  if (session.livemode !== live || url.origin !== 'https://' + host || url.username || url.password) {
    throw Error('Invalid hosted session');
  }
  return json({url:url.href});
}

// Stripe cannot filter sessions by client_reference_id. An expired attempt can be
// replaced only after checking its full creation window, including paginated results.
// A completed session with a delayed webhook still owns this attempt.
export async function outstandingCheckout(stripe, bindingId, expiresAt, live) {
  const query = new URLSearchParams({
    'created[gte]':String(expiresAt - 23 * 3600 - 300), 'created[lte]':String(expiresAt + 300), limit:'100',
  });
  for (let page = 0; page < 5; page++) {
    const sessions = await stripe('checkout/sessions?' + query);
    if (!Array.isArray(sessions.data) || typeof sessions.has_more !== 'boolean') throw Error('Invalid session list');
    for (const session of sessions.data) {
      if (session.object !== 'checkout.session' || session.livemode !== live) throw Error('Unexpected session');
      if (session.client_reference_id === bindingId && session.status !== 'expired') return session;
    }
    if (!sessions.has_more) return null;
    const cursor = sessions.data.at(-1)?.id;
    if (!(live ? /^cs_live_[A-Za-z0-9]+$/ : /^cs_test_[A-Za-z0-9]+$/).test(cursor ?? '')) throw Error('Invalid session cursor');
    query.set('starting_after', cursor);
  }
  throw Error('Checkout history window incomplete');
}

async function foundingPrice(stripe, id, live) {
  const price = await stripe('prices/' + id + '?expand[]=currency_options');
  return matchesFoundingPrice(price, id, live) ? price : null;
}

// The database serializes the first server-authorized price per attempt. A worker
// racing a price change must use the winning pin for Stripe's idempotent request.
async function checkoutPrice(stripe, service, binding, actorId, configuredPrice, live) {
  const candidate = binding.priceId ?? configuredPrice;
  if (!pricePattern.test(candidate)) return null;
  const price = await foundingPrice(stripe, candidate, live);
  if (!price && binding.priceId != null) throw new PinnedPriceConflict();
  if (!price || (binding.priceId == null && price.active !== true)) return null;
  const pin = await service.rpc('rmg_pin_premium_price_v1', {
    p_binding_id:binding.bindingId, p_actor_id:actorId, p_price_id:candidate, p_live_mode:live,
  });
  if (pin.error || !pricePattern.test(pin.data ?? '')) return null;
  if (pin.data !== candidate && !(await foundingPrice(stripe, pin.data, live))) throw new PinnedPriceConflict();
  return pin.data;
}

export async function handleBilling(request, {createClient, env, pilotEnabled, resolveSource, fetchImpl = fetch}) {
  const unavailable = () => json({error:'billing_unavailable'}, 503);
  if (!portalEnabled(env, pilotEnabled)) return unavailable();
  const live = premiumMode(env) === 'live';
  if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') return json({error:'json_required'}, 415);
  const token = request.headers.get('authorization')?.match(/^Bearer ([^\s]+)$/i)?.[1];
  if (!token) return json({error:'sign_in_required'}, 401);
  let input;
  try { input = JSON.parse((await readBytes(request, 4096)).toString('utf8')); }
  catch { return json({error:'invalid_input'}, 400); }
  if (!input || typeof input !== 'object' || Object.keys(input).length !== 3 ||
    !['checkout','portal'].includes(input.action) || !['OR','WA','US'].includes(input.jurisdiction) ||
    typeof input.sourceId !== 'string') return json({error:'invalid_input'}, 400);
  if (input.action === 'checkout' && !billingEnabled(env, pilotEnabled)) return unavailable();
  try {
    const source = resolveSource(input.jurisdiction, input.sourceId);
    if (!source) return json({error:'forbidden'}, 403);
    const returnUrl = new URL('/claim/' + encodeURIComponent(input.sourceId), billingSiteOrigin(env)).href;
    const publicKey = env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    const client = createClient(env.NEXT_PUBLIC_SUPABASE_URL, publicKey, {
      auth:authOptions, global:{headers:{Authorization:'Bearer ' + token}},
    });
    const session = await client.auth.getUser(token);
    if (session.error && (!session.error.status || session.error.status >= 500)) return unavailable();
    const user = session.data?.user;
    if (session.error || !user?.email_confirmed_at || !bindingPattern.test(user.id ?? '') || user.is_anonymous) return json({error:'sign_in_required'}, 401);
    const ownerBinding = () => client.rpc('rmg_premium_owner_v1', {
      p_action:input.action, p_jurisdiction:input.jurisdiction, p_source_id:source,
    });
    let {data, error} = await ownerBinding();
    if (error?.code === '42501' || error?.code === 'P0002') return json({error:'forbidden'}, 403);
    if (error?.code === '23505') return json({error:'billing_conflict'}, 409);
    if (error || data?.liveMode !== live) return unavailable();
    const stripe = stripeClient(env, fetchImpl);
    if (input.action === 'portal') {
      if (!customerPattern.test(data.customerId ?? '')) return unavailable();
      const portal = await stripe('billing_portal/sessions', {customer:data.customerId, return_url:returnUrl});
      if (portal.customer !== data.customerId) return unavailable();
      return hostedUrl(portal, 'billing.stripe.com', live);
    }
    let expiresAt = Math.floor(Date.parse(data.expiresAt) / 1000);
    if (!bindingPattern.test(data.bindingId ?? '') || !Number.isSafeInteger(expiresAt)) return unavailable();
    const service = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {auth:authOptions});
    if (expiresAt <= Date.now() / 1000) {
      if (await outstandingCheckout(stripe, data.bindingId, expiresAt, live)) return json({error:'billing_conflict'}, 409);
      const retired = await service.rpc('rmg_expire_premium_checkout_v1', {p_binding_id:data.bindingId, p_live_mode:live});
      if (retired.error) return unavailable();
      if (retired.data !== true) return json({error:'billing_conflict'}, 409);
      const renewed = await ownerBinding();
      if (renewed.error?.code === '42501') return json({error:'forbidden'}, 403);
      if (renewed.error?.code === '23505') return json({error:'billing_conflict'}, 409);
      if (renewed.error || renewed.data?.liveMode !== live || !bindingPattern.test(renewed.data.bindingId ?? '') ||
        renewed.data.bindingId === data.bindingId) return unavailable();
      data = renewed.data;
      expiresAt = Math.floor(Date.parse(data.expiresAt) / 1000);
      if (!Number.isSafeInteger(expiresAt) || expiresAt <= Date.now() / 1000) return unavailable();
    }
    const priceId = await checkoutPrice(stripe, service, data, user.id, env.STRIPE_PREMIUM_ANNUAL_PRICE_ID, live);
    if (!priceId) return unavailable();
    const fields = {
      mode:'subscription', 'line_items[0][price]':priceId, 'line_items[0][quantity]':'1',
      'payment_method_types[0]':'card', client_reference_id:data.bindingId,
      'subscription_data[metadata][binding_id]':data.bindingId,
      success_url:returnUrl + '/checkout-return?premium=return', cancel_url:returnUrl + '/checkout-return?premium=cancelled', expires_at:String(expiresAt),
    };
    const idempotencyKey = 'rmg-premium-annual-' + data.bindingId;
    let checkout;
    try {
      checkout = await stripe('checkout/sessions', {...fields, currency:offer.currency,
        'adaptive_pricing[enabled]':'false'}, idempotencyKey);
    } catch (error) {
      // Older open sessions have different request parameters. Recover the exact
      // original via reads; never issue another write with historical terms.
      if (error.cause !== 'checkout_idempotency_error') throw error;
      const prior = await outstandingCheckout(stripe, data.bindingId, expiresAt, live);
      const sessionId = live ? /^cs_live_[A-Za-z0-9]+$/ : /^cs_test_[A-Za-z0-9]+$/;
      if (!prior || prior.status !== 'open' || !sessionId.test(prior.id)) return json({error:'billing_conflict'}, 409);
      checkout = await stripe('checkout/sessions/' + prior.id + '?expand[]=line_items');
      const lines = checkout.line_items;
      if (checkout.id !== prior.id || lines?.has_more !== false || lines.data?.length !== 1 ||
        lines.data[0].price?.id !== priceId || lines.data[0].quantity !== 1) return unavailable();
    }
    if (checkout.mode !== 'subscription' || checkout.status !== 'open' || checkout.client_reference_id !== data.bindingId ||
      checkout.currency !== offer.currency || checkout.amount_total !== offer.unitAmount ||
      checkout.amount_subtotal !== offer.unitAmount) return unavailable();
    return hostedUrl(checkout, 'checkout.stripe.com', live);
  } catch (error) {
    if (error instanceof PinnedPriceConflict) return json({error:'billing_conflict'}, 409);
    return unavailable();
  }
}
