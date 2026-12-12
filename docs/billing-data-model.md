# Billing, analytics, and research schema

Applied to Supabase project `kdzwyjizvskyonjrrogt` on 2026-11-01 as migration `billing_history_analytics_and_research_consent`.

## Billing architecture
- `billing_plans`: plan catalog. The original $29/month proposal was never activated.
- `plan_price_history`: effective-dated historical rates.
- `guide_subscriptions`: Stripe/manual subscription status, renewal date, billing period, amount, and cancellation.
- `billing_events`: provider event IDs for idempotency, invoice references, state transitions, amounts and timestamps.
- No active subscription, payment processing, Stripe webhook, or charges have been activated. Payment status must be reconciled against signed provider events.

## Guide Premium

The approved founding captain rate is $19.99 USD per verified guide listing per year. Checkout reads the annual Stripe price configured for its environment. An owner’s pending checkout and later renewals keep the price originally assigned to that listing.

A visitor can use a Premium guide’s **Book a trip** and **Guide website** links. The approved owner manages each destination independently. When both point to the same page, the profile shows one booking button. Clicking either link checks the guide’s current eligibility again. A free profile can accept reviews, and imported operator URLs stay private.

A verified Premium guide can post, edit and remove one attributed reply per published review on their listing. A reply also appears on the shared review page. The original review and its rating remain under the reviewer’s control.

Species and equipment searches place eligible paid guides first and label them **Sponsored**. All selected filters still need to match, including equipment on the same outing. Direct guide or business name searches keep their ordinary order.

### Sandbox operation

The pilot runs on development and preview hosts using Stripe test mode. Public production billing requires a separately configured live release. Install the existing version-bound Washington claims and verified guide photo ownership resolver in the isolated database first. Apply the files in `supabase/review-candidates` in this order.

1. `premium-booking-v1.sql` creates private verified claim bindings, pinned prices and signed event receipts.
2. `premium-guide-website-v1.sql` adds the independently editable guide website.
3. `premium-guide-review-replies-v1.sql` adds owner replies and their separate switch.
4. `premium-search-placements-v1.sql` adds the anonymous eligibility lookup and its separate switch.
5. `premium-owner-capabilities-v1.sql` tells an authenticated owner which of those benefits are available on their listing.
6. `premium-review-reply-payment-mode-v1.sql` keeps test and live guide replies separate. Historical replies with exactly one matching subscribed mode retain that mode. Ambiguous or unmatched rows remain private with `live_mode IS NULL`.

Database switches begin closed. Use `live_mode=false` for isolated test bindings. An active paid term, the current verified claim and its exact source listing are required on each public read. Refunds, charge disputes, revoked claims and expired terms can withdraw all three benefits. Enabling a client control or returning from checkout does not confer access.

Configure the isolated preview’s `NEXT_PUBLIC_SITE_URL`, Supabase server credentials, `STRIPE_SECRET_KEY` (sandbox), `STRIPE_PREMIUM_ANNUAL_PRICE_ID` and `STRIPE_WEBHOOK_SECRET`. Set the Stripe snapshot endpoint to `/api/guide-premium/webhook` with version `2024-06-20`. Enable the webhook before opening checkout. Keep `RMG_PREMIUM_WEBHOOK_ENABLED` enabled during a sales pause so Stripe can deliver cancellations, refunds and renewals independently of the purchase screen. The purchase flow also checks `RMG_PREMIUM_BOOKING_ENABLED` and `RMG_PREMIUM_BILLING_ENABLED`. Placements use `RMG_PREMIUM_SEARCH_ENABLED`. Replies use `RMG_LAUNCH_ENABLED` and `NEXT_PUBLIC_RMG_PREMIUM_REPLIES_ENABLED`.

Enable period-end cancellation in the sandbox customer portal. Set `STRIPE_TEST_BILLING_PORTAL_LOGIN_URL` to the sandbox portal login link to expose the Billing link in the footer. Stripe selects the most recent active customer when multiple customer records use the same email. An operator may need to help a former owner access an older listing’s subscription. [Stripe customer portal](https://docs.stripe.com/customer-management/activate-no-code-customer-portal)

### Stripe merchant onboarding

Live checkout requires `RMG_PREMIUM_STRIPE_MODE=live` on the Vercel production deployment for `https://rateyourguide.com` and its production Supabase project `https://kdzwyjizvskyonjrrogt.supabase.co`. Preview and development use test mode and an isolated database. Confirm the production Premium control has `live_mode=true` before opening paid features.

Perform these steps in the Stripe account and mode intended for the deployment.

1. In the Dashboard, verify that the account can accept card charges. Finish any account verification Stripe requests. [Stripe account fields](https://docs.stripe.com/api/accounts/object)
2. Select the Guide Premium product and its approved active, fixed USD price for one licensed unit per year. Set `STRIPE_PREMIUM_ANNUAL_PRICE_ID` to that price ID. The preflight checks the founding rate of 1999 US cents. If an operator also supplies `STRIPE_PREMIUM_EXPECTED_ANNUAL_CENTS`, it must match that rate. [Stripe prices](https://docs.stripe.com/api/prices/object)
3. In Workbench, add a snapshot destination for events from **Your account**. Use the deployment's HTTPS `NEXT_PUBLIC_SITE_URL` origin followed by `/api/guide-premium/webhook`. Run `node scripts/premium-stripe-preflight.mjs --help` to display the handler's pinned API version and event names. Store that endpoint's signing secret privately as `STRIPE_WEBHOOK_SECRET`. [Stripe webhook setup](https://docs.stripe.com/webhooks)
4. Open the default customer portal configuration. Enable **Cancel subscriptions** and select **At the end of the billing period**. Guide Premium's authenticated portal sessions use this configuration. [Stripe portal configuration](https://docs.stripe.com/api/customer_portal/configurations/object)
5. Run `node scripts/premium-stripe-preflight.mjs` with the private settings above and a matching `STRIPE_SECRET_KEY`. Set `RMG_PREMIUM_STRIPE_MODE` to `test` (default) or `live`. For a local audit, a restricted read key for the account, products, prices, webhook endpoints and portal configurations also works. [Stripe API keys](https://docs.stripe.com/keys)

The command uses GET requests and exits with status 0 when every configuration check passes. It prints check names and corrections. The signing-secret check validates its format. Confirm the pairing, route reachability and response in Workbench's delivery history after a signed sandbox event. Stripe returns the endpoint secret through its API only at creation. [Stripe webhook endpoint fields](https://docs.stripe.com/api/webhook_endpoints/object)

Store the API key, price ID and webhook secret in the deployment's private environment. A restricted runtime key needs read access to prices, subscriptions, Checkout sessions, invoices, charges and disputes, plus permission to create Checkout and customer portal sessions. The optional production portal login link uses `STRIPE_LIVE_BILLING_PORTAL_LOGIN_URL`. Leave the webhook running during a sales pause so existing cancellations and renewals still reach the app.


## Analytics
- `analytics_events`: privacy-minimized guide/product interactions, 90-day default expiry. Event instrumentation and automatic retention cleanup are still TODO.
- `guide_research_snapshots`: aggregated guide quality trends and source/region/species information by month. Aggregation jobs are TODO.
- `reviewer_research_preferences`: opt-in research and separate opt-in model-training permission with withdraw fields. No research/model-training data pipeline exists.
- Sensitive financial records, analytics events, and research snapshots are RLS-protected with no client-visible policies. Admin/server access should remain server-side only.
- Neither raw email nor IP addresses nor reviewer identities should enter the analytics/research tables. Private user IDs in `reviews` are for abuse prevention, not public display.

## Authentication and review uniqueness
Migration `prevent_duplicate_reviews_per_captain` applies a unique index on `(guide_id, author_id)`; users cannot create multiple reviews of one guide by changing the trip month. Account farming requires additional fraud controls (rate limits, email verification, review moderation, incident process). Google login also requires enabling the Google OAuth provider in Supabase and configuring Google OAuth credentials; UI code alone cannot activate it.
