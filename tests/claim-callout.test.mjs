// Patch 37: "I'm <name> — claim this profile" under the guide's name (Oregon, Washington, national).
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import ts from 'typescript';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';

const requireNode=createRequire(import.meta.url);
function load(path,imports={},env={}){
  const code=ts.transpileModule(readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true},fileName:path}).outputText;
  const exports={};
  vm.runInNewContext(code,{exports,URL,URLSearchParams,Promise,process:{env},require:name=>Object.hasOwn(imports,name)?imports[name]:requireNode(name)});
  return exports;
}
const model=load('components/launch/claim-callout-model.ts');
const launch={LaunchClientError:class extends Error{},createLaunchClient:()=>{throw Error('not in a test render')}};
const buttons=load('components/launch/ClaimCalloutButton.tsx',{'@/components/AuthPanel':{client:null},'@/lib/launch-client':launch,'./claim-callout-model':model});
const view=(view,labels=model.claimCalloutLabels('OR','Bradley Johnstone'))=>
  renderToStaticMarkup(React.createElement(buttons.ClaimCalloutView,{profilePath:'/guides/og-0000001',labels,view}));
const text=html=>html.replace(/<[^>]+>/g,' ').replace(/&#x27;/g,"'").replace(/\s+/g,' ').trim();

test('Oregon and national read "claim this profile"; Washington reads "apply to claim"',()=>{
  assert.equal(model.claimCalloutLabels('OR','John Hanson').full,'I’m John Hanson — claim this profile');
  assert.equal(model.claimCalloutLabels('US','Rich Mitchell').full,'I’m Rich Mitchell — claim this profile');
  assert.equal(model.claimCalloutLabels('WA','Aaron Berg').full,'I’m Aaron Berg — apply to claim');
  assert.equal(model.claimCalloutLabels('WA','Aaron Berg').short,'I’m Aaron Berg — apply to claim');
});

test('a long name falls back to the first name on a 360px screen; every label stays within one mobile line',()=>{
  const long=model.claimCalloutLabels('OR','Bradley Johnstone');
  assert.equal(long.full,'I’m Bradley Johnstone — claim this profile');
  assert.equal(long.short,'I’m Bradley — claim this profile');
  const fits=model.claimCalloutLabels('OR','Jo Lee');
  assert.equal(fits.short,fits.full);
  // A first name that is itself too long, and a business name, use the generic label rather than a cut-off name.
  assert.equal(model.claimCalloutLabels('OR','Maximilianos Papadopoulos').short,'This is me — claim this profile');
  assert.equal(model.claimCalloutLabels('US','Sea Hunter Fishing Charters',false).short,'This is me — claim this profile');
  assert.equal(model.claimCalloutLabels('WA','Bartholomew-Christopher Smith').short,'This is me — apply to claim');
  for(const name of ['A','Bradley Johnstone','Maximilianos Papadopoulos','x'.repeat(90)])for(const j of ['OR','WA','US']){
    const labels=model.claimCalloutLabels(j,name);
    assert.ok(Array.from(labels.short).length<=model.MOBILE_LABEL_MAX,labels.short);
    assert.ok(Array.from(labels.full).length<=model.WIDE_LABEL_MAX,labels.full);
  }
  assert.equal(model.claimCalloutLabels('OR','  ').full,'This is me — claim this profile');
});

test('a national card uses its captain when one is named, else its business name',()=>{
  assert.deepEqual({...model.nationalClaimName({name:'Sea Hunter',captain:'Capt. Rich Mitchell'})},{name:'Rich Mitchell',person:true});
  assert.deepEqual({...model.nationalClaimName({name:'Sea Hunter',captain:'Captain Lynn’s'})},{name:'Sea Hunter',person:false});
  assert.deepEqual({...model.nationalClaimName({name:'Sea Hunter',captain:'Captain Perry'})},{name:'Sea Hunter',person:false});
  assert.deepEqual({...model.nationalClaimName({name:'Sea Hunter'})},{name:'Sea Hunter',person:false});
});

test('the button links into the existing claim flow with the helper text; narrow screens get the short label',()=>{
  const html=view('claim');
  assert.match(html,/<a class="claim-callout-button" href="\/guides\/og-0000001\?intent=claim#claim-profile" aria-describedby="claim-callout-help">/);
  assert.match(html,/<span class="claim-callout-full">I’m Bradley Johnstone — claim this profile<\/span><span class="claim-callout-short">I’m Bradley — claim this profile<\/span>/);
  assert.match(html,/<p class="claim-callout-help" id="claim-callout-help">Free\. Add your boat, rivers and trips so anglers can find you\.<\/p>/);
  const single=view('claim',model.claimCalloutLabels('WA','Aaron Berg'));
  assert.doesNotMatch(single,/claim-callout-short/);
  assert.match(text(single),/^I’m Aaron Berg — apply to claim Free\./);
});

test('viewer states: pending reads "Your claim is pending"; the owner, others after approval, a denied claimant and closed claims see nothing',()=>{
  assert.equal(model.claimCalloutView(undefined,undefined),'claim');
  assert.equal(model.claimCalloutView(true,undefined),'claim');
  assert.equal(model.claimCalloutView(true,'none'),'claim');
  assert.equal(model.claimCalloutView(true,'pending'),'pending');
  for(const status of ['approved','unavailable','denied'])assert.equal(model.claimCalloutView(true,status),'hidden',status);
  assert.equal(model.claimCalloutView(false,undefined),'hidden');
  assert.equal(model.claimCalloutView(false,'pending'),'hidden');
  const pending=view('pending');
  assert.equal(text(pending),'Your claim is pending');
  assert.match(pending,/href="\/guides\/og-0000001\?intent=claim#claim-profile"/);
  assert.equal(view('hidden'),'');
});

test('server gate (patch 39): the public claimed flag decides; the checklist is only a fallback when it is unknown',async()=>{
  const calls=[];
  let claimedSet=new Set(['OR:OG.0003297','WA:wa-123']);
  let flag='on';            // 'on' answers true/false, 'unknown' answers null (migration 39 not installed / read failed)
  let published=new Set(['OR:OG.0000002']);
  let amenitiesDown=false;
  function ClaimCalloutButton(){return null;}
  const gate=load('components/launch/ClaimCallout.tsx',{
    '@/lib/listing-claimed-server':{listingClaimed:{isClaimed:async(j,s)=>{calls.push('flag '+j+':'+s);return flag==='unknown'?null:claimedSet.has(j+':'+s);}}},
    '@/lib/guide-amenities-server':{guideAmenities:{forGuide:async(j,s)=>{calls.push('checklist '+j+':'+s);if(amenitiesDown)throw Error('down');return published.has(j+':'+s)?{amenities:{}}:null;}}},
    './ClaimCalloutButton':{ClaimCalloutButton},'./claim-callout-model':model,
  });
  const render=props=>gate.ClaimCallout({profilePath:'/p',name:'Bradley Johnstone',...props});
  const shown=await render({jurisdiction:'OR',sourceId:'OG.0000001'});
  assert.equal(shown.type,ClaimCalloutButton);
  assert.deepEqual({...shown.props,labels:{...shown.props.labels}},{jurisdiction:'OR',sourceId:'OG.0000001',profilePath:'/p',
    labels:{full:'I’m Bradley Johnstone — claim this profile',short:'I’m Bradley — claim this profile'}});
  // An approved owner with no checklist (e.g. OG.0003297) is now hidden, without a checklist read.
  calls.length=0;
  assert.equal(await render({jurisdiction:'OR',sourceId:'OG.0003297'}),null);
  assert.deepEqual(calls,['flag OR:OG.0003297']);
  assert.equal(await render({jurisdiction:'WA',sourceId:'wa-123'}),null);
  assert.equal((await render({jurisdiction:'WA',sourceId:'wa-124'})).props.labels.full,'I’m Bradley Johnstone — apply to claim');
  // When the flag says "not claimed", the checklist is not consulted.
  assert.equal((await render({jurisdiction:'OR',sourceId:'OG.0000002'})).type,ClaimCalloutButton);
  // Unknown flag: fall back to the published checklist; if that fails too, show the button.
  flag='unknown';
  assert.equal(await render({jurisdiction:'OR',sourceId:'OG.0000002'}),null);
  assert.equal((await render({jurisdiction:'OR',sourceId:'OG.0003297'})).type,ClaimCalloutButton);
  amenitiesDown=true;
  assert.equal((await render({jurisdiction:'US',sourceId:'al-sea-hunter'})).type,ClaimCalloutButton);
  // The national card's own claimed flag needs no read.
  calls.length=0;
  assert.equal(await render({jurisdiction:'US',sourceId:'al-sea-hunter',claimed:true}),null);
  assert.deepEqual(calls,[]);
});

test('the gate reads only public, identity-free answers, never a private or claimant read',()=>{
  const source=readFileSync('components/launch/ClaimCallout.tsx','utf8');
  assert.deepEqual(source.match(/from '[^']+'/g),["from '@/lib/launch-client'","from '@/lib/guide-amenities-server'","from '@/lib/listing-claimed-server'","from './ClaimCalloutButton'","from './claim-callout-model'"]);
  assert.match(readFileSync('lib/listing-claimed-server.ts','utf8'),/createClaimedReader\(createClient, process\.env\)/);
  assert.match(readFileSync('lib/guide-amenities/server.mjs','utf8'),/rmg_guide_amenities_public_v1', \{p_operation: 'batch'/);
});

// ---- page wiring: directly under the name / business, only where the claim flow exists -----------------------------
const collect=root=>{const found=[];const visit=node=>{if(node==null||typeof node==='boolean')return;if(Array.isArray(node))return node.forEach(visit);
  if(typeof node==='object'&&node.type){found.push(node);visit(node.props?.children);}};visit(root);return found;};
const jsx={jsx:(type,props,key)=>({type,props,key}),jsxs:(type,props,key)=>({type,props,key}),Fragment:'fragment'};
const nul=()=>null,stub={__esModule:true,default:nul};
function ClaimCallout(){return null;}
const pageDeps={
  'react/jsx-runtime':jsx,'@/components/launch/ClaimCallout':{ClaimCallout},
  '@/components/launch/ProfileConfirmationBadge':stub,'@/components/launch/FoundingCaptainOffer':{FoundingCaptainClaimDetails:nul},
  '@/components/launch/PremiumBooking':{PublicBookingLink:nul,PremiumBookingEditor:nul},'@/lib/guide-premium/profile-controls':{premiumProfileControls:()=>({})},
  '@/lib/guide-premium/flags':{premiumPilotEnabled:()=>false},'@/components/launch/GuidePhotos':{GuidePhotos:nul,GuidePhotoEditor:nul},
  '@/components/launch/CaptainTripsEditor':{CaptainTripsEditor:nul},'@/components/ReturnToResults':stub,'@/components/SaveGuideButton':stub,
  '@/components/GuideEnrichmentPanel':{__esModule:true,default:nul,ListedTripSummary:nul},'@/lib/backend-launch/wa-review-source.mjs':{washingtonReviewSource:()=>undefined},
  '@/lib/wa-listed-review-version':{washingtonReviewVersion:()=>undefined},'@/components/launch/WashingtonReviewStatus':{WashingtonReviewStatus:nul},
  '@/components/GuideTrustPanel':stub,'@/components/CaptainTripCards':stub,'@/components/GuideAmenitiesLine':stub,'@/lib/guide-enrichment':{listingDetailsFor:()=>undefined},
  '@/components/launch/ProfileSharing':{ProfileSharing:nul},'@/components/launch/ClaimProfile':{ClaimProfile:nul},'@/components/launch/AuthCheck':{AuthCheck:nul},
  '@/components/launch/GuideEngagement':{GuideEngagement:nul},'@/lib/canonical-share':{profileShareMetadata:()=>({})},
  'next/navigation':{notFound:()=>{throw Error('not found')}},'next/link':stub,
  '@/lib/washington':{washingtonRecordForOregon:()=>null,washingtonGuides:[{id:'wa-100'}],washingtonGuide:id=>({id,name:'Aaron Berg',business:'Berg Guiding',source:'s',notes:''})},
  '@/lib/registry':{findGuide:()=>({registration:'OG.0000001',name:'Bradley Johnstone',business:'Johnstone Guide Service',areas:[]}),guideSlug:()=>'og-0000001'},
};
const afterLead=(page)=>{const nodes=collect(page);const lead=nodes.findIndex(n=>n.props?.className==='lead');const callout=nodes.findIndex(n=>n.type===ClaimCallout);
  return {callout:nodes[callout],directlyAfterLead:lead>=0&&callout===lead+1};};

test('Oregon profile: the button sits directly under the business line when claims are on',async()=>{
  const on=load('app/guides/[slug]/page.tsx',pageDeps,{NEXT_PUBLIC_RMG_CLAIMS_ENABLED:'true'});
  const {callout,directlyAfterLead}=afterLead(await on.default({params:Promise.resolve({slug:'og-0000001'})}));
  assert.ok(directlyAfterLead);
  assert.deepEqual({...callout.props},{jurisdiction:'OR',sourceId:'OG.0000001',profilePath:'/guides/og-0000001',name:'Bradley Johnstone'});
  const off=load('app/guides/[slug]/page.tsx',pageDeps,{});
  assert.equal(afterLead(await off.default({params:Promise.resolve({slug:'og-0000001'})})).callout,undefined);
});

test('Washington profile: the button sits under the business line only when Washington claims are on',async()=>{
  const env={RMG_CLAIMS_ENABLED:'true',RMG_WA_CLAIMS_ENABLED:'true'};
  const on=load('app/washington/[id]/page.tsx',pageDeps,env);
  const {callout,directlyAfterLead}=afterLead(await on.default({params:Promise.resolve({id:'wa-100'})}));
  assert.ok(directlyAfterLead);
  assert.deepEqual({...callout.props},{jurisdiction:'WA',sourceId:'wa-100',profilePath:'/washington/wa-100',name:'Aaron Berg'});
  const off=load('app/washington/[id]/page.tsx',pageDeps,{RMG_CLAIMS_ENABLED:'true'});
  assert.equal(afterLead(await off.default({params:Promise.resolve({id:'wa-100'})})).callout,undefined);
  // An unlisted Washington id has no claim flow, so no button either.
  const unlisted=await on.default({params:Promise.resolve({id:'wa-999'})});
  assert.equal(afterLead(unlisted).callout,undefined);
});

test('the button is a secondary outlined link with a visible focus ring, one line on a 360px screen',()=>{
  const css=readFileSync('app/globals.css','utf8');
  const rule=css.slice(css.indexOf('.claim-callout-button {'),css.indexOf('}',css.indexOf('.claim-callout-button {')));
  assert.match(rule,/background: transparent/);
  assert.match(rule,/border: 2px solid var\(--accent\)/);
  assert.match(rule,/font-size: \.95rem/);
  assert.match(css,/\.claim-callout-button:focus-visible \{ outline: 3px solid var\(--focus\)/);
  assert.match(css,/@media \(max-width: 480px\) \{\n  \.claim-callout-full \{ display: none; \}\n  \.claim-callout-short \{ display: inline; \}/);
});
