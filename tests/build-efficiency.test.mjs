import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

test('all three large guide and claim directories are built on demand', () => {
  const paths = [
    'app/guides/[slug]/page.tsx',
    'app/washington/[id]/page.tsx',
    'app/claim/[id]/page.tsx',
  ];
  for (const path of paths) {
    const code = readFileSync(path,'utf8');
    assert.match(code,/generateStaticParams\(\)\s*\{\s*return \[\] as/);
    assert.match(code,/export const revalidate = 600/);
    assert.doesNotMatch(code, /generateStaticParams\(\)\s*\{\s*return \w+\.map\(/);
  }
});

test('public review pages use one fresh anonymous feed read outside the shared layout', () => {
  const code = readFileSync('lib/dock-talk.ts','utf8');
  assert.match(code,/rpc\('rmg_dock_talk_reviews_v1'/);
  assert.match(code,/persistSession: false/);
  assert.match(code,/cache: 'no-store'/);
  assert.doesNotMatch(code,/service_role|CHROME_AI_FORECAST_DATABASE_URL/);
  assert.doesNotMatch(readFileSync('app/layout.tsx','utf8'),/getPublishedDockReviews/);
});

test('the layout defaults to noindex and does not expose private Chrome-AI data', () => {
  const code=readFileSync('app/layout.tsx','utf8');
  assert.match(code,/robots: \{ index: false, follow: false \}/);
  assert.doesNotMatch(code,/DockTalkTicker/);
  assert.doesNotMatch(code,/href="\/write-review"|Write a Review/); // patch 52
  assert.doesNotMatch(code,/Chinook Intel|href=["']\/intel/);
  assert.doesNotMatch(code,/service_role|CHROME_AI_FORECAST_DATABASE_URL/);
});
