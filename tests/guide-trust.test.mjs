import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(path,'utf8');

test('both state profile pages display source-aware trust labels', () => {
  const or = read('app/guides/[slug]/page.tsx');
  const wa = read('app/washington/[id]/page.tsx');
  const component = read('components/GuideTrustPanel.tsx');
  assert.match(or, /Source: Oregon guide registry export. Current license status unconfirmed/);
  assert.match(wa, /GuideTrustPanel jurisdiction="Washington"/);
  assert.match(or, /Status in the historical export: <strong>\{guide\.sourceStatus\}/);
  assert.match(wa, /sourceLabel=\{g\.source\}/);
  assert.match(component, /Listed in imported source/);
  assert.match(component, /Not live-verified/);
  assert.match(component, /Trip proof not certified/);
  assert.match(component, /Source label/);
  assert.match(component, /historical file value/);
});

test('no unsupported license, USCG or verified-trip icon is published', () => {
  const component = read('components/GuideTrustPanel.tsx');
  const policy = read('app/guides/verification/page.tsx');
  assert.doesNotMatch(component, /credential verified|license verified|verified trip badge/i);
  assert.match(component, /We have not established/);
  assert.match(component, /USCG credential/);
  assert.match(component, /Trip proof not certified/);
  assert.match(component, /account name and email stay private/);
  assert.match(policy, /A moderator can keep or remove a reported review/);
  assert.match(policy, /We do not currently display a live-verified license/);
  assert.match(policy, /private confirmation of a completed trip/);
  assert.match(policy, /A .*Verified trip.* badge must not appear/);
});

test('search list labels do not imply account claiming or review counts', () => {
  const paths=[
    'components/UnifiedSearch.tsx',
    'components/RegistryGuideCard.tsx',
  ];
  for (const path of paths) {
    const code = read(path);
    assert.doesNotMatch(code, />Unclaimed</);
    assert.doesNotMatch(code, /No reviews yet/);
    assert.match(code, /Reviews unavailable/);
  }
  const results=read('components/UnifiedSearch.tsx');
  assert.doesNotMatch(results,/Imported source listing|Review data unavailable|Imported registration zones|Imported directory areas|Advertised waters \(source-linked\)/);
  assert.doesNotMatch(results,/Areas in the Oregon registry|Listed areas|Current credentials not independently checked| \(method\)| \(operator team\)/);
  assert.match(read('app/guides/page.tsx'),/href="\/guides\/verification"/);
  const washington=read('components/WashingtonSearch.tsx');
  assert.match(washington,/href=\{guide.href\}/);
  assert.doesNotMatch(washington,/Reviews unavailable|Review data unavailable|No reviews yet|>Unclaimed</);
});

test('guide profiles preserve trust panels and guard review access', () => {
  for (const path of ['app/guides/[slug]/page.tsx','app/washington/[id]/page.tsx']) {
    const code=read(path);
    if (path.startsWith('app/guides/')) {
      assert.match(code, /disabled aria-describedby="guide-write-status"/);
      assert.match(code, /href="\/guides\/verification"/);
      assert.doesNotMatch(code, /<(CaptainMedia|CaptainDetails|CaptainReviews)\b/);
    } else {
      assert.match(code, /<WashingtonReviewStatus/);
      assert.match(code, /<GuideTrustPanel/);
    }
    assert.doesNotMatch(code, /<strong>No reviews yet<\/strong>/);
  }
  const review=read('components/CaptainReviews.tsx');
  // This read-only release does not load any database review rows, including Washington.
  assert.match(review, /Review data is unavailable/);
  assert.match(review, /Review submissions are not currently available/);
  assert.doesNotMatch(review, /createClient|\.from\(|\.rpc\(/);
});

test('explanation provides neutral distinctions and accessible source disclosure', () => {
  const code=read('app/guides/verification/page.tsx');
  assert.match(code, /export const metadata/);
  assert.match(code, /Listing does not establish/);
  assert.match(code, /Current registration and USCG credentials/);
  assert.match(code, /Claimed guide profile/);
  assert.match(code, /Published angler review/);
  assert.match(code, /Independently verified trip/);
  assert.match(code, /guide directory/);
  assert.match(code, /<main className="guide-verification-page"/);
  const css=read('app/globals.css');
  assert.match(css, /trust-evidence-grid/);
  assert.match(css, /max-width:830px/);
  assert.match(css, /focus-visible/);
});
