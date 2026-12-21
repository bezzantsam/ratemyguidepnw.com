import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright-core';

test('two filtered search cards fit at 390 by 844', async () => {
  const origin = process.env.TEST_BASE_URL;
  assert.match(origin ?? '', /^http:\/\/127\.0\.0\.1:\d+$/);
  const browser = await chromium.launch({executablePath: process.env.BROWSER_EXECUTABLE, headless: true});
  try {
    const page = await browser.newPage({viewport: {width: 390, height: 844}, serviceWorkers: 'block'});
    await page.route('**/*', route => {
      const request = route.request();
      return new URL(request.url()).origin === origin && request.method() === 'GET' ? route.continue() : route.abort();
    });
    await page.goto(origin + '/search?scope=pacific-northwest&species=steelhead');
    await page.evaluate(() => document.fonts.ready.then(() => true));
    const cards = page.locator('.scoped-results > .scoped-card');
    for (const index of [0, 1]) {
      const box = await cards.nth(index).boundingBox();
      assert.ok(box && box.height > 0 && box.y >= 0 && box.y + box.height <= 844, JSON.stringify(box));
    }
  } finally {
    await browser.close();
  }
});
