// Public Guide Premium marketing is retired so it cannot sit beside Website Starter pricing.
// Owner checkout, billing portal, webhook, and entitlement code stay in place.
// Run from the repository root: node --test tests/legacy-premium-marketing.test.mjs
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';

const read = path => readFileSync(path, 'utf8');

test('public pages and claim entry points no longer market Founding Captain or $19.99', () => {
  const publicFiles = [
    'app/for-guides/page.tsx',
    'app/guides/[slug]/page.tsx',
    'app/washington/[id]/page.tsx',
    'lib/national-profiles/render.tsx',
    'lib/guide-finder/site-knowledge.ts',
    'app/layout.tsx',
  ];
  for (const file of publicFiles) {
    assert.doesNotMatch(read(file), /Founding Captain|\$19\.99|founding-captain|FOUNDING_PREMIUM_OFFER/, file);
  }
  assert.doesNotMatch(read('app/for-guides/page.tsx'), /FoundingCaptainOffer|premiumProfileControls|checkoutEnabled/);
  assert.match(read('app/for-guides/page.tsx'), /Need a website\? \$\{Math\.min\(\.\.\.OPEN_WEBSITE_PLANS\.map\(plan=>plan\.monthly\)\)\} a month/);
  assert.match(read('app/for-guides/page.tsx'), /Manage your billing/);
});

test('legacy Guide Premium webhook, billing, and owner editor stay wired', () => {
  assert.match(read('app/api/guide-premium/webhook/route.ts'), /handleStripeWebhook/);
  assert.match(read('app/api/guide-premium/billing/route.ts'), /handleBilling/);
  assert.match(read('components/launch/PremiumBooking.tsx'), /Start Premium checkout/);
  assert.match(read('lib/guide-premium/founding-offer.mjs'), /unitAmount = 1999/);
  assert.match(read('app/terms/page.tsx'), /Existing Guide Premium subscriptions/);
});
