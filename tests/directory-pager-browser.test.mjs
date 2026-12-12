import assert from 'node:assert/strict';
import test from 'node:test';
import {chromium} from 'playwright-core';

const origin = process.env.TEST_BASE_URL;
assert.match(origin ?? '', /^http:\/\/127\.0\.0\.1:\d+$/);

test('turning directory pages moves focus and the viewport to the new results', {timeout: 90000}, async t => {
  const browser = await chromium.launch({executablePath: process.env.BROWSER_EXECUTABLE, headless: true});
  try {
    for (const width of [390, 1366]) {
      for (const path of ['/guides', '/washington']) await t.test(width + 'px ' + path, async () => {
        const context = await browser.newContext({viewport: {width, height: 840}, serviceWorkers: 'block'});
        try {
          await context.route('**/*', route => {
            const url = new URL(route.request().url());
            if (url.origin !== origin) return route.abort();
            if (url.pathname.startsWith('/api/')) return route.fulfill({json: {items: [], nextCursor: null, ids: []}});
            return route.continue();
          });
          const page = await context.newPage();
          await page.goto(origin + path);
          const first = page.locator('.guide-results a[href]').first();
          const original = await first.getAttribute('href');
          const previous = page.getByRole('button', {name: '← Previous', exact: true});
          const next = page.getByRole('button', {name: 'Next →', exact: true});
          assert.ok(await previous.isDisabled());
          for (const button of [next, previous]) {
            await button.click();
            await page.waitForFunction(() => {
              const link = document.querySelector('.guide-results a[href]');
              if (!link || link !== document.activeElement) return false;
              const bounds = link.getBoundingClientRect();
              return bounds.top >= -1 && bounds.top < window.innerHeight && bounds.bottom > 0;
            });
            const current = await first.getAttribute('href');
            if (button === next) assert.notEqual(current, original);
            else assert.equal(current, original);
          }
          assert.ok(await previous.isDisabled());
        } finally { await context.close(); }
      });
    }
  } finally { await browser.close(); }
});
