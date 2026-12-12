import {pathToFileURL} from 'node:url';
import {FOUNDING_PREMIUM_OFFER} from '../lib/guide-premium/founding-offer.mjs';
import {billingSiteOrigin, matchesFoundingPrice, pricePattern, stripeClient, STRIPE_VERSION} from '../lib/guide-premium/stripe.mjs';
import {STRIPE_WEBHOOK_EVENTS} from '../lib/guide-premium/webhook.mjs';

async function inspect(label, read) {
  try {
    const problem = await read();
    return {label, ok: !problem, message: problem || 'OK'};
  } catch {
    // Provider error bodies and exceptions can contain private merchant data.
    return {label, ok: false, message: 'Could not read the Stripe resource. Check access and retry.'};
  }
}

async function checkWebhooks(stripe, expectedUrl, live) {
  const matches = [];
  const query = new URLSearchParams({limit: '100'});
  const cursors = new Set();
  for (;;) {
    const page = await stripe('webhook_endpoints?' + query);
    if (page?.object !== 'list' || !Array.isArray(page.data) || typeof page.has_more !== 'boolean') {
      throw Error('Invalid webhook list');
    }
    matches.push(...page.data.filter(endpoint => endpoint.object === 'webhook_endpoint' &&
      endpoint.status === 'enabled' && endpoint.url === expectedUrl && endpoint.livemode === live));
    if (!page.has_more) break;
    const cursor = page.data.at(-1)?.id;
    if (!/^we_[A-Za-z0-9]+$/.test(cursor ?? '') || cursors.has(cursor)) throw Error('Invalid webhook cursor');
    cursors.add(cursor);
    query.set('starting_after', cursor);
  }
  if (!matches.length) return 'Enable a webhook endpoint at the exact Guide Premium webhook URL in this mode.';
  if (matches.length > 1) return 'Multiple enabled endpoints target the same URL and have separate signing secrets.';
  const endpoint = matches[0];
  if (endpoint.api_version !== STRIPE_VERSION) return 'Pin snapshot events to Stripe API version ' + STRIPE_VERSION + '.';
  if (!Array.isArray(endpoint.enabled_events)) throw Error('Invalid webhook event list');
  // Stripe's catch-all includes every event this handler accepts at its pinned version.
  const missing = STRIPE_WEBHOOK_EVENTS.filter(type =>
    !endpoint.enabled_events.includes('*') && !endpoint.enabled_events.includes(type));
  if (missing.length) return 'Enable these webhook events: ' + missing.join(', ');
}

export async function checkMerchant(env, fetchImpl = fetch) {
  const mode = env.RMG_PREMIUM_STRIPE_MODE ?? 'test';
  const live = mode === 'live';
  const keyMode = /^(?:sk|rk)_(test|live)_[A-Za-z0-9]+$/.exec(env.STRIPE_SECRET_KEY ?? '')?.[1];
  if (!['test', 'live'].includes(mode) || keyMode !== mode) {
    return [{label: 'Stripe mode', ok: false, message: 'Set RMG_PREMIUM_STRIPE_MODE and a matching STRIPE_SECRET_KEY. The default mode is test.'}];
  }
  const stripe = stripeClient(env, fetchImpl);
  const origin = billingSiteOrigin(env);
  const priceId = env.STRIPE_PREMIUM_ANNUAL_PRICE_ID;
  const {unitAmount} = FOUNDING_PREMIUM_OFFER;
  const operatorAmount = env.STRIPE_PREMIUM_EXPECTED_ANNUAL_CENTS;

  return Promise.all([
    inspect('Merchant charges', async () => {
      const account = await stripe('account');
      if (account.object !== 'account' || account.charges_enabled !== true) return 'Enable charges on the Stripe account.';
      if (account.capabilities?.card_payments != null && account.capabilities.card_payments !== 'active') {
        return 'Activate the card payments capability on the Stripe account.';
      }
    }),
    inspect('Annual price', async () => {
      if (!pricePattern.test(priceId ?? '') || (operatorAmount !== undefined && operatorAmount !== String(unitAmount))) {
        return 'Use the founding captain annual Price ID. Any expected amount must match the approved founding rate.';
      }
      const price = await stripe('prices/' + priceId + '?expand[]=product&expand[]=currency_options');
      if (price.object !== 'price' || price.id !== priceId || price.active !== true || price.livemode !== live ||
          price.product?.object !== 'product' || price.product.active !== true || price.product.livemode !== live) {
        return 'Use an active price and product in the selected Stripe mode.';
      }
      if (!matchesFoundingPrice(price, priceId, live)) {
        return 'Use the approved fixed USD amount, billed per unit once per year.';
      }
    }),
    inspect('Webhook endpoint', async () => {
      if (!origin?.startsWith('https://')) return 'Set NEXT_PUBLIC_SITE_URL to the HTTPS origin that receives Stripe deliveries.';
      return checkWebhooks(stripe, origin + '/api/guide-premium/webhook', live);
    }),
    inspect('Webhook signing secret format', () => {
      if (!/^whsec_[A-Za-z0-9]+$/.test(env.STRIPE_WEBHOOK_SECRET ?? '')) {
        return 'Set STRIPE_WEBHOOK_SECRET from this endpoint in the selected mode.';
      }
    }),
    inspect('Customer portal', async () => {
      const page = await stripe('billing_portal/configurations?is_default=true&limit=2');
      const config = page?.data?.[0];
      if (page?.object !== 'list' || page.has_more !== false || page.data?.length !== 1 ||
          config?.object !== 'billing_portal.configuration' || config.is_default !== true || config.active !== true ||
          config.livemode !== live) return 'Activate the default customer portal configuration in the selected Stripe mode.';
      const cancel = config.features?.subscription_cancel;
      if (cancel?.enabled !== true || cancel.mode !== 'at_period_end') {
        return 'Enable subscription cancellation at the end of the current period in the default customer portal.';
      }
    }),
  ]);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--help') {
    console.log('Usage: node scripts/premium-stripe-preflight.mjs [--help]');
    console.log('Reads Stripe merchant settings. See docs/billing-data-model.md for configuration.');
    console.log('Snapshot API version ' + STRIPE_VERSION + '\n' + STRIPE_WEBHOOK_EVENTS.join('\n'));
  } else if (args.length) {
    console.error('Unknown option. Use --help for usage.');
    process.exitCode = 2;
  } else {
    const checks = await checkMerchant(process.env);
    for (const {label, ok, message} of checks) console.log((ok ? 'PASS ' : 'FAIL ') + label + ' — ' + message);
    process.exitCode = checks.every(check => check.ok) ? 0 : 1;
  }
}
