import * as marineElectronics from '../lib/trip-features/marine-electronics.mjs';
import * as portCatalog from '../lib/trip-features/ports.mjs';
import {reviewSpecies} from '../lib/guide-offerings/review-species.mjs';
import * as waterCatalog from '../lib/trip-features/waters.mjs';
import * as boatCatalog from '../lib/trip-features/catalog.mjs';
import * as fishingCatalog from '../lib/captain-fishing/catalog.mjs';
import * as tripFeatures from '../lib/trip-features/model.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const read=p=>readFileSync(p,'utf8');
function load(path,dependencies={}){
 const exports={};
 const js=ts.transpileModule(read(path),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,esModuleInterop:true}}).outputText;
 vm.runInNewContext(js,{exports,URL,URLSearchParams,Date,Set,Map,process:{env:{}},require:name=>{if(dependencies[name])return dependencies[name];throw Error(name)}});
 return exports;
}
const evidence=load('lib/guide-attributes.ts',{'./guide-evidence-holds.json':JSON.parse(read('lib/guide-evidence-holds.json'))});
const {approvedAttributes}=evidence;
const query=load('lib/directory-query.ts',{'./trip-features/marine-electronics.mjs':marineElectronics,'./trip-features/catalog.mjs':boatCatalog,'./trip-features/ports.mjs':portCatalog,'./trip-features/waters.mjs':waterCatalog,'./captain-fishing/catalog.mjs':fishingCatalog});
const cardDetails=load('components/directoryCardDetails.ts',{
 '../lib/directory-query':query,'../lib/trip-features/catalog.mjs':boatCatalog,'../lib/trip-features/waters.mjs':waterCatalog,
});
const url=load('lib/directory-url.ts',{'./directory-query':query,'./trip-features/ports.mjs':portCatalog,'./trip-features/waters.mjs':waterCatalog});
const fixture=JSON.parse(read('tests/fixtures/discovery-attributes.json'));
const salmonFixture=fixture.find(row=>row.value==='Salmon'&&!row.relationship);
const flyFixture=fixture.find(row=>row.kind==='method'&&row.value==='Fly fishing');
const known=new Set(['OG.0000047','OG.0000050','OG.0001116','OG.0000782','OG.0001224','OG.0001881']);
const clone=x=>JSON.parse(JSON.stringify(x));
test('only approved, attributed and uniquely identified facts pass',()=>{
 const approved=approvedAttributes(fixture,known);
 assert.equal(approved.length,7);
 assert.ok(approved.every(x=>x.editorial_status==='approved'&&x.publication_approved));
 for(const change of [x=>delete x.source.url,x=>delete x.source.locator,x=>x.source.reviewed_on='2026-02-30',x=>x.source.reviewed_on='2999-01-01',x=>x.guide_id='OG.9999999',x=>x.editorial_status='unknown',x=>x.publication_approved=false]){
  const record=clone(salmonFixture);change(record);assert.equal(approvedAttributes([record],known).length,0);
 }
 const duplicate=clone(salmonFixture);duplicate.editorial_status='rejected';duplicate.publication_approved=false;
 assert.equal(approvedAttributes([salmonFixture,duplicate],known).length,0);
});
test('holds and explicit discontinued water fail closed even if marked approved',()=>{
 for(const id of ['OG.0000782','OG.0001224','OG.0001881']){
  const r=clone(salmonFixture);r.guide_id=id;assert.equal(approvedAttributes([r],known).length,0);
 }
 const burrell=clone(salmonFixture);burrell.guide_id='OG.0001116';burrell.relationship={species:'Salmon',waterway:'Grindstone Lakes'};
 assert.equal(approvedAttributes([burrell],known).length,0);
 delete burrell.relationship;burrell.value='Grindstone Lakes';assert.equal(approvedAttributes([burrell],known).length,0);
});
test('specific species do not match broad labels, and same business does not merge IDs',()=>{
 const shared={business:'Same Outfit',states:['Oregon'],areas:[],advertisedWaters:[],searchAliases:[],advertisedMethods:['Fly fishing']};
 const rows=[{...shared,id:'OG.0000047',name:'One',advertisedSpecies:['Salmon']},{...shared,id:'OG.0000050',name:'Two',advertisedSpecies:['Chinook Salmon']}];
 const f={state:'All',sourceZone:'All areas',advertisedWater:'All advertised waters',query:'',species:'Salmon',method:'Fly fishing'};
 assert.deepEqual(Array.from(query.filterDirectoryEntries(rows,f),x=>x.id),['OG.0000047']);
 assert.deepEqual(Array.from(query.filterDirectoryEntries(rows,{...f,species:'Chinook Salmon'}),x=>x.id),['OG.0000050']);
 assert.equal(query.filterDirectoryEntries(rows,{...f,species:'Coho Salmon'}).length,0);
 assert.equal(query.filterDirectoryEntries(rows,{...f,species:'All species',query:'Chinook'}).length,1);
 rows[0].advertisedTrips=['Overnight camp'];rows[0].searchAliases=['Source Listed Outfit'];
 const fresh=rows.map(r=>({...r}));
 assert.deepEqual(Array.from(query.filterDirectoryEntries(fresh,{...f,species:'All species',query:'Overnight camp'}),x=>x.id),['OG.0000047']);
 assert.deepEqual(Array.from(query.filterDirectoryEntries(fresh,{...f,species:'All species',query:'Source Listed Outfit'}),x=>x.id),['OG.0000047']);
 const state=url.parseDirectoryState('?state=Oregon&species=Salmon&method=Fly+fishing&page=3',rows);
 assert.equal(state.species,'Salmon');assert.equal(state.method,'Fly fishing');assert.equal(state.page,1);
 assert.equal(url.safeDirectoryReturn(url.directoryUrl(state)),url.directoryUrl(state));
 const invalid=url.parseDirectoryState('?state=Washington&species=Salmon&method=Fly+fishing',rows);
 assert.equal(invalid.species,'All species');assert.equal(invalid.method,'Fly fishing');
 assert.equal(url.parseDirectoryState('?species=Salmon&species=Chinook+Salmon',rows).species,'All species');
});
test('combined filters preserve flat callers and require one offering for structured entries',()=>{
 const listing={id:'OG.0000047',name:'Example Guide',business:null,states:['Oregon'],areas:[],searchAliases:[],
  advertisedSpecies:['Sturgeon','Lingcod'],advertisedMethods:['Bottom fishing','Trolling'],advertisedWaters:['Fixture Bay']};
 const sameTrip={kind:'species',value:'Lingcod',state:'OR',relationship:{species:'Lingcod',method:'Bottom fishing',waterway:'Fixture Bay'}};
 const separateFacts=[
  {kind:'species',value:'Sturgeon',state:'OR',relationship:{species:'Sturgeon',waterway:'Fixture Bay'}},
  {kind:'method',value:'Trolling',state:'OR',relationship:{method:'Trolling',waterway:'Fixture Bay'}},
 ];
 const structured={...listing,fisheryOfferings:[sameTrip,...separateFacts]};
 const filter={state:'Oregon',sourceZone:'All areas',advertisedWater:'All advertised waters',query:'',species:'Sturgeon',method:'Trolling'};
 const matches=(entry,overrides={})=>query.filterDirectoryEntries([entry],{...filter,...overrides}).length;
 assert.equal(matches(listing),1,'legacy flat facets');
 assert.equal(matches({...listing,fisheryOfferings:[]}),1,'empty structured projection');
 assert.equal(matches(structured),0,'separate standalone offerings do not establish a pair');
 const separateOnly={...listing,fisheryOfferings:separateFacts};
 assert.equal(matches(separateOnly),0,'structured entries with no complete pairing do not fall back to flat facets');
 assert.equal(matches({...listing,locatedOfferings:separateFacts}),0,'legacy source-scoped input still requires a pair');
 for(const water of ['All advertised waters','Fixture Bay']){
  assert.equal(matches(structured,{advertisedWater:water,species:'Lingcod',method:'Bottom fishing'}),1);
  assert.equal(matches(structured,{advertisedWater:water,species:'Lingcod',method:'Trolling'}),0);
 }
 assert.equal(matches(structured,{species:'All species',query:'Sturgeon'}),0,'typed species with method');
 assert.equal(matches(structured,{method:'All methods',query:'Trolling'}),0,'typed method with species');
});

test('only explicitly provided relationships survive; malformed relationships are rejected',()=>{
 const independent=approvedAttributes(fixture,known).find(x=>x.value==='Salmon'&&!x.relationship);
 assert.equal(independent.relationship,undefined);
 const connected=approvedAttributes(fixture,known).find(x=>x.value==='Chinook Salmon');
 assert.equal(connected.relationship.waterway,'Fixture River');
 const bad=clone(connected);bad.relationship.species='Coho Salmon';
 assert.equal(approvedAttributes([bad],known).length,0);
 const another=clone(connected);another.relationship.waterway='Second Fixture River';
 assert.equal(approvedAttributes([connected,another],known).length,2);
 assert.equal(approvedAttributes([connected,clone(connected)],known).length,1);
 another.editorial_status='pending';another.publication_approved=false;
 assert.equal(approvedAttributes([connected,another],known).length,0);
 const denied=clone(flyFixture);denied.guide_id=connected.guide_id;denied.value=connected.relationship.method;denied.editorial_status='rejected';denied.publication_approved=false;
 assert.equal(approvedAttributes([connected,denied],known).length,0,'a rejected component blocks the relationship');
});
test('saltwater aliases match sourced offerings and keep regional identities distinct',()=>{
 const base={business:'Shared Outfit',areas:[],advertisedWaters:[],searchAliases:[]};
 const rows=[
  {...base,id:'OG.0000047',name:'One',states:['Oregon'],advertisedSpecies:['Albacore tuna']},
  {...base,id:'wa-001',name:'Two',states:['Washington'],advertisedSpecies:['Tuna','Sablefish (black cod)'],advertisedMethods:['Bottom fishing']},
  {...base,id:'wa-002',name:'Black Cod',states:['Washington'],advertisedWaters:['Buoy 10'],advertisedSpecies:['Salmon']},
  {...base,id:'OG.0000050',name:'Four',states:['Oregon'],advertisedTrips:['Buoy 10 salmon']},
 ];
 const filters={state:'All',sourceZone:'All areas',advertisedWater:'All advertised waters'};
 const result=(text,scope={})=>Array.from(query.filterDirectoryEntries(rows,{...filters,...scope,query:text}),x=>x.id);
 assert.deepEqual(result('tuna'),['OG.0000047','wa-001']);
 assert.deepEqual(result('albacore'),['OG.0000047']);
 assert.deepEqual(result('',{species:'Tuna'}),['OG.0000047','wa-001']);
 assert.equal(url.parseDirectoryState('?state=Oregon&species=Tuna',rows).species,'Tuna');
 assert.deepEqual(result('black cod'),['wa-001']);
 assert.deepEqual(result('sablefish',{state:'Oregon'}),[]);
 assert.deepEqual(result('bottomfish',{state:'Washington',method:'Bottom fishing'}),['wa-001']);
 assert.deepEqual(result('Buoy 10 salmon'),['OG.0000050']);
});
test('operator team scope stays attached to its approved trip only',()=>{
 const item={...salmonFixture,kind:'trip_type',value:'Buoy 10 salmon',relationship:undefined,offering_scope:'operator_business'};
 assert.equal(approvedAttributes([item],known)[0]?.offering_scope,'operator_business');
 assert.equal(approvedAttributes([{...item,kind:'species'}],known).length,0);
 assert.equal(approvedAttributes([{...item,offering_scope:'unknown'}],known).length,0);
});
test('coastal operators have one approved fact per exact departure and retain trip sources',()=>{
 const ids=new Set(['OG.0000989','wa-050']);
 const rows=approvedAttributes(JSON.parse(read('lib/approved-guide-attributes.json')),ids);
 const coastal=rows.filter(row=>row.offering_scope==='operator_business');
 const facts=Array.from(coastal,row=>[row.guide_id,row.location.state,row.location.city,row.kind,row.value].join('|').toLowerCase());
 assert.equal(facts.length,6);
 assert.equal(new Set(facts).size,6);
 assert.equal(rows.filter(row=>row.guide_id==='OG.0000989'&&row.value==='Buoy 10 salmon').length,1);
 const westport=coastal.filter(row=>row.guide_id==='wa-050');
 assert.ok(westport.every(row=>row.location.city==='Westport'&&row.location.state==='WA'&&row.source.url.includes('/westport-')));
 assert.ok(westport.every(row=>row.supporting_sources.length===1&&row.supporting_sources[0].url==='https://allriversguideservice.com/'));
 const fact=westport[0];
 assert.equal(approvedAttributes([{...fact,location:undefined}],ids).length,0);
 assert.equal(approvedAttributes([{...fact,supporting_sources:[{...fact.source,url:'http://example.com'}]}],ids).length,0);
});
test('charter evidence stays outside guide attribution and matches the same sourced offering by port and alias',()=>{
 const raw=JSON.parse(read('lib/approved-charter-offerings.json'));
 const {approvedCharterOfferings,charterOfferings}=load('lib/charter-offerings-server.ts',{
  './approved-charter-offerings.json':raw,'./guide-attributes':evidence
 });
 const {filterCharterOfferings}=load('lib/charter-offerings.ts',{'./directory-query':query,'./trip-features/ports.mjs':portCatalog,'./trip-features/waters.mjs':waterCatalog});
 assert.equal(charterOfferings.length,raw.length);
 assert.equal(approvedCharterOfferings([{...raw[0],guide_id:'wa-122'}]).length,0);
 assert.equal(approvedCharterOfferings([{...raw[0],publication_approved:false}]).length,0);
 assert.equal(approvedCharterOfferings([{...raw[0],source:{...raw[0].source,url:'http://example.com'}}]).length,0);
 assert.ok(charterOfferings.every(offer=>!('guide_id' in offer)&&!('named_skipper' in offer)));
 const filters=url.DEFAULT_DIRECTORY_STATE;
 const find=(term,patch={})=>Array.from(filterCharterOfferings(charterOfferings,{...filters,...patch,query:term}),offer=>offer.operator);
 assert.deepEqual(find('black cod'),find('sablefish'));
 assert.deepEqual(find('squid jigging',{state:'Washington'}),['Tengu Charters','Seattle Nautic']);
 assert.deepEqual(find('Edmonds squidding'),['Tengu Charters']);
 assert.deepEqual(find('',{state:'Washington',species:'Squid',method:'Squid jigging'}),['Seattle Nautic']);
 assert.deepEqual(find('Edmonds squidding',{state:'Washington',method:'Squid jigging'}),[]);
 assert.deepEqual(find('Seattle squid',{state:'Washington',method:'Squid jigging'}),['Seattle Nautic']);
 assert.deepEqual(find('squid',{method:'Jigging'}),[]);
 const squid=raw.find(row=>row.operator==='Seattle Nautic'&&row.kind==='species'&&row.value==='Squid');
 const tenguSquid=raw.find(row=>row.operator==='Tengu Charters'&&row.kind==='species'&&row.value==='Squid');
 const legacySquid=approvedCharterOfferings([tenguSquid]);
 for(const term of ['squid jigging','Edmonds squid jigging','Edmonds squidding']){
  assert.equal(filterCharterOfferings(legacySquid,{...filters,query:term}).length,1,term);
  assert.equal(filterCharterOfferings(legacySquid,{...filters,query:term,method:'Squid jigging'}).length,0,term);
 }
 assert.equal(filterCharterOfferings(legacySquid,{...filters,method:'Squid jigging'}).length,0);
 const selectedSquid=url.parseDirectoryState('?state=Washington&method=Squid+jigging',[],legacySquid);
 assert.equal(selectedSquid.method,'Squid jigging');
 assert.equal(url.directoryUrl(selectedSquid),'/guides?state=Washington&method=Squid+jigging');
 assert.equal(approvedCharterOfferings([{...squid,relationship:{species:'Flounder',method:'Squid jigging'}}]).length,0);
 assert.deepEqual(find('Seattle squid',{state:'Oregon'}),[]);
 assert.deepEqual(find('Newport black cod'),['Yaquina Bay Charters']);
 assert.deepEqual(find('black cod Newport'),['Yaquina Bay Charters']);
 assert.deepEqual(find('sablefish Westport'),['Mutineer Charters']);
 assert.deepEqual(find('Newport black cod',{state:'Washington'}),[]);
 assert.deepEqual(find('black cod',{method:'Bottom fishing'}),[]);
 assert.deepEqual(find('Buoy 10 salmon',{state:'Washington',species:'Salmon',waterway:'Buoy 10'}),['Roam Yacht Charters']);
 assert.deepEqual(find('Ilwaco Buoy 10 salmon',{state:'Oregon'}),[]);
 assert.equal(filterCharterOfferings(charterOfferings,{...filters,query:'Garibaldi Buoy 10 salmon'},['Garibaldi']).length,0);
 assert.equal(filterCharterOfferings(charterOfferings,{...filters,query:'Garibaldi Buoy 10'},['Garibaldi']).length,0);
 assert.equal(filterCharterOfferings(charterOfferings,{...filters,query:'Buoy 10 Garibaldi'},['Garibaldi']).length,0);
 assert.deepEqual(find('Ilwaco Buoy 10'),['Roam Yacht Charters']);
 assert.deepEqual(find('Depoe Bay albacore'),['Tradewinds Charters']);
 assert.deepEqual(find('Ilwaco bottom fishing',{state:'Washington',method:'Bottom fishing'}),['Sea Breeze Charters']);
 assert.deepEqual(find('Astoria bottom fishing'),[]);
 assert.deepEqual(find('Neah Bay halibut'),['Fish Neah Bay','Excel Fishing Charters']);
 assert.deepEqual(find('Makah Marina bottom fishing'),['Fish Neah Bay']);
 assert.deepEqual(find('bottom fishing La Push Marina',{state:'Washington',method:'Bottom fishing'}),['KYS Outdoor Adventures','Top Notch Ocean Charters']);
 assert.deepEqual(find('La Push halibut',{state:'Oregon'}),[]);
 for (const term of ['Bandon halibut','Bandon tuna','Bandon bottom fishing']) {
  assert.deepEqual(find(term),['Prowler Charters'],term);
 }
 for (const term of ['Bandon albacore','Port Orford halibut','Port Orford bottom fishing']) {
  assert.deepEqual(find(term),[],term);
 }
 assert.deepEqual(find('Bandon',{method:'Bottom fishing'}),['Prowler Charters']);
 assert.deepEqual(find('Bandon',{species:'Albacore tuna'}),[]);
 const prowler=raw.find(offer=>offer.business_id==='prowler-charters-bandon');
 const publicPortUrl='https://www.portofbandon.com/prowler-charters';
 assert.equal(charterOfferings.find(offer=>offer.businessId===prowler.business_id).portAuthorityUrl,publicPortUrl);
 const projected=JSON.stringify(charterOfferings);
 for(const record of raw){
  for(const source of [record.source,record.departure_source,record.operator_source].filter(Boolean)){
   if(source.url!==publicPortUrl)assert.ok(!projected.includes(source.url),source.url);
  }
 }
 const mislabeled={...prowler,source:{...prowler.source,url:prowler.operator_source.url}};
 assert.equal(approvedCharterOfferings([mislabeled])[0].portAuthorityUrl,undefined);
 const duplicate={...raw[0],source:{...raw[0].source,url:'https://another-operator.example/booking'}};
 assert.equal(approvedCharterOfferings([raw[0],duplicate]).length,1);
 for (const patch of [{operator_source:undefined},{departure_source:undefined},{scope:'charter_operator_only'},{guide_id:'OG.0002422'}]) {
  assert.equal(approvedCharterOfferings([{...prowler,...patch}]).length,0);
 }
 for (const held of ['Sekiu bottom fishing','Neah Bay albacore','Neah Bay black cod','La Push albacore','La Push tuna']) {
  assert.deepEqual(find(held),[],held);
 }
 assert.equal(url.parseDirectoryState('?state=Washington&method=Bottom+fishing',[],charterOfferings).method,'Bottom fishing');
 assert.equal(url.parseDirectoryState('?state=Oregon&species=Tuna',[],charterOfferings).species,'Tuna');
 assert.equal(approvedCharterOfferings([{...raw.find(row=>row.scope==='operator_team'),departure_source:undefined}]).length,0);
 assert.equal(url.parseDirectoryState('?state=Washington&species=Salmon&water=Buoy+10',[],charterOfferings).waterway,'Buoy 10');
 assert.equal(url.parseDirectoryState('?state=Washington&species=Sablefish+(black+cod)',[],charterOfferings).species,'Sablefish (black cod)');
});
test('southern Oregon bottom fishing facts keep operator-team attribution and separate ports',()=>{
 const raw=JSON.parse(read('lib/approved-guide-attributes.json'));
 const ids=new Set(['OG.0003225','OG.0000544','OG.0002422']);
 const fishing=Array.from(approvedAttributes(raw,ids),fact=>[fact.guide_id,fact.location.city,fact.kind,fact.value,fact.offering_scope]);
 assert.deepEqual(fishing,[
  ['OG.0003225','Port Orford','method','Bottom fishing','operator_business'],
  ['OG.0002422','Bandon','method','Bottom fishing','operator_business'],
  ['OG.0000544','Port Orford','method','Bottom fishing','operator_business']
 ]);
 const entries=fishing.map(([id,city])=>({
  id,name:id,states:['Oregon'],areas:[],searchAliases:[],advertisedWaters:[],advertisedMethods:['Bottom fishing'],
  locatedOfferings:[{city,state:'OR',kind:'method',value:'Bottom fishing'}],
 }));
 const filters={state:'Oregon',sourceZone:'All areas',advertisedWater:'All advertised waters',query:'Port Orford',method:'Bottom fishing'};
 assert.deepEqual(Array.from(query.filterDirectoryEntries(entries,filters),entry=>entry.id),['OG.0000544','OG.0003225']);
 const lacey=raw.find(fact=>fact.guide_id==='OG.0000544');
 assert.equal(lacey.supporting_sources.find(source=>source.trip_label).url,'https://southcoasttours.net/tours/fish-forage-feast/');
 const rejected={...lacey,source:{...lacey.source,source_type:'port_authority'}};
 assert.equal(approvedAttributes([rejected],ids).length,0);
});
test('a port-qualified fishery search needs the location and target on the same guide fact',()=>{
 const base={states:['Oregon'],areas:['Garibaldi'],advertisedWaters:[],searchAliases:[],advertisedSpecies:['Albacore tuna']};
 const entries=[
  {...base,id:'OG.0000047',name:'One',advertisedSpecies:['Albacore tuna','Halibut'],locatedOfferings:[{city:'Garibaldi',state:'OR',kind:'species',value:'Albacore tuna'}]},
  {...base,id:'OG.0000050',name:'Two',locatedOfferings:[{city:'Garibaldi',state:'OR',kind:'species',value:'Halibut'}]},
 ];
 const filters={state:'All',sourceZone:'All areas',advertisedWater:'All advertised waters',query:'Garibaldi albacore'};
 assert.deepEqual(Array.from(query.filterDirectoryEntries(entries,filters),entry=>entry.id),['OG.0000047']);
 assert.deepEqual(Array.from(query.filterDirectoryEntries(entries,{...filters,query:'albacore Garibaldi',species:'Tuna'}),entry=>entry.id),['OG.0000047']);
 assert.equal(query.filterDirectoryEntries(entries,{...filters,species:'Halibut'}).length,0);
 assert.equal(query.filterDirectoryEntries(entries,{...filters,query:'Newport tuna'},['Newport']).length,0);
});
test('Charleston search aliases preserve Betty Kay’s generic tuna evidence and Mariner’s separate scope',()=>{
 const ids=new Set(['OG.0002615','OG.0002656']);
 const rows=approvedAttributes(JSON.parse(read('lib/approved-guide-attributes.json')),ids);
 const betty=rows.filter(row=>row.guide_id==='OG.0002615');
 const mariner=rows.filter(row=>row.guide_id==='OG.0002656');
 assert.equal(betty.length,3);
 assert.ok(betty.every(row=>row.offering_scope==='operator_business'&&row.location.city==='Charleston'&&row.location.aliases.includes('Coos Bay')));
 assert.equal(mariner.length,1);
 assert.equal(mariner[0].offering_scope,undefined);
 assert.equal(mariner[0].value,'Bottom fishing');
 const entry={id:'OG.0002615',name:'Kurt Smith',states:['Oregon'],areas:[],advertisedWaters:[],searchAliases:[],
  advertisedSpecies:['Tuna','Halibut'],advertisedMethods:['Bottom fishing'],
  locatedOfferings:betty.map(row=>({...row.location,kind:row.kind,value:row.value}))};
 const filters={state:'All',sourceZone:'All areas',advertisedWater:'All advertised waters'};
 assert.equal(query.filterDirectoryEntries([entry],{...filters,query:'Coos Bay tuna'}).length,1);
 assert.equal(query.filterDirectoryEntries([entry],{...filters,query:'tuna Charleston Harbor'}).length,1);
 assert.equal(query.filterDirectoryEntries([entry],{...filters,query:'Charleston albacore'}).length,0);
});
test('production dataset is separate from pending research',()=>{
 assert.ok(Array.isArray(JSON.parse(read('lib/approved-guide-attributes.json'))));
 for(const path of ['lib/guide-attributes-server.ts','lib/directory.ts','components/GuideEnrichmentPanel.tsx'])assert.doesNotMatch(read(path),/BATCH13_EXTENDED_PROPOSAL|BATCH13_SOURCE_REVIEW/);
});

test('method catalog stays selectable without coverage and approved fixtures populate species',async()=>{
 const React=(await import('react')).default;
 const {renderToStaticMarkup}=await import('react-dom/server');
 const {createRequire}=await import('node:module');
 const requireNode=createRequire(import.meta.url);
 const recovery=load('lib/directory-recovery.ts',{'./directory-query':query,'./directory-url':url});
 const charters=load('lib/charter-offerings.ts',{'./directory-query':query,'./trip-features/ports.mjs':portCatalog,'./trip-features/waters.mjs':waterCatalog});
 const canonical=load('lib/canonical-share.ts');
 const publicTrips=load('lib/public-captain-trips.ts',{
  './captain-fishing/catalog.mjs':fishingCatalog,'./trip-features/model.mjs':tripFeatures,
 });
 const publicRatings=load('lib/public-guide-ratings.ts');
 const emptyState={};
 vm.runInNewContext(ts.transpileModule(read('components/DirectoryEmptyState.tsx'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText,{exports:emptyState,require:name=>name==='@/lib/directory-recovery'?recovery:name.endsWith('.module.css')?{}:requireNode(name)});
 const exports={};
 const js=ts.transpileModule(read('components/UnifiedSearch.tsx'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;
 const dependencies={'./DirectoryPager':()=>null,'./useSponsoredGuides':{useSponsoredGuides:()=>new Set()},'./directoryCardDetails':cardDetails,'./useSuggestedListings':()=>({listings:[],unavailable:false}),'./MissingGuideLink':()=>null,'@/lib/directory-url':url,'@/lib/directory-query':query,'@/lib/charter-offerings':charters,
  '@/lib/canonical-share':canonical,'@/lib/public-captain-trips':publicTrips,'@/lib/public-guide-ratings':publicRatings,'@/lib/public-search-contributions':{},
  '@/lib/trip-features/context-options.mjs':await import('../lib/trip-features/context-options.mjs'),
  '@/lib/captain-fishing/catalog.mjs':fishingCatalog,'@/lib/trip-features/catalog.mjs':boatCatalog,'@/lib/trip-features/waters.mjs':waterCatalog,'./DirectoryEmptyState':emptyState,'./GuideSearchRating':{default:()=>null,__esModule:true},
  './DirectoryElectronicsFilters':{default:()=>null,__esModule:true},'./DirectoryTackleFilters':{default:()=>null,__esModule:true},'@/lib/trip-features/marine-electronics.mjs':marineElectronics};
 vm.runInNewContext(js,{exports,require:name=>name.endsWith('.module.css')?{}:dependencies[name]??requireNode(name)});
 const base={id:'OG.0000047',name:'Example',business:null,states:['Oregon'],areas:[],advertisedWaters:[],searchAliases:[],href:'/guides/example',source:'Oregon registry'};
 const empty=renderToStaticMarkup(React.createElement(exports.default,{entries:[base]}));
 assert.match(empty,/>Species/);
 assert.match(empty,/>Departure port or marina/);
 assert.match(empty,/<optgroup label="Methods">/);
 const crabTrip={jurisdiction:'OR',species:['Dungeness crab'],waters:[],methodIds:[],gearIds:[],months:[]};
 for(const source of ['captainEvidence','anglerTrips']){
  const row={...base,[source]:[crabTrip]};
  const markup=renderToStaticMarkup(React.createElement(exports.default,{entries:[row],tripDiscoveryEnabled:true}));
  assert.match(markup,/<option>Crabbing<\/option>/,source);
  assert.doesNotMatch(markup,/<option>Dungeness crab<\/option>/,source);
 }
 const discovery=renderToStaticMarkup(React.createElement(exports.default,{entries:[base],tripDiscoveryEnabled:true}));
 assert.match(empty,/>Gear<\/label>/);
 assert.ok(discovery.indexOf('>Species')<discovery.indexOf('>Departure port or marina'));
 assert.ok(discovery.indexOf('>Departure port or marina')<discovery.indexOf('>Search by guide, business, or keyword'));
 assert.ok(empty.indexOf('>More filters and gear')<empty.indexOf('>1 captain listing</'));
 assert.ok(empty.indexOf('>1 captain listing</')<empty.indexOf('class="guide-results"'));
 assert.ok(empty.indexOf('>More filters and gear')<empty.indexOf('>Gear</label>'));
 assert.match(empty,/Forward-facing sonar/);
 assert.doesNotMatch(empty,/<optgroup label="Gear">/);
 assert.match(empty,/>1 captain listing</);
 const present=renderToStaticMarkup(React.createElement(exports.default,{entries:[{...base,advertisedSpecies:['Salmon','Halibut'],advertisedMethods:['Fly fishing']}]}));
 assert.match(present,/>Species/);assert.match(present,/Fishing methods/);
 assert.match(present,/<optgroup label="Coast and Puget Sound"><option>Halibut<\/option><\/optgroup><optgroup label="Salmon and trout"><option>Salmon<\/option>/);
 for(const [state,id] of [['Oregon','OG.0000047'],['Washington','wa-001']]){
  const precise={...base,id,states:[state],advertisedSpecies:['Albacore tuna','Sablefish (black cod)','Flatfish']};
  const general={...base,id:state==='Oregon'?'OG.0000050':'wa-002',states:[state],advertisedSpecies:['Tuna','Flounder']};
  const rows=[precise,general];
  const html=renderToStaticMarkup(React.createElement(exports.default,{entries:rows}));
  const select=html.match(/<select[^>]*><option[^>]*>All species<\/option>[\s\S]*?<\/select>/)?.[0];
  assert.ok(select);assert.equal(select.match(/>Tuna<\/option>/g)?.length,1,state);
  assert.doesNotMatch(select,/>Albacore tuna<|>Flatfish</);
  const other=select.match(/<optgroup label="Other species">([\s\S]*?)<\/optgroup>/)?.[1];
  assert.match(other,/>Sablefish \(black cod\)<\/option>/);assert.match(other,/>Flounder<\/option>/);
  assert.equal(select.match(/<optgroup label="Other/g)?.length,1);
  for(const [species,ids] of [['Tuna',[precise.id,general.id]],['Albacore tuna',[precise.id]],['Flatfish',[precise.id,general.id]]]){
   const parsed=url.parseDirectoryState('?'+new URLSearchParams({state,species}),rows);
   assert.equal(parsed.species,species);
   assert.equal(new URL(url.directoryUrl(parsed),'https://fixture.invalid').searchParams.get('species'),species);
   assert.deepEqual(Array.from(query.filterDirectoryEntries(rows,{...parsed,sourceZone:'All areas',advertisedWater:'All advertised waters'}),row=>row.id).sort(),ids.sort());
  }
 }
});

test('browse departure and water stay independent and intersect on one documented trip',()=>{
 const base={id:'OG.0000047',name:'Example Guide',business:null,states:['Oregon'],areas:[],searchAliases:[],
  advertisedSpecies:['Chinook Salmon','Halibut'],advertisedWaters:['Fixture Bay']};
 const chinook={kind:'species',value:'Chinook Salmon',city:'Fixture Marina',state:'OR',relationship:{waterway:'Fixture Bay'}};
 const halibut={kind:'species',value:'Halibut',city:'Other Marina',state:'OR',relationship:{waterway:'Fixture Bay'}};
 const trip={jurisdiction:'OR',species:['Halibut'],waters:['Ocean'],ports:[{state:'OR',name:'Fixture Bay'}],methodIds:[],gearIds:[],months:[]};
 const listing={...base,fisheryOfferings:[chinook,halibut],anglerTrips:[trip]};
 const baseFilters={state:'Oregon',sourceZone:'All areas',advertisedWater:'Fixture Bay',departurePort:'Fixture Marina',query:'',strictWater:true};
 const find=patch=>query.filterDirectoryEntries([listing],{...baseFilters,...patch}).length;
 assert.equal(find({species:'Chinook Salmon'}),1);
 assert.equal(find({species:'Halibut'}),0);
 assert.equal(find({species:'Halibut',departurePort:'Other Marina'}),1);
 assert.equal(query.matchingAnglerTrips(listing,{...baseFilters,departurePort:'Fixture Bay'}).length,0);
 assert.equal(query.matchingAnglerTrips(listing,{...baseFilters,advertisedWater:'Ocean',departurePort:'Fixture Bay'}).length,1);
 const parse=search=>url.parseDirectoryState(search,[listing],[],false,true,true);
 assert.equal(parse('?water=Fixture+Marina').departurePort,'Fixture Marina');
 const selection=parse('?water=Fixture+Bay&port=Fixture+Marina&species=Chinook+Salmon');
 const address=url.directoryUrl(selection);
 assert.equal(address,'/guides?water=Fixture+Bay&port=Fixture+Marina&species=Chinook+Salmon');
 assert.equal(url.safeDirectoryReturn(address),address);
 assert.equal(parse('?port=Fixture+Marina&port=Other+Marina').unavailableFilter,true);
 const charters=load('lib/charter-offerings.ts',{'./directory-query':query});
 const offer={operator:'Fixture Charter',city:'Fixture Marina',state:'Oregon',species:'Chinook Salmon',waters:['Fixture Bay']};
 assert.equal(charters.filterCharterOfferings([offer],selection).length,1);
 assert.equal(charters.filterCharterOfferings([{...offer,operatorBaseOnly:true}],selection).length,0);
 assert.equal(charters.filterCharterOfferings([{...offer,waters:['Other Bay']}],selection).length,0);
});

test('next-ten pending candidates never reach the public loader',()=>{
 const pending=JSON.parse(read('docs/research/BATCH13_NEXT10_PENDING_CANDIDATES.json'));
 const ids=new Set(pending.attributes.map(x=>x.guide_id));
 assert.equal(pending.attributes.length,44);
 assert.ok(pending.attributes.every(x=>x.editorial_status==='pending'&&x.publication_approved===false));
 assert.equal(approvedAttributes(pending.attributes,ids).length,0);
 const waters=JSON.parse(read('docs/research/BATCH13_NEXT10_PENDING_WATERS.json')).waters;
 assert.equal(waters.length,13);assert.ok(waters.every(x=>!('kind' in x)&&x.editorial_status==='pending'&&x.publication_approved===false));
 assert.equal(approvedAttributes(waters,ids).length,0);
});

test('freshwater aliases expand broad categories in one direction only',()=>{
 for(const [term,labels,expected] of [
  ['tiger muskellunge',['Tiger muskie'],true],['musky',['Tiger muskie'],true],
  ['stripers',['Striped bass'],true],['freshwater bass',['Smallmouth bass'],true],
  ['bass',['Striped bass'],false],['smallmouth',['Bass'],false],
  ['trout',['Cutthroat trout'],true],['trout',['Steelhead'],false],['brown trout',['Trout'],false],
  ['steelhead trout',['Steelhead'],true],
  ['crab fishing',['Crabbing'],true],['crabbing',['Bottom fishing'],false],
 ]){
  assert.equal(query.matchesFisherySearch(term,labels),expected,term);
 }
});

test('freshwater evidence keeps scoped waters, original identities and participant-only observations',()=>{
 const raw=JSON.parse(read('lib/approved-guide-attributes.json'));
 const ids=new Set(['OG.0002254','OG.0003452','OG.0002472','OG.0002193','OG.0000315','OG.0002459','OG.0003297','OG.0000607',
  'OG.0001035','OG.0003166','OG.0000581','OG.0000359','OG.0000433','OG.0002741','wa-152']);
 const rows=approvedAttributes(raw,ids);
 const participant=rows.find(r=>r.guide_id==='OG.0000607'&&r.evidence_scope==='participant_reports');
 assert.equal(approvedAttributes([{...participant,trip_note:undefined}],ids).length,0);
 assert.equal(approvedAttributes([{...participant,fishery_jurisdiction:'WA'}],ids).length,0);
 const muskie=rows.find(r=>r.guide_id==='OG.0001035'&&r.value==='Tiger muskie');
 assert.equal(approvedAttributes([{...muskie,fishery_jurisdiction:'BC'}],ids).length,0);

 for(const id of ids)assert.ok(rows.some(row=>row.guide_id===id),id);
 const has=(id,label,where)=>rows.some(r=>r.guide_id===id&&r.value===label&&(where===undefined||r.relationship?.waterway===where||r.location?.city===where));
 assert.ok(has('OG.0002254','Steelhead'));
 assert.ok(has('OG.0003452','Steelhead'));
 assert.ok(has('OG.0000315','Crabbing','Hammond'));
 assert.ok(has('OG.0002193','Crabbing','Garibaldi'));
 assert.ok(has('OG.0002459','Crabbing','Pacific City'));
 assert.ok(has('OG.0000433','Clamming'));
 assert.ok(has('OG.0002741','Clamming'));
 assert.equal(query.matchesFisherySearch('clam digging',['Clamming']),true);
 assert.ok(has('OG.0000581','Striped bass','Coquille River'));
 assert.ok(has('wa-152','Smallmouth bass','Banks Lake'));
 assert.ok(has('wa-152','Largemouth bass','Potholes Reservoir'));
 assert.ok(has('wa-152','Trout','Lake Lenore'));
 assert.equal(has('OG.0000359','Striped bass'),false);
 assert.equal(has('OG.0002472','Crabbing'),false);
 assert.ok(rows.some(r=>r.guide_id==='OG.0002472'&&r.kind==='method'&&/crab/i.test(r.trip_note??'')));
 assert.ok(rows.some(r=>r.guide_id==='OG.0000607'&&r.evidence_scope==='participant_reports'));
 assert.ok(rows.some(r=>r.guide_id==='OG.0003297'&&r.evidence_scope==='participant_reports'));

 const base={areas:[],searchAliases:[],advertisedMethods:[],advertisedTrips:[]};
 const entries=[['OG.0001035','Oregon'],['wa-152','Washington']].map(([id,state])=>{
  const facts=rows.filter(r=>r.guide_id===id&&r.kind==='species');
  return {...base,id,name:id,states:[state],advertisedSpecies:facts.map(r=>r.value),
   advertisedWaters:facts.flatMap(r=>r.relationship?.waterway?[r.relationship.waterway]:[]),
   fisheryOfferings:facts.map(r=>({state:r.fishery_jurisdiction,kind:r.kind,value:r.value,relationship:r.relationship}))};
 });
 const filters={state:'Washington',sourceZone:'All areas',advertisedWater:'All advertised waters',query:'musky'};
 const found=(patch={})=>Array.from(query.filterDirectoryEntries(entries,{...filters,...patch}),entry=>entry.id);
 assert.deepEqual(found(),['OG.0001035','wa-152']);
 assert.deepEqual(found({identityOnly:true}),['wa-152']);
 assert.deepEqual(found({state:'Oregon'}),[]);
 assert.deepEqual(found({query:'Evergreen Reservoir musky'}),['wa-152']);
 assert.deepEqual(found({query:'Evergreen Reservoir trout'}),[]);
 assert.deepEqual(found({query:'',advertisedWater:'Evergreen Reservoir',species:'Trout'}),[]);
 assert.deepEqual(found({query:'',advertisedWater:'Lake Lenore',species:'Trout'}),['wa-152']);
 assert.equal(url.parseDirectoryState('?state=Washington&species=Tiger+muskellunge',entries).species,'Tiger muskie');
});

test('Lost Creek has one charter-only muskie listing with named waters and a separate business base',()=>{
 const {charterOfferings}=load('lib/charter-offerings-server.ts',{
  './approved-charter-offerings.json':JSON.parse(read('lib/approved-charter-offerings.json')),'./guide-attributes':evidence
 });
 const {filterCharterOfferings}=load('lib/charter-offerings.ts',{'./directory-query':query,'./trip-features/ports.mjs':portCatalog,'./trip-features/waters.mjs':waterCatalog});
 const find=term=>filterCharterOfferings(charterOfferings,{...url.DEFAULT_DIRECTORY_STATE,state:'Washington',query:term});
 for(const term of ['musky','Lake Mayfield tiger muskie','Lake Merwin muskellunge','Lake Tapps muskie']){
  const matches=find(term);
  assert.equal(matches.length,1,term);
  assert.equal(matches[0].namedGuide,'Mike Sturza');
  assert.equal(matches[0].operatorBaseOnly,true);
  assert.equal(matches[0].guideId,undefined);
 }
 assert.equal(find('Onalaska tiger muskie').length,0);
});

test('American shad is directly sourced without turning bait use or other fisheries into shad trips',()=>{
 const ids=new Set(['OG.0000785','OG.0001660','OG.0000315']);
 const raw=JSON.parse(read('lib/approved-guide-attributes.json'));
 const rows=approvedAttributes(raw,ids).filter(fact=>fact.value==='American shad');
 assert.equal(rows.length,3);
 assert.ok(rows.every(row=>row.evidence_scope==='operator_advertises'));
 assert.equal(query.matchesFisherySearch('shad',['American shad']),true);
 assert.equal(query.matchesFisherySearch('shad',['Sturgeon']),false);
 assert.equal(query.matchesFisherySearch('squid jigging',['Bottom fishing']),false);
});

test('legacy method links keep explicitly sourced gear while the gear key requires approved trips',()=>{
 const base={business:null,states:['Oregon'],areas:[],advertisedWaters:[],searchAliases:[]};
 const guides=[
  {...base,id:'og-test-1',name:'Rigging Outfit',advertisedMethods:['Trolling','Jigging','Electric reels','Downrigger','Automatic pot puller','Spey casting']},
  {...base,id:'og-test-2',name:'Electric Reels',advertisedSpecies:['Squid'],advertisedTrips:['Jigging']},
  {...base,id:'og-test-3',name:'Crab Pots',advertisedMethods:['Crabbing','Squid jigging','Crab ring fishing']},
 ];
 const charters=load('lib/charter-offerings.ts',{'./directory-query':query,'./trip-features/ports.mjs':portCatalog,'./trip-features/waters.mjs':waterCatalog});
 const offer={operator:'Fixture',state:'Oregon',city:'Newport'};
 const charterRows=[{...offer,method:'Automatic pot puller'},{...offer,operator:'Electric pot pullers',species:'Crab'}];
 const filters={state:'All',sourceZone:'All areas',advertisedWater:'All advertised waters',query:''};
 const ids=rows=>Array.from(rows,row=>row.id);
 const groups=query.directoryMethodGroups(['Electric reels','Spey casting','Crabbing','Trolling']);
 assert.ok(groups.methods.includes('Spey casting')&&groups.methods.includes('Crabbing'));
 assert.equal(groups.methods.filter(x=>x==='Trolling').length,1);
 assert.ok(groups.gear.includes('Electric reels')&&!groups.methods.includes('Electric reels'));
 for(const [alias,canonical] of [['on the troll','Trolling'],['jig fishing','Jigging']]){
  assert.deepEqual(ids(query.filterDirectoryEntries(guides,{...filters,query:alias})),['og-test-1'],alias);
  const parsed=url.parseDirectoryState('?method='+encodeURIComponent(alias),guides);
  assert.equal(parsed.method,canonical);
  assert.equal(url.parseDirectoryState(url.directoryUrl(parsed).split('?')[1],guides).method,canonical);
  assert.deepEqual(ids(query.filterDirectoryEntries(guides,{...filters,method:parsed.method})),['og-test-1']);
 }
 for(const term of ['power-assist reels','down rigger','electric downrigger','automatic pot pullers','crab pots','Crab rings']){
  assert.equal(query.filterDirectoryEntries(guides,{...filters,query:term}).length,0,term);
 }
 for(const [alias,gear] of [['power-assist reels','electric-fishing-reels'],['down rigger','downriggers']]){
  const linked=url.parseDirectoryState('?method='+encodeURIComponent(alias),guides);
  assert.equal(linked.gear,undefined);
  assert.deepEqual(ids(query.filterDirectoryEntries(guides,{...filters,method:linked.method})),['og-test-1']);
  assert.equal(query.filterDirectoryEntries(guides,{...filters,gear}).length,0);
 }
 const scoped={...guides[0],advertisedWaters:['Fixture Lake','Fixture River'],
  advertisedSpecies:['Coho Salmon','Sturgeon'],advertisedMethods:['Downrigger','Trolling'],
  fisheryOfferings:[
   {kind:'method',value:'Downrigger',state:'OR',city:'Fixture Lake',relationship:{waterway:'Fixture Lake',species:'Coho Salmon'}},
   {kind:'method',value:'Trolling',state:'OR',city:'Fixture River',relationship:{waterway:'Fixture River',species:'Sturgeon'}},
  ]};
 const linked={...filters,method:'Downriggers'};
 const scope=(entry,selection)=>ids(query.filterDirectoryEntries([entry],{...linked,...selection}));
 assert.deepEqual(scope(scoped,{advertisedWater:'Fixture Lake',species:'Coho Salmon'}),[scoped.id]);
 assert.deepEqual(scope(scoped,{advertisedWater:'Fixture River'}),[]);
 assert.deepEqual(scope(scoped,{species:'Sturgeon'}),[]);
 assert.deepEqual(scope({...scoped,fisheryOfferings:[]},{species:'Coho Salmon'}),[]);
 assert.deepEqual(scope(scoped,{query:'Fixture Lake'}),[scoped.id]);
 assert.deepEqual(scope(scoped,{query:'Fixture River'}),[]);
 assert.deepEqual(scope(scoped,{state:'Washington'}),[]);
 assert.deepEqual(scope(scoped,{gear:'downriggers'}),[]);
 const ordinarySonar={...scoped,advertisedMethods:['Sonar']};
 assert.deepEqual(scope(ordinarySonar,{method:'sonar'}),[scoped.id]);
 assert.deepEqual(scope(ordinarySonar,{method:'LiveScope'}),[]);
 assert.deepEqual(scope({...scoped,advertisedMethods:['LiveScope']},{method:'LiveScope'}),[]);
 assert.deepEqual(scope({...scoped,name:'Fish Finders Private Charters'},{method:'fishfinders'}),[]);
 const equippedCharter={...offer,method:'Electric downrigger',species:'Coho Salmon'};
 const savedGear={...url.DEFAULT_DIRECTORY_STATE,method:'Downriggers'};
 assert.equal(charters.filterCharterOfferings([equippedCharter],savedGear).length,1);
 assert.equal(charters.filterCharterOfferings([equippedCharter],{...savedGear,query:'Newport'}).length,1);
 assert.equal(charters.filterCharterOfferings([equippedCharter],{...savedGear,gear:'downriggers'}).length,0);
 assert.equal(url.parseDirectoryState('?method=unrecognized-gear',guides).method,'All methods');
 assert.equal(url.parseDirectoryState('?method=Spey+casting',guides).method,'Spey casting');
 const selected=url.parseDirectoryState('?method=electric+pot+puller',guides,charterRows);
 assert.equal(selected.unavailableFilter,true);
 assert.equal(charters.filterCharterOfferings(charterRows,selected).length,0);
 assert.equal(charters.filterCharterOfferings(charterRows,{...url.DEFAULT_DIRECTORY_STATE,query:'automatic pot puller'}).length,0);
 assert.equal(charters.charterSummary(charterRows[0]),undefined);
 assert.equal(charters.charterSummary({...offer,trip:'Clam digging',method:'Clam digging'}),'Clamming');
 const squid=[{...offer,operator:'Tengu Charters',city:'Edmonds',state:'Washington',species:'Squid'}];
 for(const query of ['squid jigging','Edmonds squid jigging','Edmonds squidding']){
  assert.equal(charters.filterCharterOfferings(squid,{...url.DEFAULT_DIRECTORY_STATE,query}).length,1,query);
  const selected=url.parseDirectoryState('?q='+encodeURIComponent(query)+'&method=Squid+jigging',[],squid);
  assert.equal(selected.method,'Squid jigging');
  assert.equal(charters.filterCharterOfferings(squid,selected).length,0,query);
 }
});

test('regional filter menu stays small and retains exact selections from existing URLs',()=>{
 const labels=query.directorySpeciesLabels(['Canary rockfish','Albacore tuna','Coho Salmon','White sturgeon','Burbot','Squid']);
 const menu=query.directorySpeciesMenu(labels,'Albacore tuna');
 const displayed=Array.from(menu.groups).flatMap(group=>Array.from(group.choices));
 assert.deepEqual(displayed,['Tuna','Rockfish','Squid','Sturgeon']);
 assert.equal(menu.selectedOnly,true);
 assert.equal(query.directorySpeciesMenu(labels,'Canary rockfish').selectedOnly,true);
 assert.equal(query.directorySpeciesMenu(labels,'American shad').selectedOnly,false);
 assert.equal(query.directorySpeciesMenu([], 'All species').groups.length,0);
 const entry={id:'wa-100',name:'Example',business:null,states:['Washington'],areas:[],advertisedWaters:[],searchAliases:[],
  advertisedSpecies:['Albacore tuna','Coho Salmon']};
 for(const [queryString,expected] of [['Albacore+tuna','Albacore tuna'],['Coho+Salmon','Coho Salmon']]){
  const selection=url.parseDirectoryState('?state=Washington&species='+queryString,[entry]);
  assert.equal(selection.species,expected);
  assert.match(url.directoryUrl(selection),new RegExp('species='+queryString.replace('+','\\+')));
 }
});

test('named regional targets never inherit broad claims, other targets or methods',()=>{
 for(const [term,labels,expected] of [
  ['rockfish',['Black rockfish'],true],['canary rockfish',['Rockfish'],false],
  ['rockfish',['Lingcod','Bottom fishing','Halibut'],false],['ling cod',['Rockfish'],false],
  ['groundfish',['Bottom fishing'],true],['bottom fishing',['Rockfish','Lingcod'],false],
  ['wiper',['Striped bass'],false],['lake whitefish',['Mountain whitefish'],false],
  ['razor clamming',['Clamming'],false],['spot prawns',['Shrimping'],false],
  ['shrimping',['Spot shrimp'],true],['black cod',['Pacific cod'],false],
  ['red-tailed surfperch',['Surfperch'],false],['Surf perch',['Redtail surfperch'],true],
  ['white sturgeon',['Sturgeon'],false],['sturgeon',['White sturgeon'],true],
  ['silver salmon',['Salmon'],false],['king salmon',['Chinook salmon'],true],
  ['kokanee',['Sockeye Salmon'],false],['squid jigging',['Flounder','Crabbing'],false],
 ]){
  assert.equal(query.matchesFisherySearch(term,labels),expected,term);
 }
});

test('the sourced EJ alias binds to the existing Big Energy profile without introducing a fishing fact',()=>{
 const raw=JSON.parse(read('lib/approved-guide-attributes.json'));
 const facts=approvedAttributes(raw,new Set(['OG.0004049']));
 assert.equal(facts.length,1);
 assert.equal(facts[0].kind,'person_name');
 assert.equal(facts[0].value,'EJ');
 assert.equal(facts[0].source.url,'https://bigenergy.fishing/meet-your-guide');
});

test('a complete sourced water query uses the exact water scope before fuzzy identity matching',()=>{
 const water='Wilson River',otherWater='Other River';
 const base={business:null,areas:[],searchAliases:[],advertisedWaters:[]};
 const advertised={...base,id:'OG.0000001',name:'Sourced Guide',states:['Oregon'],advertisedWaters:[water]};
 const surname={...base,id:'OG.0000002',name:'Hunter Wilson',states:['Oregon'],areas:['Columbia River']};
 const other={...base,id:'OG.0000003',name:'Other Guide',states:['Oregon'],advertisedWaters:[otherWater]};
 const outOfState={...base,id:'wa-999',name:'Washington Guide',states:['Washington'],advertisedWaters:[water],
  fisheryOfferings:[{state:'OR',kind:'method',value:'Trolling',relationship:{waterway:water}}]};
 const rows=[advertised,surname,other,outOfState];
 const filters={state:'Oregon',sourceZone:'All areas',advertisedWater:'All advertised waters',query:water,identityOnly:true};
 const ids=changes=>Array.from(query.filterDirectoryEntries(rows,{...filters,...changes}),row=>row.id);
 assert.deepEqual(ids({}),[advertised.id]);
 assert.deepEqual(ids({query:'  WILSON-RIVER  '}),[advertised.id]);
 assert.deepEqual(ids({query:'',advertisedWater:water}),[advertised.id]);
 assert.deepEqual(ids({state:'Washington'}),[]);
 assert.deepEqual(ids({advertisedWater:otherWater}),[]);
 assert.deepEqual(ids({query:'Hunter Wilson'}),[surname.id]);
 assert.equal(url.parseDirectoryState('?q=Wilson+River&state=Oregon',rows,[],true).query,water);
});

test('a typed water with method and species keeps the same sourced-offering checks as the dropdown',()=>{
 const water='Wilson River',otherWater='Other River';
 const make=(id,methodWater)=>({id,name:id,business:null,areas:[],searchAliases:[],states:['Oregon'],
  advertisedWaters:[water,otherWater],advertisedSpecies:['Steelhead'],advertisedMethods:['Fly fishing'],
  fisheryOfferings:[
   {state:'OR',kind:'species',value:'Steelhead',relationship:{species:'Steelhead',waterway:water}},
   {state:'OR',kind:'method',value:'Fly fishing',relationship:{species:'Steelhead',method:'Fly fishing',waterway:methodWater}},
  ]});
 const entries=[make('OG.0000001',water),make('OG.0000002',otherWater)];
 const filters={state:'Oregon',sourceZone:'All areas',advertisedWater:'All advertised waters',
  query:water,species:'Steelhead',method:'Fly fishing'};
 const ids=changes=>Array.from(query.filterDirectoryEntries(entries,{...filters,...changes}),row=>row.id);
 assert.deepEqual(ids({}),['OG.0000001']);
 assert.deepEqual(ids({query:'',advertisedWater:water}),['OG.0000001']);
});


test('every sourced fishery filter can also be supplied by a guide and an angler',()=>{
 const data=name=>JSON.parse(readFileSync('lib/'+name+'.json','utf8'));
 const captainTargets=new Set(data('guide-offerings/species'));
 const anglerTargets=new Set(reviewSpecies);
 const sourceSpecies=new Set(),sourceMethods=new Set();
 for(const row of [...data('approved-guide-attributes'),...data('approved-charter-offerings'),...data('directory-guide-tags')]){
  if(row.kind==='species')sourceSpecies.add(row.value);
  if(row.kind==='method')sourceMethods.add(row.value);
  if(row.relationship?.species)sourceSpecies.add(row.relationship.species);
  if(row.relationship?.method)sourceMethods.add(row.relationship.method);
 }
 for(const value of sourceSpecies){
  const label=query.canonicalFisheryLabel(value);
  assert.ok(captainTargets.has(label)&&anglerTargets.has(label),value);
 }
 for(const value of sourceMethods){
  if(['Crabbing','Clamming'].includes(value)){
   assert.ok(captainTargets.has(value)&&anglerTargets.has(value),value);
  }else{
   assert.ok(query.directoryCatalogMethodId(value),value);
  }
 }
});

test('boat, gear, species and geography intersect within each attributed trip',()=>{
 const guide={id:'OG.0003862',name:'Jerad Sorber',business:null,states:['Oregon'],areas:[],advertisedWaters:[],searchAliases:[]};
 const trip={jurisdiction:'OR',species:['Halibut'],waters:['or-wilson-river'],methodIds:[],gearIds:['forward-facing-sonar','covered-boat'],
  months:[6],boat:{make:'Hewescraft',model:'Sea Runner'}};
 const differentBoat={...trip,gearIds:['marine-radar','heated-boat'],boat:{make:'Duckworth',model:'18 Advantage'}};
 const reported={...trip,gearIds:['thermal-camera','gps-anchor'],boat:{make:'Hewescraft',model:'Sea Runner HT'}};
 const row={...guide,captainEvidence:[trip,differentBoat],anglerTrips:[reported]};
 const base={query:'',state:'Oregon',sourceZone:'All areas',advertisedWater:'Wilson River',species:'Halibut'};
 const count=patch=>query.filterDirectoryEntries([row],{...base,...patch}).length;
 assert.equal(count({gear:'ActiveTarget 2',features:['covered-boat'],boat:trip.boat}),1);
 assert.equal(count({gear:'marine-radar',features:['heated-boat'],boat:differentBoat.boat}),1);
 assert.equal(count({gear:'thermal-camera',features:['gps-anchor'],boat:reported.boat}),1);
 assert.equal(count({gear:'thermal-camera',features:['covered-boat'],boat:trip.boat}),0);
 assert.equal(count({gear:'marine-radar',features:['covered-boat']}),0);
 assert.equal(count({gear:'marine-radar',boat:trip.boat}),0);
 assert.equal(count({gear:'Fish finder',boat:trip.boat}),0);
 assert.equal(count({query:'Hewescraft Sea Runner'}),1);
 assert.equal(count({query:'Duckworth 18 Advantage',features:['covered-boat']}),0);

 const booked=url.parseDirectoryState('?gear=ActiveTarget+2&features=heated-boat,covered-boat&boatMake=Hewescraft&boatModel=Sea+Runner',[row]);
 assert.equal(booked.gear,'forward-facing-sonar');
 assert.deepEqual([...booked.features],['heated-boat','covered-boat']);
 assert.deepEqual(JSON.parse(JSON.stringify(booked.boat)),trip.boat);
 const href=url.directoryUrl(booked,'/guides');
 assert.equal(url.safeDirectoryReturn(href),href);
 assert.equal(url.parseDirectoryState('?boatMake=Hewescraft&boatModel=custom',[row]).unavailableFilter,true);
 assert.equal(url.parseDirectoryState('?features=covered-boat,custom',[row]).unavailableFilter,true);
 assert.equal(url.parseDirectoryState('?method=manual-downriggers',[row]).method,'Downriggers');
});

test('standalone boat models match each exact catalog make without taking over identity search',()=>{
 const row=(name,business,id,role,make,model,gearIds=[],jurisdiction='OR')=>({
  id,name,business,states:['Oregon'],areas:[],advertisedWaters:[],searchAliases:[],
  ...(role?{[role]:[{jurisdiction,species:[],waters:[],methodIds:[],gearIds,months:[],boat:{make,model}}]}:{}),
 });
 const hewes=row('Example One',null,'OG.0000001','captainEvidence','Hewescraft','Alaskan',['marine-radar']);
 const wooldridge=row('Example Two',null,'OG.0000002','anglerTrips','Wooldridge','Alaskan');
 const seaRunner=row('Example Three',null,'OG.0000003','captainEvidence','Hewescraft','Sea Runner');
 const hardtop=row('Example Four',null,'OG.0000004','anglerTrips','Hewescraft','Sea Runner HT');
 const wrongMake=row('Example Five',null,'OG.0000005','captainEvidence','Duckworth','Alaskan');
 const nameOverlap=row('Adventure',null,'OG.0000006');
 const businessOverlap=row('Example Seven','Adventure Outfitters','OG.0000007');
 const adventure=row('Example Eight',null,'OG.0000008','anglerTrips','Hewescraft','Adventure');
 const all=[hewes,wooldridge,seaRunner,hardtop,wrongMake,nameOverlap,businessOverlap,adventure];
 const filters={state:'All',sourceZone:'All areas',advertisedWater:'All advertised waters'};
 const ids=(term,extra={})=>Array.from(query.filterDirectoryEntries(all,{...filters,query:term,...extra}),item=>item.id);
 assert.deepEqual(ids('Alaskan'),[hewes.id,wooldridge.id]);
 assert.deepEqual(ids('Hewescraft Alaskan'),[hewes.id]);
 assert.deepEqual(ids('Alaskan',{gear:'marine-radar'}),[hewes.id]);
 assert.deepEqual(ids('Alaskan',{gear:'thermal-camera'}),[]);
 assert.deepEqual(ids('  SEA RUNNER  '),[seaRunner.id]);
 assert.deepEqual(ids('Sea Runner HT'),[hardtop.id]);
 assert.deepEqual(ids('Adventure'),[nameOverlap.id,businessOverlap.id,adventure.id]);
 assert.deepEqual(ids('Adventure',{identityOnly:true}),[nameOverlap.id,businessOverlap.id]);
});

test('first-timer fit, boat length, exact electronics and fishing water intersect on one trip',()=>{
 const source={id:'OG.0000047',name:'One Guide',business:null,states:['Oregon'],areas:[],advertisedWaters:[],searchAliases:[]};
 const trip=(facts={})=>({jurisdiction:'OR',species:['Steelhead'],waters:['or-wilson-river'],methodIds:[],gearIds:[],months:[],...facts});
 const fresh=trip({beginnerFriendly:true,boatLengthFt:16.1,electronicsIds:['garmin-livescope-plus'],gearIds:['trolling-rod-holders']});
 const longer=trip({beginnerFriendly:false,boatLengthFt:25.5,gearIds:['forward-facing-sonar','marine-radar','offshore-outboard-bracket']});
 const unknown=trip({boatLengthFt:19,electronicsIds:['raymarine-quantum-2']});
 const row={...source,captainEvidence:[fresh,longer],anglerTrips:[unknown]};
 const all={state:'All',sourceZone:'All areas',advertisedWater:'All advertised waters',query:''};
 const match=(filters,role='captain')=>query[role==='captain'?'matchingCaptainEvidence':'matchingAnglerTrips'](row,{...all,...filters});
 assert.deepEqual(Array.from(match({firstTimers:true})),[fresh]);
 assert.deepEqual(Array.from(match({firstTimers:true,minBoatLengthFt:16.1})),[fresh]);
 assert.equal(match({firstTimers:true,minBoatLengthFt:19}).length,0);
 assert.equal(match({firstTimers:true,features:['offshore-outboard-bracket']}).length,0);
 assert.deepEqual(Array.from(match({electronics:{categoryId:'forward-facing-sonar'}})),[fresh,longer]);
 assert.deepEqual(Array.from(match({electronics:{categoryId:'forward-facing-sonar',brand:'Garmin',productId:'garmin-livescope-plus'}})),[fresh]);
 assert.equal(match({electronics:{categoryId:'forward-facing-sonar',brand:'Lowrance'}}).length,0);
 assert.equal(match({electronics:{categoryId:'fishfinders'}}).length,0);
 assert.equal(match({gear:'marine-autopilot',electronics:{categoryId:'forward-facing-sonar'}}).length,0);
 assert.deepEqual(Array.from(match({firstTimers:true,advertisedWater:'Wilson River',electronics:{categoryId:'forward-facing-sonar'}})),[fresh]);
 assert.deepEqual(Array.from(match({electronics:{categoryId:'marine-radar',brand:'Raymarine'}},'angler')),[unknown]);
 assert.equal(match({firstTimers:true},'angler').length,0);
 assert.equal(match({minBoatLengthFt:20},'angler').length,0);
 assert.equal(query.filterDirectoryEntries([row],{...all,firstTimers:true,features:['marine-radar']}).length,0);
});

test('corrected captain feeds cannot infer removed sonar from editorial mentions or other equipment',()=>{
 const source={id:'OG.0000047',name:'Fixture guide',business:null,states:['Oregon'],areas:[],
  advertisedWaters:[],advertisedMethods:['LiveScope','Garmin LiveScope Plus'],searchAliases:[]};
 const corrected={jurisdiction:'OR',species:['Steelhead'],waters:['or-wilson-river'],
  methodIds:[],gearIds:['marine-radar'],months:[],beginnerFriendly:false};
 const row={...source,captainEvidence:[corrected],captainTrips:[corrected]};
 const all={state:'All',sourceZone:'All areas',advertisedWater:'All advertised waters',query:''};
 const matches=filters=>query.filterDirectoryEntries([row],{...all,...filters}).length;
 assert.equal(matches({gear:'marine-radar'}),1);
 for(const filters of [
  {query:'LiveScope'},{query:'Garmin LiveScope Plus'},{gear:'forward-facing-sonar'},
  {electronics:{categoryId:'forward-facing-sonar',productId:'garmin-livescope-plus'}},
 ])assert.equal(matches(filters),0,JSON.stringify(filters));
 const current={...row,captainEvidence:[{...corrected,electronicsIds:['garmin-livescope-plus']}]};
 assert.equal(query.filterDirectoryEntries([current],{...all,query:'Garmin LiveScope Plus'}).length,1);
 assert.equal(query.filterDirectoryEntries([{...row,business:'Garmin LiveScope Plus'}],
  {...all,query:'Garmin LiveScope Plus',identityOnly:true}).length,1);
});

test('identity lookups match guide or business names while directory URLs retain gear filters',()=>{
 const guide={id:'OG.0000047',name:'Fixture Guide',business:'Harbor Trips',searchAliases:['Fixture Angling'],
  states:['Oregon'],areas:[],advertisedWaters:['Wilson River'],captainEvidence:[{jurisdiction:'WA',
  species:[],waters:[],methodIds:[],gearIds:[],months:[],electronicsIds:['garmin-livescope-plus']}]};
 const identity={...guide,id:'wa-001',name:'Garmin LiveScope Plus',states:['Washington']};
 const rows=[guide,identity];
 const matches=(q,state='All')=>Array.from(query.findGuideIdentities(rows,q,state),row=>row.id);
 assert.deepEqual(matches('Garmin LiveScope Plus'),[identity.id]);
 assert.deepEqual(matches('Harbor Trips','Oregon'),[guide.id]);
 assert.deepEqual(matches('   '),[]);
 assert.deepEqual(matches('OG.0000047','Washington'),[]);
 assert.deepEqual(matches('Wilson River'),[]);
 assert.equal(url.parseDirectoryState('?q=Fixture+Guide&state=Alabama',rows).state,'All');
 const saved=url.parseDirectoryState('?q=Fixture+Guide&state=Oregon&gear=thermal-camera',rows);
 assert.equal(url.directoryUrl(saved),'/guides?q=Fixture+Guide&state=Oregon&gear=thermal-camera');
});

test('equipment bookmarks preserve exact constraints and reject inconsistent brand model or length',()=>{
 const search='?gear=forward-facing-sonar&features=trolling-rod-holders&firstTimers=1&minBoatLength=16.1&electronicsCategory=marine-radar&electronicsBrand=Raymarine&electronicsModel=raymarine-quantum-2';
 const state=url.parseDirectoryState(search,[],[],false,true);
 assert.equal(state.firstTimers,true);assert.equal(state.minBoatLengthFt,16.1);
 assert.deepEqual(JSON.parse(JSON.stringify(state.electronics)),{categoryId:'marine-radar',brand:'Raymarine',productId:'raymarine-quantum-2'});
 const href=url.directoryUrl(state,'/guides');
 assert.equal(href,'/guides'+search);assert.equal(url.safeDirectoryReturn(href),href);
 for(const query of ['?firstTimers=0','?minBoatLength=3.9','?minBoatLength=200.1','?minBoatLength=14.55','?minBoatLength=12&minBoatLength=13',
  '?electronicsModel=garmin-livescope-plus','?electronicsCategory=fishfinders&electronicsModel=garmin-livescope-plus',
  '?electronicsCategory=marine-radar&electronicsBrand=Raymarine&electronicsModel=simrad-halo20']){
  assert.equal(url.parseDirectoryState(query,[]).unavailableFilter,true,query);
 }
});

test('plain-language beginner searches require a Yes on the same captain or angler trip',()=>{
 const source={states:['Oregon'],business:null,areas:[],advertisedWaters:[],searchAliases:[]};
 const trip=(species,beginnerFriendly)=>({jurisdiction:'OR',species:[species],waters:[],methodIds:[],gearIds:[],months:[],beginnerFriendly});
 const entries=[
  {...source,id:'c',name:'Alex',captainEvidence:[trip('Halibut',true)]},
  {...source,id:'a',name:'Bea',anglerTrips:[trip('Trout',true),trip('Halibut',false)]},
  {...source,id:'n',name:'Cam',anglerTrips:[trip('Halibut',false)]},
  {...source,id:'u',name:'Dee',captainEvidence:[trip('Halibut',undefined)]},
  {...source,id:'b',name:'Ellis',business:'Beginner Friendly Charters'},
 ];
 const all={state:'All',sourceZone:'All areas',advertisedWater:'All advertised waters'};
 const ids=(text,extra={})=>Array.from(query.filterDirectoryEntries(entries,{...all,query:text,...extra}),entry=>entry.id);
 for(const phrase of ['beginner','Good with first timers','BEGINNER-FRIENDLY','first-time anglers']){
  assert.deepEqual(ids(phrase),['c','a']);
  assert.deepEqual(ids(phrase,{species:'Halibut'}),['c']);
 }
 assert.deepEqual(ids('Beginner Friendly Charters'),['b']);
 assert.deepEqual(ids('beginner friendly',{identityOnly:true}),['b']);
});

test('rod and reel queries match canonical facts on a single role and trip',()=>{
 const rod={brand:'Shimano',model:'Clarus Casting'};
 const reel={brand:'Shimano',model:'Stradic FM'};
 const trip=(patch)=>({jurisdiction:'OR',species:['Salmon'],waters:[],methodIds:[],gearIds:[],months:[],...patch});
 const entry=(id,patch)=>({id,name:'Guide '+id,business:null,states:['Oregon'],areas:[],advertisedWaters:[],searchAliases:[],
  source:'Oregon registry',href:'/guides/'+id,...patch});
 const rows=[
  entry('joined',{captainEvidence:[trip({rods:[rod],reels:[reel]})]}),
  entry('split',{captainEvidence:[trip({rods:[rod]}),trip({reels:[reel]})]}),
  entry('roles',{captainEvidence:[trip({rods:[rod]})],anglerTrips:[trip({reels:[reel]})]}),
  entry('brand',{anglerTrips:[trip({reels:[{brand:'Shimano'}],species:['Halibut']})]}),
  entry('editorial',{fishingTags:['Shimano Stradic FM']}),
 ];
 const defaults={state:'All',sourceZone:'All areas',advertisedWater:'All advertised waters',query:'',tackleDiscovery:true};
 const ids=patch=>[...query.filterDirectoryEntries(rows,{...defaults,...patch}).map(row=>row.id)].sort();
 assert.deepEqual(ids({rod,reel}),['joined']);
 assert.deepEqual(ids({query:'Shimano'}),['brand','joined','roles','split']);
 assert.deepEqual(ids({query:'Shimano reel'}),['brand','joined','roles','split']);
 assert.deepEqual(ids({query:'Clarus Casting rod'}),['joined','roles','split']);
 assert.deepEqual(ids({query:'Shimano Stradic FM',species:'Halibut'}),[]);
 assert.deepEqual(ids({query:'Shimano Stradic FM'}),['joined','roles','split']);
 assert.deepEqual(ids({reel:{brand:'Shimano'},species:'Halibut'}),['brand']);
 assert.deepEqual(ids({rod,reel,state:'Washington'}),[]);
 assert.equal(query.directoryTackleSelection('rod','Shimano','Stradic FM'),undefined);
 const search='?rodBrand=shimano&rodModel=Clarus+Casting&reelBrand=Shimano&reelModel=Stradic+FM';
 const state=url.parseDirectoryState(search,rows,[],false,true);
 assert.equal(state.rod.model,rod.model);
 assert.equal(state.reel.model,reel.model);
 const href=url.directoryUrl(state,'/guides');
 assert.equal(href,'/guides?rodBrand=Shimano&rodModel=Clarus+Casting&reelBrand=Shimano&reelModel=Stradic+FM');
 assert.equal(url.safeDirectoryReturn(href),href);
 assert.equal(url.parseDirectoryState('?rodModel=Stradic+FM',rows).unavailableFilter,true);
 assert.equal(url.parseDirectoryState('?rodBrand=Shimano&rodBrand=Okuma',rows).unavailableFilter,true);

 const literal=entry('name',{business:'Shimano'});
 assert.equal(query.filterDirectoryEntries([literal],{...defaults,query:'Shimano'})[0]?.id,'name');
 assert.equal(query.filterDirectoryEntries([literal],{...defaults,query:'Shimano',reel}).length,0);
});

test('public listing searches keep one source per outing across filters and location URL reload',()=>{
 const waterOuting={jurisdiction:'OR',beginnerFriendly:true,boatGearIds:['heated-boat','covered-boat'],waters:['or-buoy-10']};
 const portOuting={jurisdiction:'OR',beginnerFriendly:true,boatGearIds:['heated-boat','covered-boat'],departurePorts:['Garibaldi']};
 const entry={id:'OG.0000001',name:'Test Guide',business:null,states:['Oregon'],areas:['North Coast'],
  searchAliases:[],advertisedWaters:[],fisheryOfferings:[],editorialFacts:[waterOuting,portOuting]};
 const baseline={state:'Oregon',sourceZone:'All areas',advertisedWater:'All advertised waters',query:''};
 const matches=(patch,row=entry)=>query.filterDirectoryEntries([row],{...baseline,...patch}).length;
 for(const patch of [{firstTimers:true},{gear:'heated-boat'},{features:['covered-boat']},
  {method:'Heated boat',features:['covered-boat']},{query:'good for first timers'},{query:'heated boat'},
  {query:'Test Guide',firstTimers:true},{query:'Buoy10'},{query:'Garibaldi'},{advertisedWater:'or-buoy-10'},
  {advertisedWater:'Garibaldi'},{query:'good for first timers',advertisedWater:'Garibaldi'},
  {query:'Buoy10',firstTimers:true,gear:'covered-boat',features:['heated-boat']},{gear:'heated-boat',query:'Garibaldi'}]){
   assert.equal(matches(patch),1,JSON.stringify(patch));
 }
 for(const patch of [{state:'Washington',firstTimers:true},{advertisedWater:'wa-buoy-10'},{advertisedWater:'Tillamook Bay'},
  {advertisedWater:'Buoy 10',query:'Garibaldi'},{query:'Buoy10',advertisedWater:'Garibaldi'},
  {query:'Garibaldi',species:'Halibut'},{features:['marine-radar']},{firstTimers:true,month:3},
  {gear:'heated-boat',rod:{brand:'Shimano'}},{query:'heated boat',identityOnly:true}]){
   assert.equal(matches(patch),0,JSON.stringify(patch));
 }
 assert.deepEqual(Array.from(query.matchingEditorialFacts(entry,{...baseline,advertisedWater:'Garibaldi'})),[portOuting]);
 assert.deepEqual(Array.from(query.matchingEditorialFacts(entry,{...baseline,advertisedWater:'or-buoy-10'})),[waterOuting]);
 for(const role of ['matchingCaptainTrips','matchingCaptainEvidence','matchingAnglerTrips'])assert.equal(query[role](entry,baseline).length,0);
 for(const [discovery,location] of [[true,'or-buoy-10'],[true,'Garibaldi'],[false,'Buoy 10'],[false,'Garibaldi']]){
  const initial=url.parseDirectoryState('?state=Oregon&water='+encodeURIComponent(location),[entry],[],false,discovery);
  assert.equal(initial.waterway,location);
  const restored=url.parseDirectoryState(url.directoryUrl(initial).split('?')[1],[entry],[],false,discovery);
  assert.equal(restored.waterway,location);
 }
 const separate={...entry,editorialFacts:[{jurisdiction:'OR',beginnerFriendly:true},{jurisdiction:'OR',boatGearIds:['heated-boat']},
  {jurisdiction:'OR',departurePorts:['Garibaldi']}]};
 assert.equal(matches({firstTimers:true,gear:'heated-boat'},separate),0);
 assert.equal(matches({firstTimers:true,query:'Garibaldi'},separate),0);
 const realTrip={jurisdiction:'OR',waters:['or-buoy-10'],ports:[],methodIds:[],gearIds:[],species:['Halibut'],months:[]};
 for(const role of ['captainEvidence','anglerTrips']){
  const combined={...entry,[role]:[realTrip]};
  assert.equal(matches({advertisedWater:'Buoy 10',species:'Halibut'},combined),1);
  assert.equal(matches({gear:'heated-boat',species:'Halibut'},combined),0);
 }
});

test('regional tackle aliases and exact products stay distinct across guide and angler state facets',()=>{
 const xTroll={brand:'Okuma',model:'X-Troll Salmon Trolling Rods'};
 const exact={brand:'Okuma',model:'XT-C-992XH'};
 const rows=[
  {id:'or-captain',jurisdiction:'OR',captainEvidence:[exact]},
  {id:'wa-report',jurisdiction:'WA',anglerTrips:[xTroll]},
  {id:'wa-brand',jurisdiction:'WA',anglerTrips:[{brand:'Okuma'}]},
  {id:'wa-talon',jurisdiction:'WA',captainEvidence:[{brand:'Talon',model:'TRO104'}]},
  {id:'or-xcc',jurisdiction:'OR',anglerTrips:[{brand:'Lamiglas',model:'XCC934GH'}]},
  {id:'or-loomis',jurisdiction:'OR',anglerTrips:[{brand:'G. Loomis'}]},
 ].map(({id,jurisdiction,captainEvidence,anglerTrips})=>{
  const trip=rods=>({jurisdiction,rods,species:['Salmon'],waters:[],methodIds:[],gearIds:[],months:[]});
  return {id,name:'Guide '+id.replaceAll('-',' '),business:null,states:[jurisdiction==='OR'?'Oregon':'Washington'],
   areas:[],advertisedWaters:[],searchAliases:[],source:'Synthetic test',href:'/guides/'+id,
   captainEvidence:captainEvidence&&[trip(captainEvidence)],anglerTrips:anglerTrips&&[trip(anglerTrips)]};
 });
 const defaults={state:'All',sourceZone:'All areas',advertisedWater:'All advertised waters',query:'',tackleDiscovery:true};
 const ids=patch=>query.filterDirectoryEntries(rows,{...defaults,...patch}).map(row=>row.id).sort();
 assert.deepEqual(ids({query:'X-Troll rods'}),['or-captain','wa-report']);
 assert.deepEqual(ids({query:'Okuma X Troll',state:'Washington'}),['wa-report']);
 assert.deepEqual(ids({query:'XT-C-992XH'}),['or-captain']);
 assert.deepEqual(ids({rod:xTroll}),['or-captain','wa-report']);
 assert.deepEqual(ids({rod:exact,state:'Washington'}),[]);
 assert.deepEqual(ids({query:'Talon Rods'}),['wa-talon']);
 assert.deepEqual(ids({query:'Loomis'}),['or-loomis']);
 assert.deepEqual(ids({query:'XCC Kwik'}),['or-xcc']);
 assert.equal(query.directoryTackleSelection('rod','Talon Rods','X-Troll'),undefined);
 const state=url.parseDirectoryState('?rodBrand=Okuma&rodModel=X-Troll',rows,[],false,true);
 assert.deepEqual({...state.rod},xTroll);
 assert.equal(url.directoryUrl(state),'/guides?rodBrand=Okuma&rodModel=X-Troll+Salmon+Trolling+Rods');
});

test('exact rod holder evidence satisfies the broad search on the same trip only',()=>{
 const source={states:['Oregon'],areas:[],advertisedWaters:[],searchAliases:[],business:null};
 const trip=(gearId,species)=>({jurisdiction:'OR',species:[species],waters:[],months:[],methodIds:[],gearIds:[gearId]});
 const entries=[
  {...source,id:'exact',name:'One',captainEvidence:[trip('folbe-advantage-jr','Salmon')]},
  {...source,id:'generic',name:'Two',anglerTrips:[trip('trolling-rod-holders','Salmon'),trip('scotty-striker','Trout')]},
 ];
 const defaults={query:'',state:'All',sourceZone:'All areas',advertisedWater:'All advertised waters'};
 const ids=patch=>Array.from(query.filterDirectoryEntries(entries,{...defaults,...patch}),entry=>entry.id).sort();
 assert.deepEqual(ids({gear:'trolling-rod-holders',species:'Salmon'}),['exact','generic']);
 assert.deepEqual(ids({query:'Trolling rod holders'}),['exact','generic']);
 assert.deepEqual(ids({query:'Folbe Advantage Jr.'}),['exact']);
 assert.deepEqual(ids({gear:'folbe-advantage'}),[]);
 assert.deepEqual(ids({gear:'scotty-striker',species:'Salmon'}),[]);
});

test('browse summaries deduplicate within the same kind and retain both source jurisdictions',()=>{
 const {directoryCardListing,scopedCardSummaries}=cardDetails;
 const rows=[
  {jurisdiction:'OR',beginnerFriendly:true,boatGearIds:['heated-boat'],waters:['or-buoy-10'],departurePorts:['Port of Garibaldi']},
  {jurisdiction:'OR',boatGearIds:['heated-boat'],waters:['or-buoy-10','or-nehalem-bay'],departurePorts:['Garibaldi','Nehalem Bay']},
  {jurisdiction:'WA',boatGearIds:['covered-boat'],waters:['wa-buoy-10'],departurePorts:['Port Angeles Boat Haven']},
 ];
 const entry={id:'OG.0002193',name:'Card Test',business:null,states:['Oregon','Washington'],areas:[],searchAliases:[],
  editorialFacts:rows,advertisedWaters:['Buoy10','Pacific Ocean'],fisheryOfferings:[{state:'OR',relationship:{waterway:'Pacific Ocean'}}]};
 const baseline={state:'All',sourceZone:'All areas',advertisedWater:'All advertised waters',query:''};
 const facts=query.matchingEditorialFacts(entry,baseline);
 const summary=directoryCardListing(entry,facts,'All',entry.advertisedWaters);
 assert.deepEqual([...summary.waters],['Buoy 10 (OR)','Nehalem Bay','Buoy 10 (WA)','Pacific Ocean']);
 assert.deepEqual([...summary.ports],['Garibaldi','Nehalem Bay','Port Angeles Boat Haven']);
 assert.deepEqual([...summary.amenities],['Good for first-timers','Heated boat','Covered boat']);
 assert.equal(summary.hasFirstTimers('WA'),false);
 assert.equal(summary.hasGear('OR','covered-boat'),false);
 assert.equal(summary.hasWater({state:'WA',name:'Pacific Ocean'}),false);
 assert.equal(summary.hasPort('Garibaldi','WA'),false);
 const matching=patch=>query.filterDirectoryEntries([entry],{...baseline,...patch}).length;
 assert.equal(matching({state:'Oregon',firstTimers:true,features:['heated-boat']}),1);
 assert.equal(matching({state:'Washington',features:['covered-boat']}),1);
 assert.equal(matching({firstTimers:true,features:['covered-boat']}),0);
 assert.equal(matching({advertisedWater:'or-buoy-10',departurePort:'Port Angeles Boat Haven',strictWater:true}),0);
 const waterCap=directoryCardListing(entry,[],'Oregon',['Buoy10','Buoy 10','Wilson River','Wilson','Sandy River','Trask River']);
 assert.deepEqual([...waterCap.waters],['Buoy 10','Wilson River','Sandy River']);
 for(const [first,second] of [['OR','WA'],['WA','OR']]){
  const text=['','boat','boat','','radar','rod','reel'].map(summary=>({jurisdiction:first,summary}));
  text.push({jurisdiction:second,summary:'boat'});
  assert.deepEqual([...scopedCardSummaries(text,3)],['boat ('+first+', '+second+')','radar','rod']);
  assert.deepEqual([...scopedCardSummaries(text,2)],['boat ('+first+', '+second+')','radar']);
 }
});

test('river launches are selectable before a report and match only a departure on the same trip',()=>{
 const all={state:'All',sourceZone:'All areas',advertisedWater:'All advertised waters',strictWater:true};
 const base={name:'Guide',states:['Oregon'],business:null,areas:[],searchAliases:[],advertisedWaters:[]};
 const trip=(species,ports=[],waters=[])=>({jurisdiction:'OR',species:[species],waters,ports,methodIds:[],gearIds:[],months:[]});
 const fred={state:'OR',name:"Fred's Marina"};
 const entries=[
  {...base,id:'captain',captainEvidence:[trip('Salmon',[fred])]},
  {...base,id:'angler',anglerTrips:[trip('Halibut',[fred]),trip('Salmon')]},
  {...base,id:'water',captainEvidence:[trip('Salmon',[],[fred.name])]},
  {...base,id:'nothing'},
 ];
 for(const launch of portCatalog.riverDeparturePorts){
  const state=launch.state==='OR'?'Oregon':'Washington';
  const other=state==='Oregon'?'Washington':'Oregon';
  assert.ok(query.directoryDeparturePorts([],state,true).includes(launch.name));
  assert.ok(!query.directoryDeparturePorts([],other,true).includes(launch.name));
  for(const name of [launch.name,...launch.aliases]){
   assert.ok(query.matchesDeparturePort([launch.name],name));
   const params=new URLSearchParams({state,port:name});
   const selection=url.parseDirectoryState(params.toString(),[],[],false,true,true);
   assert.equal(selection.departurePort,name);
   assert.equal(selection.waterway,'All advertised waters');
  }
 }
 const find=(text,filters={})=>Array.from(query.filterDirectoryEntries(entries,{...all,query:text,...filters}),row=>row.id).sort();
 assert.deepEqual(find('Freds Marina'),['angler','captain']);
 assert.deepEqual(find('Fred’s Marina',{species:'Salmon'}),['captain']);
 assert.deepEqual(find('',{departurePort:fred.name,species:'Halibut'}),['angler']);
 assert.deepEqual(find('Sportcraft Landing'),[]);
 assert.deepEqual(find('Freds Marina',{departurePort:'Port of Kalama Marina'}),[]);
 assert.equal(query.matchesDeparturePort(['Chinook Landing Marina (Tacoma)'],'Chinook Landing Marine Park'),false);
 assert.equal(query.matchesDeparturePort(['Kalama River'],'Kalama Marina'),false);
 const candidates=(text,filters={})=>{
  const search={...all,query:text,...filters};
  const matching=query.filterDirectoryEntries(entries,search);
  const resolved=query.applyDirectoryWaterQuery(entries,search);
  return Array.from(query.sponsoredSearchCandidates(matching,resolved),row=>row.id);
 };
 assert.deepEqual(candidates('Freds Marina'),[]);
 assert.deepEqual(candidates('Fred’s Marina',{species:'Salmon'}),['captain']);
 assert.deepEqual(candidates('Sportcraft Landing',{species:'Salmon'}),[]);
});

test('sponsorship promotes only matching trips, with independent ordinary name and review search',()=>{
 const f={state:'All',sourceZone:'All areas',advertisedWater:'All advertised waters',query:'',tackleDiscovery:true};
 const guide=(id,name,trips)=>({id,name,business:null,searchAliases:[],areas:[],states:['Oregon'],advertisedWaters:[],anglerTrips:trips});
 const trip=(species,gearIds)=>({jurisdiction:'OR',species,gearIds,waters:[],methodIds:[],months:[]});
 const free=guide('OG.0000001','Amy',[trip(['Halibut'],['forward-facing-sonar'])]);
 const split=guide('OG.0000002','Brad',[trip(['Halibut'],[]),trip(['Salmon'],['forward-facing-sonar'])]);
 const paid=guide('OG.0000003','Zach',[trip(['Halibut'],['forward-facing-sonar'])]);
 const organic=[free,split,paid];
 const candidates=(opts)=>Array.from(query.sponsoredSearchCandidates(query.filterDirectoryEntries(organic,opts),opts));
 const combined={...f,species:'Halibut',gear:'forward-facing-sonar'};
 assert.deepEqual(candidates(combined),[free,paid]);
 assert.deepEqual(candidates({...combined,query:'LiveScope'}),[free,paid]);
 assert.deepEqual(candidates({...f,query:'halibut'}),organic);
 assert.deepEqual(candidates({...f,query:'Zach',species:'Halibut'}),[]);
 assert.deepEqual(candidates({...f,species:'Halibut',identityOnly:true}),[]);
 assert.deepEqual(candidates(f),[]);
 assert.deepEqual(Array.from(query.orderSponsoredMatches(organic,new Set([paid.id]))),[paid,free,split]);
 assert.equal(query.orderSponsoredMatches(organic,new Set()),organic);
 const inName=guide('OG.0000004','Talon Rods Outfitter',[trip(['Salmon'],[])]);
 assert.deepEqual(Array.from(query.sponsoredSearchCandidates([inName],{...f,query:'Talon rods'})),[]);
});

test('boat sponsorship requires the model and equipment on the same outing',()=>{
 const base={state:'All',sourceZone:'All areas',advertisedWater:'All advertised waters',query:''};
 const seaRunner={make:'Hewescraft',model:'Sea Runner'};
 const ht={make:'Hewescraft',model:'Sea Runner HT'};
 const trip=(boat,gearIds,boatLengthFt)=>({jurisdiction:'OR',species:[],waters:[],methodIds:[],months:[],boat,gearIds,boatLengthFt});
 const guide=(id,name,trips)=>({id,name,business:null,searchAliases:[],areas:[],states:['Oregon'],advertisedWaters:[],anglerTrips:trips});
 const exact=guide('OG.0000001','Amy',[trip(seaRunner,['marine-radar'],26)]);
 const split=guide('OG.0000002','Brad',[trip(seaRunner,[],20),trip(ht,['marine-radar'],28)]);
 const candidates=(filters)=>Array.from(query.sponsoredSearchCandidates(query.filterDirectoryEntries([exact,split],filters),filters));
 assert.deepEqual(candidates({...base,query:'Sea Runner',gear:'marine-radar'}),[exact]);
 assert.deepEqual(candidates({...base,boat:seaRunner,minBoatLengthFt:24}),[exact]);
 assert.deepEqual(candidates({...base,query:'Hewescraft Sea Runner',boat:ht}),[]);
 assert.deepEqual(candidates({...base,query:'Brad',boat:ht}),[]);
});

test('the virtual onboard toilet matches one explicit captain or angler answer on the selected trip',()=>{
 const trip=patch=>({jurisdiction:'OR',species:['Halibut'],waters:[],methodIds:[],gearIds:[],months:[],...patch});
 const entry=(id,patch)=>({id,name:'Guide '+id,business:null,states:['Oregon'],areas:[],advertisedWaters:[],searchAliases:[],
  source:'Oregon registry',href:'/guides/'+id,...patch});
 const rows=[
  entry('captain',{captainEvidence:[trip({onboardRestroom:true})]}),
  entry('angler',{anglerTrips:[trip({onboardRestroom:true})]}),
  entry('split',{captainEvidence:[trip({onboardRestroom:true,species:['Sturgeon']})],anglerTrips:[trip({onboardRestroom:false})]}),
  entry('legacy',{captainTrips:[{...trip({}),waterway:'Columbia River',launchArea:'Astoria',tripFeatures:{onboardRestroom:true}}]}),
  entry('unknown',{anglerTrips:[trip({boatLengthFt:50,gearIds:['covered-boat','heated-boat','onboard-restroom']})]}),
  entry('no',{captainEvidence:[trip({onboardRestroom:false,gearIds:['onboard-restroom']})]}),
 ];
 const filters={state:'Oregon',sourceZone:'All areas',advertisedWater:'All advertised waters',query:''};
 const ids=patch=>[...query.filterDirectoryEntries(rows,{...filters,...patch}).map(row=>row.id)].sort();
 for(const name of ['restroom','bathroom','marine head','onboard toilet','Onboard toilet (head)']){
  assert.equal(query.directorySearchGearOption(name)?.id,'onboard-restroom');
  assert.deepEqual(ids({query:name}),['angler','captain','legacy','split']);
 }
 for(const patch of [{gear:'onboard-restroom'},{features:['onboard-restroom']}]){
  assert.deepEqual(ids({...patch,species:'Halibut'}),['angler','captain','legacy']);
  assert.deepEqual(ids({...patch,state:'Washington'}),[]);
 }
 assert.equal(fishingCatalog.validFishingSelection([],['onboard-restroom']),false);
 assert.equal(fishingCatalog.selectableTripGearOptions().some(item=>item.id==='onboard-restroom'),false);
});

test('Charleston aliases share a single departure choice and retained URL while Portland and Rainier remain Oregon towns',()=>{
 const base={name:'Charter guide',states:['Oregon'],areas:[],business:null,source:'Oregon registry',href:'/guides/fixture',advertisedWaters:[],searchAliases:[]};
 const trip=(name,state='OR',species='Halibut')=>({jurisdiction:state,ports:[{state,name}],species:[species],waters:[],methodIds:[],gearIds:[],months:[]});
 const rows=[
  {...base,id:'source',fisheryOfferings:[{value:'Halibut',kind:'species',state:'OR',city:'Charleston',aliases:['Charleston Harbor','Charleston Marina','Coos Bay']}]},
  {...base,id:'reports',anglerTrips:[trip('Charleston Marina'),trip('Rainier','OR','Sturgeon')]},
  {...base,id:'approved',captainEvidence:[trip('Charleston Harbor'),trip('Portland','OR','Sturgeon')]},
  {...base,id:'facility',captainEvidence:[trip("Fred's Marina")]},
  {...base,id:'other',states:['Washington'],captainTrips:[{...trip('Portland','WA'),launchArea:'Portland',waterway:'Columbia River'}]},
 ];
 const all={state:'All',sourceZone:'All areas',advertisedWater:'All advertised waters',query:'',strictWater:true};
 const ids=patch=>Array.from(query.filterDirectoryEntries(rows,{...all,...patch}),row=>row.id).sort();
 const labels=query.directoryDeparturePorts(rows,'Oregon',true);
 assert.deepEqual(Array.from(labels).filter(n=>/^Charleston/i.test(n)),['Charleston']);
 for(const text of ['Charleston','Charleston Harbor','Charleston Marina','Charleston Boat Basin']){
  assert.deepEqual(ids({departurePort:text,species:'Halibut'}),['approved','reports','source']);
  assert.deepEqual(ids({query:text}),['approved','reports','source']);
  assert.deepEqual(ids({query:'Halibut '+text}),['approved','reports','source']);
  for(const key of ['port','water']){
   const selected=url.parseDirectoryState(new URLSearchParams({state:'Oregon',[key]:text}).toString(),rows,[],true,true,true);
   assert.equal(selected.departurePort,'Charleston');
   assert.equal(selected.waterway,'All advertised waters');
   assert.ok(url.directoryUrl(selected).includes('port=Charleston'));
  }
 }
 assert.equal(query.matchesDeparturePort(['Coos Bay'],'Charleston'),false);
 assert.ok(labels.includes("Fred's Marina"));
 assert.deepEqual(ids({departurePort:'Rainier',species:'Sturgeon'}),['reports']);
 assert.deepEqual(ids({departurePort:'Portland',species:'Sturgeon'}),['approved']);
 assert.deepEqual(ids({departurePort:'Portland',species:'Halibut'}),[]);
 for(const name of ['Rainier','Portland']){
  assert.equal(portCatalog.tripDeparturePorts.filter(p=>p.state==='OR'&&p.name===name).length,1);
  assert.equal(query.directoryDeparturePorts([],'Washington',true).includes(name),false);
  for(const key of ['port','water'])assert.equal(url.parseDirectoryState(new URLSearchParams({state:'Washington',[key]:name}).toString(),[],[],true,true,true).unavailableFilter,true);
 }
 const offers=load('lib/charter-offerings.ts',{'./directory-query':query});
 const charter={operator:'Example',city:'Charleston',state:'Oregon',species:'Halibut',portAliases:['Charleston Harbor','Charleston Marina']};
 assert.deepEqual(Array.from(query.charterDeparturePorts(charter)),['Charleston']);
 for(const queryText of ['Charleston','Charleston Harbor','Charleston Marina','Halibut Charleston Marina']){
  assert.deepEqual(Array.from(offers.filterCharterOfferings([charter,{...charter,operatorBaseOnly:true}],{...url.DEFAULT_DIRECTORY_STATE,query:queryText})),[charter]);
 }
});

test('one Columbia River choice finds either trip jurisdiction and keeps legacy reach links exact',()=>{
 const trip=(jurisdiction,water,species)=>({jurisdiction,waters:[water],species:[species],methodIds:[],gearIds:[],months:[]});
 const row=(id,kind,trips)=>({id,name:id,business:null,states:['Oregon'],areas:[],advertisedWaters:[],searchAliases:[],[kind]:trips});
 const rows=[
  row('a','anglerTrips',[trip('OR','or-lower-columbia-river','Salmon'),trip('OR','or-rogue-river','Steelhead')]),
  row('b','captainEvidence',[trip('WA','wa-columbia-river-estuary','Steelhead')]),
  row('c','anglerTrips',[trip('OR','or-columbia-river','Salmon')]),
  row('d','captainEvidence',[trip('WA','wa-buoy-10','Salmon')]),
  row('e','anglerTrips',[trip('WA','wa-hanford-reach','Steelhead')]),
 ];
 const filters={state:'All',sourceZone:'All areas',advertisedWater:'Columbia River',strictWater:true,query:''};
 const ids=overrides=>Array.from(query.filterDirectoryEntries(rows,{...filters,...overrides}),entry=>entry.id).sort();
 assert.deepEqual(ids({}),['a','b','c']);
 assert.deepEqual(ids({state:'Washington'}),['b']);
 assert.deepEqual(ids({species:'Steelhead'}),['b']);
 assert.deepEqual(ids({state:'Oregon',species:'Steelhead'}),[]);
 assert.deepEqual(ids({advertisedWater:'wa-columbia-river-estuary'}),['b']);
 assert.deepEqual(ids({advertisedWater:'or-columbia-river'}),['c']);
 assert.deepEqual(ids({advertisedWater:'or-columbia-river-estuary'}),[]);
 assert.deepEqual(ids({advertisedWater:'Buoy 10'}),['d']);
 assert.deepEqual(ids({query:'Columbia River',advertisedWater:'All advertised waters'}),['a','b','c']);
 const charter={operator:'Example',city:'Example',state:'Washington',waterway:'Columbia River estuary'};
 for(const enabled of [false,true]){
  const parse=search=>url.parseDirectoryState(search,[],[charter],false,enabled,true);
  assert.equal(parse('state=Washington&water=Columbia+River').waterway,'Columbia River');
  assert.equal(parse('water=or-columbia-river-estuary').waterway,'or-columbia-river-estuary');
  assert.equal(parse('state=Oregon&water=wa-columbia-river-estuary').unavailableFilter,true);
 }
});
