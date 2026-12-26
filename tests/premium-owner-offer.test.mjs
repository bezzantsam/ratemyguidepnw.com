import {GUIDE_SITE_DEMO_URL, OPEN_WEBSITE_PLANS} from '../lib/website-plans/plans.mjs';
import * as foundingOffer from '../lib/guide-premium/founding-offer.mjs';
import * as deployment from '../lib/guide-premium/deployment.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import ts from 'typescript';
import * as stripe from '../lib/guide-premium/stripe.mjs';
import * as model from '../lib/premium-booking/model.mjs';

const require = createRequire(import.meta.url);
function compile(path, deps={}, globals={}) {
  const source=ts.transpileModule(readFileSync(path,'utf8'),{compilerOptions:{
    module:ts.ModuleKind.CommonJS, target:ts.ScriptTarget.ES2020, jsx:ts.JsxEmit.ReactJSX
  }}).outputText;
  const exports={};
  vm.runInNewContext(source,{exports,require:name=>deps[name]??require(name),...globals});
  return exports;
}
const flags=compile('lib/guide-premium/flags.ts',{'./deployment.mjs':deployment});
const {premiumProfileControls:controls}=compile('lib/guide-premium/profile-controls.ts',{'./flags':flags,'./stripe.mjs':stripe});
const env={
  RMG_CLAIMS_ENABLED:'true', NEXT_PUBLIC_RMG_CLAIMS_ENABLED:'true',
  RMG_PREMIUM_BOOKING_ENABLED:'true', RMG_PREMIUM_BILLING_ENABLED:'true', RMG_PREMIUM_WEBHOOK_ENABLED:'true',
  RMG_PREMIUM_SEARCH_ENABLED:'true', NEXT_PUBLIC_RMG_PREMIUM_REPLIES_ENABLED:'true', RMG_LAUNCH_ENABLED:'true',
  NEXT_PUBLIC_SITE_URL:'http://127.0.0.1:3434', NEXT_PUBLIC_SUPABASE_URL:'http://127.0.0.1:3435',
  NEXT_PUBLIC_SUPABASE_ANON_KEY:'fixture', SUPABASE_SERVICE_ROLE_KEY:'fixture', STRIPE_SECRET_KEY:'sk_test_fixture',
  STRIPE_WEBHOOK_SECRET:'whsec_fixture', STRIPE_PREMIUM_ANNUAL_PRICE_ID:'price_fixture'
};
const free={active:false,checkoutAvailable:true,canManageBilling:false,bookingUrl:null,websiteUrl:null};
const offer=compile('components/launch/FoundingCaptainOffer.tsx',{'@/lib/guide-premium/founding-offer.mjs':foundingOffer});
const terms=renderToStaticMarkup(React.createElement(offer.default));
let state;
const {PremiumBookingEditor}=compile('components/launch/PremiumBooking.tsx',{
  './FoundingCaptainOffer':offer, '@/lib/premium-booking/model.mjs':model, '@/components/AuthPanel':{client:null},
  react:{...React,useState:value=>React.useState(value===null ? state : value)}
});
function panel(owner,host=env,supported=true) {
  state=model.readOwnerLinks(owner);
  return renderToStaticMarkup(React.createElement(PremiumBookingEditor,{
    jurisdiction:'OR',sourceId:'OG.0002193',...controls(supported,host)
  }));
}
const all={...free,repliesEnabled:true,searchEnabled:true};

test('verified owner offer shows exactly the available reply and Sponsored benefits with a single checkout',()=>{
  for(const dbReply of [true,false])for(const dbSearch of [true,false]){
    for(const hostReply of [true,false])for(const hostSearch of [true,false]){
      const html=panel({...free,repliesEnabled:dbReply,searchEnabled:dbSearch},{
        ...env,NEXT_PUBLIC_RMG_PREMIUM_REPLIES_ENABLED:String(hostReply),RMG_PREMIUM_SEARCH_ENABLED:String(hostSearch)});
      assert.match(html,/Book a trip/);
      assert.equal(html.includes('Reply publicly'),dbReply&&hostReply);
      assert.equal(html.includes('placement labeled Sponsored'),dbSearch&&hostSearch);
      assert.equal(html.includes('Name searches keep their usual order'),dbSearch&&hostSearch);
      assert.equal((html.match(/Start Premium checkout/g)??[]).length,1);
      assert.ok(html.includes(terms));
      assert.doesNotMatch(html,/>Manage billing<\/button>/);
    }
  }
  assert.doesNotMatch(panel(free),/Reply publicly|placement labeled Sponsored/);
  assert.doesNotMatch(panel({...free,repliesEnabled:'true',searchEnabled:1}),/Reply publicly|placement labeled Sponsored/);
  assert.doesNotMatch(panel(all,env,false),/Reply publicly/);
  assert.doesNotMatch(panel(all,{...env,RMG_LAUNCH_ENABLED:'false'}),/Reply publicly/);
});

test('sales pause hides purchase offers while subscribers retain billing management, even without a current price',()=>{
  const paused={...env,RMG_PREMIUM_BILLING_ENABLED:'false',STRIPE_PREMIUM_ANNUAL_PRICE_ID:''};
  assert.doesNotMatch(panel(all,paused),/Start Premium checkout|Manage billing|Founding captains|\$19\.99/);
  for(const active of [false,true]){
    const subscriber={...all,active,checkoutAvailable:false,canManageBilling:true};
    const html=panel(subscriber,paused);
    assert.match(html,/Manage billing/);
    assert.doesNotMatch(html,/Start Premium checkout|Founding captains|\$19\.99/);
    assert.equal(html.includes('Booking page URL'),active);
    assert.doesNotMatch(panel(subscriber,{...paused,VERCEL_ENV:'production'}),/Manage billing/);
  }
});


test('the public guide page shows the approved annual terms only when a claim and checkout path are open', async()=>{
  assert.match(terms,/Founding captains/);
  assert.match(terms,/\$19\.99 USD per year/);
  assert.match(terms,/renews automatically/);
  assert.match(terms,/cancel in Manage billing before your next renewal/);
  async function guidePage(host) {
    const page=compile('app/for-guides/page.tsx',{
      '@/lib/national-profiles/pending-engagement': compile('lib/national-profiles/pending-engagement.ts'),
      '@/lib/canonical-share':{publicPageMetadata:()=>({})},
      'next/link':{default:'a'},'@/components/launch/FoundingCaptainOffer':offer,'@/lib/guide-premium/founding-offer.mjs':foundingOffer,
      '@/lib/national-profiles/search-server':{findNationalProfiles:()=>[]},
      '@/lib/guide-premium/flags':{premiumPilotEnabled:()=>flags.premiumPilotEnabled(host)},
      '@/lib/guide-premium/stripe.mjs':stripe,
      '@/lib/website-plans/plans.mjs':{GUIDE_SITE_DEMO_URL, OPEN_WEBSITE_PLANS},
      '@/components/WebsitePlans':{default:()=>React.createElement('section',{id:'websites'})},
      '@/lib/directory':{directoryEntries:[]},'@/lib/directory-query':{findGuideIdentities:()=>[]},
      '@/lib/guide-premium/profile-controls':{premiumProfileControls:supported=>controls(supported,host)},
      '@/lib/guide-claims':compile('lib/guide-claims.ts',{},{process:{env:host}})
    },{process:{env:host}});
    return renderToStaticMarkup(await page.default({searchParams:Promise.resolve({})}));
  }
  for(const stateFlags of [
    {NEXT_PUBLIC_RMG_CLAIMS_ENABLED:'true',RMG_WA_CLAIMS_ENABLED:'false'},
    {NEXT_PUBLIC_RMG_CLAIMS_ENABLED:'false',RMG_WA_CLAIMS_ENABLED:'true'}
  ])assert.ok((await guidePage({...env,...stateFlags})).includes(terms));
  const landing=await guidePage({...env,RMG_GUIDE_OFFERINGS_ENABLED:'true',RMG_GUIDE_PHOTOS_ENABLED:'true'});
  assert.match(landing,/Your listing is free to claim/);
  assert.match(landing,/Rate Your Guide charges no booking fee or commission/);
  assert.match(landing,/Anglers book directly with you/);
  assert.match(landing,/sign in with an email link/);
  assert.match(await guidePage({...env,NEXT_PUBLIC_RMG_GOOGLE_AUTH_ENABLED:'true'}),/sign in with Google or an email link/);
  assert.match(landing,/captain portrait and up to eight trip photos/);
  assert.match(landing,/Book a trip/);
  assert.match(landing,/Reply publicly/);
  assert.match(landing,/priority placement labeled Sponsored/);
  assert.doesNotMatch(landing,/<button[^>]*>Start Premium checkout|checkout\.stripe\.com/);
  const limited=await guidePage({...env,RMG_PREMIUM_SEARCH_ENABLED:'false',NEXT_PUBLIC_RMG_PREMIUM_REPLIES_ENABLED:'false'});
  assert.doesNotMatch(limited,/Sponsored|Reply publicly|eight trip photos/);
  for(const stopped of [
    {RMG_PREMIUM_BILLING_ENABLED:'false'},{STRIPE_PREMIUM_ANNUAL_PRICE_ID:''},
    {RMG_CLAIMS_ENABLED:'false'},{NEXT_PUBLIC_RMG_CLAIMS_ENABLED:'false',RMG_WA_CLAIMS_ENABLED:'false'}
  ]){
    const html=await guidePage({...env,...stopped});
    assert.doesNotMatch(html,/Founding captains|\$19\.99|Guide Premium/);
    assert.match(html,/Find my listing/);
  }
  assert.doesNotMatch(panel({...all,checkoutAvailable:false}),/Founding captains|\$19\.99/);
  assert.doesNotMatch(panel({...all,active:true,checkoutAvailable:false,canManageBilling:true}),/Founding captains|\$19\.99/);
});
