import * as marineElectronics from '../lib/trip-features/marine-electronics.mjs';
import * as boatCatalog from '../lib/trip-features/catalog.mjs';
import * as waterCatalog from '../lib/trip-features/waters.mjs';
import * as fishingCatalog from '../lib/captain-fishing/catalog.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';

const requireNode=createRequire(import.meta.url);
function load(path,deps={}){
 const exports={};
 const code=ts.transpileModule(readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;
 vm.runInNewContext(code,{exports,URL,URLSearchParams,Date,Set,Map,process:{env:{}},require:name=>Object.hasOwn(deps,name)?deps[name]:requireNode(name)});
 return exports;
}
const research=load('lib/washington-reconciled.ts');
const editorial=load('lib/directory-guide-tags.ts',{'./directory-guide-tags.json':JSON.parse(readFileSync('lib/directory-guide-tags.json','utf8'))});
const {filterDirectoryEntries}=load('lib/directory-query.ts',{'./trip-features/marine-electronics.mjs':marineElectronics,'./trip-features/catalog.mjs':boatCatalog,'./trip-features/waters.mjs':waterCatalog,'./captain-fishing/catalog.mjs':fishingCatalog});
const washingtonFilter={state:'Washington',sourceZone:'All areas',advertisedWater:'All advertised waters',query:'Synthetic Captain'};
const waSource={name:'Synthetic Captain',business:'Fixture Outfit',source:'Fixture directory',notes:null};
const other={...waSource,business:'Different Outfit',source:'Other source'};
const norm=s=>(s||'').trim().normalize('NFKC').toLowerCase().replace(/\s+/g,' ');
const key=row=>JSON.stringify([norm(row.name),norm(row.business),norm(row.source)]);
const registration='OG.9999000';
const candidate={id:'or-fixture',name:'Synthetic Captain',oregonRegistration:registration,washingtonSources:[]};
const approval={oregonRegistration:registration,washingtonSourceKey:key(waSource),status:'approved',evidence:{url:'https://fixture.invalid/identity',locator:'synthetic identity evidence',reviewer:'Fixture reviewer',reviewedOn:'2020-01-02'}};
const orGuide={registration,name:'Synthetic Captain',business:'Fixture Outfit',areas:[],activity:'Fishing',sourceStatus:'ACTIVE'};
function fixture(decisions,guide=orGuide,attributes=[]){
 const rec={...research,reconciledWashingtonCaptains:[candidate],identityLinkDecisions:decisions,unresolvedWashingtonSourceHolds:[]};
 const wa=load('lib/washington.ts',{'./washington-raw.json':[waSource,other],'./washington-stable-ids.json':{[key(waSource)]:'wa-900',[key(other)]:'wa-901'},'./washington-reconciled':rec});
 const directory=load('lib/directory.ts',{
  './registry':{oregonGuides:[guide],guideSlug:g=>g.registration.toLowerCase().replace(/[^a-z0-9]+/g,'-')},
  './washington':wa,'./guide-enrichment':{advertisedWaterwayNames:()=>[],guideSearchTerms:()=>[],listingDetailsFor:()=>undefined},'./guide-attributes-server':{attributesFor:id=>attributes.filter(item=>item.guide_id===id)},'./directory-guide-tags':editorial,
  // No fixture listing has claims read from a public page; that dataset has its own test.
  './guide-public-page-claims':{publicPageClaimsFor:()=>undefined}
 });
 return {wa,directory};
}
const stub=()=>null;
const Link=({href,children})=>React.createElement('a',{href:typeof href==='string'?href:href.pathname},children);
async function renderPages(wa){
 const waPage=load('app/washington/page.tsx',{'@/components/DirectoryIndex':stub,'@/components/FishingTripLinks':stub,'@/lib/canonical-share':{publicPageMetadata:()=>({})},'next/link':Link,'@/components/WashingtonSearch':stub,'@/lib/washington':wa,'@/lib/directory':{directoryEntries:[]},'@/components/StateParts':{Crumbs:()=>null,Hero:()=>null,Places:()=>null,PopularSpecies:()=>null},'@/lib/state-directory':{directoryOverview:()=>({total:0,chips:[],tiles:[],subtitle:''})},'@/lib/state-page':{guideCount:n=>n+' guides'},'@/components/ConditionsNow':stub}); // patch 18 (55: the conditions card is stubbed too): the header parts are stubbed; this test is about the listings below them
 const profileDeps={
  '@/components/launch/ProfileConfirmationBadge':{__esModule:true,default:()=>null},
  '@/components/launch/FoundingCaptainOffer':{FoundingCaptainClaimDetails:stub},
  '@/components/launch/PremiumBooking':{PublicBookingLink:stub,PremiumBookingEditor:stub},
  '@/lib/guide-premium/profile-controls':{premiumProfileControls:()=>({})},
  '@/lib/guide-premium/flags':{premiumPilotEnabled:()=>false},
  'next/link':Link,'next/navigation':{notFound:()=>{throw Error('unexpected notFound')}},
  '@/lib/registry':{findGuide:()=>orGuide,guideSlug:()=> 'og-9999000',oregonGuides:[orGuide]},'@/lib/washington':wa,
  '@/lib/guide-enrichment':{listingDetailsFor:()=>undefined},
  '@/components/SaveGuideButton':({href})=>React.createElement('button',{'data-save-guide':href}),
  '@/components/ReturnToResults':stub,'@/components/GuideEnrichmentPanel':stub,'@/components/CaptainDetails':stub,
  '@/lib/backend-launch/wa-review-source.mjs':{washingtonReviewSource:()=>undefined},
  '@/lib/wa-listed-review-version':{washingtonReviewVersion:()=>undefined},'@/components/launch/WashingtonReviewStatus':{WashingtonReviewStatus:stub},'@/components/CaptainMedia':stub,'@/components/GuideTrustPanel':stub,
  '@/components/launch/GuidePhotos':{GuidePhotos:()=>null,GuidePhotoEditor:()=>null},
  '@/components/launch/CaptainTripsEditor':{CaptainTripsEditor:stub},
  '@/components/CaptainTripCards':{__esModule:true,default:stub},'@/components/GuideAmenitiesLine':{__esModule:true,default:stub},
  '@/components/launch/ProfileSharing':{ProfileSharing:stub},'@/components/launch/ClaimProfile':{ClaimProfile:stub},'@/components/launch/ClaimCallout':{ClaimCallout:stub},'@/components/launch/AuthCheck':{AuthCheck:()=>null},'@/components/launch/GuideEngagement':{GuideEngagement:stub},'@/lib/canonical-share':{profileShareMetadata:()=>({})}
 };
 const profile=load('app/guides/[slug]/page.tsx',profileDeps);
 const washingtonProfile=load('app/washington/[id]/page.tsx',profileDeps);
 const renderWashington=async id=>renderToStaticMarkup(await washingtonProfile.default({params:Promise.resolve({id})}));
 return {wa:renderToStaticMarkup(React.createElement(waPage.default)),profile:renderToStaticMarkup(await profile.default({params:Promise.resolve({slug:'og-9999000'})})),renderWashington};
}

test('missing, pending, ambiguous, rejected, malformed and conflicting decisions fail closed',()=>{
 for(const decisions of [[],[{...approval,status:'pending'}],[{...approval,status:'ambiguous'}],[{...approval,status:'rejected'}],[{...approval,evidence:{...approval.evidence,reviewer:''}}],[approval,{...approval,status:'rejected'}],[approval,{...approval,oregonRegistration:'OG.9999001',status:'pending'}],[approval,{...approval,washingtonSourceKey:key(other),status:'pending'}]]){
  const {wa,directory}=fixture(decisions);
  assert.equal(wa.oregonWashingtonMatches.length,0);
  assert.equal(wa.washingtonGuides.length,2);
  assert.equal(wa.washingtonRecordForOregon(registration),undefined);
  assert.deepEqual(Array.from(directory.directoryEntries[0].states),['Oregon']);
  assert.deepEqual(Array.from(filterDirectoryEntries(directory.directoryEntries,washingtonFilter),x=>x.id),['wa-900','wa-901']);
 }
 assert.equal(research.approvedIdentityLinks([{...approval,washingtonSourceKey:'["bad"]'}]).length,0);
});

test('synthetic reviewed link governs search, badge, profile and exact source suppression while preserving URLs',async()=>{
 const {wa,directory}=fixture([approval]);
 assert.equal(wa.oregonWashingtonMatches.length,1);
 assert.equal(wa.washingtonRecordForOregon(registration).source.business,'Fixture Outfit');
 assert.deepEqual(Array.from(directory.directoryEntries[0].states),['Oregon','Washington']);
 assert.deepEqual(Array.from(wa.washingtonGuides,x=>x.id),['wa-901']);
 assert.deepEqual(Array.from(directory.directoryEntries,x=>x.id),[registration,'wa-901']);
 assert.deepEqual(Array.from(filterDirectoryEntries(directory.directoryEntries,washingtonFilter),x=>x.id),[registration,'wa-901']);
 assert.equal(wa.washingtonGuide('wa-900').business,'Fixture Outfit');
 assert.equal(wa.washingtonGuide('wa-901').business,'Different Outfit');
 const html=await renderPages(wa);
 assert.match(html.profile,/Also listed in Washington/);
 assert.match(html.profile,/Fixture directory/);
 // Patch 25a: listed profiles offer "Save guide" under their own path; the suppressed duplicate wa-900 is not saveable.
 assert.match(html.profile,/data-save-guide="\/guides\/og-9999000"/);
 assert.doesNotMatch(await html.renderWashington('wa-900'),/data-save-guide/);
 assert.match(await html.renderWashington('wa-901'),/data-save-guide="\/washington\/wa-901"/);
 assert.match(html.wa,/Reviewed cross-state links/);
 assert.match(html.wa,/\/guides\/og-9999000/);
});

test('Shane and his business appear in both state searches on one reviewable profile',()=>{
 const guide=requireNode('../lib/oregon-guides.json').find(row=>row.registration==='OG.0004087');
 const {approvedAttributes}=load('lib/guide-attributes.ts',{'./guide-evidence-holds.json':requireNode('../lib/guide-evidence-holds.json')});
 const evidence=approvedAttributes(requireNode('../lib/approved-guide-attributes.json'),new Set([guide.registration]));
 const {directory,wa}=fixture([],guide,evidence);
 const entry=directory.getDirectoryEntry(guide.registration);
 assert.deepEqual(Array.from(entry.states),['Oregon']);
 assert.ok(entry.operatingStates.includes('Washington'));
 assert.ok(entry.advertisedWaters.includes('Drano Lake'));
 assert.equal(wa.washingtonRecordForOregon(guide.registration),undefined);
 for(const state of ['All','Oregon','Washington']){
  for(const query of [guide.name,guide.business]){
   for(const identityOnly of [false,true]){
    const results=filterDirectoryEntries(directory.directoryEntries,{...washingtonFilter,state,query,identityOnly});
    assert.deepEqual(Array.from(results,row=>row.href),['/guides/og-0004087']);
   }
  }
 }
 const trip=evidence.find(item=>item.relationship?.waterway==='Drano Lake');
 for(const record of [
  {...trip,fishery_jurisdiction:undefined},
  {...trip,evidence_scope:'participant_reports'},
  {...trip,evidence_scope:'industry_lists',source:{...trip.source,source_type:'industry_directory'}},
 ]){
  const fallback=fixture([],guide,[record]).directory.directoryEntries;
  assert.equal(filterDirectoryEntries(fallback,{...washingtonFilter,query:guide.name,identityOnly:true}).length,0);
 }
});

test('unresolved real research has no state badge or cross-state claim in rendered pages',async()=>{
 const {wa,directory}=fixture([]);
 const html=await renderPages(wa);
 assert.doesNotMatch(html.profile,/Also listed in Washington|matching listing|single captain profile/);
 assert.doesNotMatch(html.wa,/Reviewed cross-state links|Oregon \+ Washington source listings/);
 assert.deepEqual(Array.from(directory.directoryEntries[0].states),['Oregon']);
 assert.equal(research.identityLinkDecisions.length,0);
 assert.equal(research.reconciledWashingtonCaptains.filter(x=>x.oregonRegistration).length,7);
});

test('source keys and research endpoints must be unique and known before an approval is used',()=>{
 const {wa}=fixture([]);
 assert.equal(wa.resolveWashingtonLinks([waSource,waSource],[approval],[candidate]).length,0);
 assert.equal(wa.resolveWashingtonLinks([other],[approval],[candidate]).length,0);
 assert.equal(wa.resolveWashingtonLinks([waSource],[approval],[]).length,0);
 assert.equal(wa.resolveWashingtonLinks([waSource],[approval],[candidate,candidate]).length,0);
 assert.throws(()=>wa.mapWashingtonGuides([waSource,waSource]),/Duplicate Washington source identity key/);
});

test('every previously suppressed source is an explicit hold with an unused proposed ID',()=>{
 const rows=JSON.parse(readFileSync('lib/washington-raw.json','utf8'));
 const allocated=JSON.parse(readFileSync('lib/washington-stable-ids.json','utf8'));
 const holds=research.unresolvedWashingtonSourceHolds;
 const keys=rows.map(key),ids=new Set(Object.values(allocated));
 assert.equal(holds.length,5);
 assert.equal(new Set(Array.from(holds,x=>x.key)).size,5);
 assert.equal(new Set(Array.from(holds,x=>x.proposedId)).size,5);
 for(const hold of holds){
  assert.equal(keys.filter(k=>k===hold.key).length,1);
  assert.equal(allocated[hold.key],undefined);
  assert.equal(ids.has(hold.proposedId),false);
  assert.ok(Number(hold.proposedId.slice(3))>157);
 }
 assert.equal(rows.length,Object.keys(allocated).length+holds.length);
});
