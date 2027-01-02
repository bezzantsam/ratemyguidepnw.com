import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
const read=p=>readFileSync(p,'utf8');
test('RMG homepage (patch 14, 46): default rating headline and search to /search, no promotion of the separate research product',()=>{
  const source=read('app/page.tsx');
  assert.match(source,/<h1>Rate your fishing guide\.<\/h1>/);
  assert.match(source,/action="\/search"/);
  assert.match(source,/>Search<\/button>/);
  assert.doesNotMatch(source,/>Find a guide<|action="\/write-review"/);
  assert.match(source,/placeholder="Guide name, river, town or fish"/);
  assert.match(source,/className=\{styles\.hidden\}>Guide name, river, town or fish<\/label>/);
  assert.doesNotMatch(source,/UnifiedSearch|next\/image|columbia-gorge|Find your guide|Claim your guide listing|href=\{?["']\/for-guides|How was your trip/);
  assert.doesNotMatch(source,/href=["']\/intel|home-intel-feature|Buoy 10 Chinook Intel/);
  assert.doesNotMatch(source,/Review submissions are not open yet|reviewsOpen|closed &&/);
  assert.match(source,/homeConciergeAvailable\(process\.env\) \? \(/);
});
test('About uses the approved review-first copy without research promotion',()=>{
  const source=read('app/about/page.tsx');
  assert.match(source,/Rate Your Guide helps anglers find fishing guides, read reviews, and share their experiences\. Our goal is to make choosing a fishing guide easier and more transparent\./);
  assert.doesNotMatch(source,/Chinook|Chrome|Real trips\. Real talk\./i);
});
test('main navigation prioritizes reviews and keeps research out of the directory',()=>{
  const source=read('app/layout.tsx');
  // Patch 52: no separate "Write a Review" page or link; rating starts from the home search or a profile.
  assert.doesNotMatch(source,/write-review|Write a Review/i);
  assert.doesNotMatch(source,/Find your guide|>Oregon and Washington</);
  assert.match(source,/href="\/states">Browse by state/);
  assert.doesNotMatch(source,/footer-finder|Oregon and Washington guide (search|directory)/);
  assert.doesNotMatch(source,/href="\/(?:explore|saved)"/);
  assert.match(source,/href="\/about"/);
  assert.doesNotMatch(source,/Dock Talk|About the Listings|Real Trips\. Real Talk/);
  assert.doesNotMatch(source,/href=["']\/intel|Chinook fishing intel/);
  assert.match(source,/Reviews and profile claims are currently unavailable/);
});
test('the shared layout keeps private and unlisted pages out of the index by default',()=>{
  assert.match(read('app/layout.tsx'),/robots: \{ index: false, follow: false \}/);
});
// 2026-12-20: main is listed too. Production is released from a reviewed package (package_release.py), which bakes
// in the launch flags; a build Vercel starts by itself from a push to main has none of them and must never go live.
test('automatic deployments are disabled for main and the listed work branches, and nothing else',()=>{
  const config=JSON.parse(read('vercel.json'));
  assert.deepEqual(config.git.deploymentEnabled,{
    main:false,
    'codex/directory-identity-copy-fix':false,
    'coordinator/rmg-launch-prep':false,
    'codex/beta-completion':false,
    'codex/rmg-mobile-css-08':false,
    'codex/rmg-guide-search-corrections-20261117':false,
  });
});
test('every response carries the security headers',async()=>{
  const {default:config}=await import('../next.config.ts');
  const rules=await config.headers();
  assert.equal(rules[0].source,'/:path*');
  const headers=Object.fromEntries(rules[0].headers.map(({key,value})=>[key,value]));
  assert.deepEqual(headers,{
    'X-Content-Type-Options':'nosniff',
    'Referrer-Policy':'strict-origin-when-cross-origin',
    'X-Frame-Options':'DENY',
    'Permissions-Policy':'camera=(), microphone=(), geolocation=(), payment=()',
    'Content-Security-Policy':"frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'",
  });
  // These rules win over a route's own header, so the booking link's stricter value is the last rule.
  assert.deepEqual(rules.slice(1),[{source:'/api/guide-premium/booking',headers:[{key:'Referrer-Policy',value:'no-referrer'}]}]);
  assert.match(read('lib/premium-booking/handler.mjs'),/'Referrer-Policy':'no-referrer'/);
  // The copy and share buttons need these two, so the policy must never switch them off.
  assert.doesNotMatch(headers['Permissions-Policy'],/clipboard|web-share/);
});
// The headers above refuse these outright, so code that starts to use one has to change the policy in the same commit.
test('no page uses what the security headers refuse',()=>{
  const files=dir=>readdirSync(dir,{withFileTypes:true}).flatMap(entry=>entry.isDirectory()?files(dir+'/'+entry.name):/\.(?:tsx?|mjs)$/.test(entry.name)?[dir+'/'+entry.name]:[]);
  for(const file of ['app','components','lib'].flatMap(files)){
    const source=read(file);
    assert.doesNotMatch(source,/<(?:iframe|object|embed|base)[\s>]/,file);
    assert.doesNotMatch(source,/navigator\.(?:geolocation|mediaDevices)|PaymentRequest\(/,file);
    assert.doesNotMatch(source,/<form\b[^>]*\baction=["'{`]+(?:https?:|mailto:|\/\/)/,file+': forms post to this site only');
  }
});
