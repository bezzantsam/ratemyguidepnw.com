import * as marineElectronics from '../lib/trip-features/marine-electronics.mjs';
import * as boatCatalog from '../lib/trip-features/catalog.mjs';
import * as portCatalog from '../lib/trip-features/ports.mjs';
import * as waterCatalog from '../lib/trip-features/waters.mjs';
import * as fishingCatalog from '../lib/captain-fishing/catalog.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

// Claims read from a public page (lib/guide-public-page-claims.json) are unverified. These tests pin what the
// file may contain, who it may attach to, how it is labelled, and that listings without a record are unchanged.
const read=path=>readFileSync(path,'utf8');
const json=path=>JSON.parse(read(path));
const plain=value=>JSON.parse(JSON.stringify(value));
function load(path,dependencies={}){
 const exports={};
 const js=ts.transpileModule(read(path),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,esModuleInterop:true}}).outputText;
 vm.runInNewContext(js,{exports,URL,URLSearchParams,Date,Set,Map,process:{env:{}},require:name=>{if(Object.hasOwn(dependencies,name))return dependencies[name];throw Error(name)}});
 return exports;
}
const forbidden=/https?:|www\.|\.(?:com|net|org|us|info|biz|fish|guide)\b|@|page_url|website|evidence|confidence|mailto|tel:/i;
const forbiddenContact=/\(\d{3}\)\s?\d{3}|\b\d{3}[-.\s]\d{3}[-.\s]\d{4}\b|[$€£]\s?\d/;
const holds=json('lib/guide-evidence-holds.json');
const published=json('lib/guide-public-page-claims.json');
const query=load('lib/directory-query.ts',{'./trip-features/marine-electronics.mjs':marineElectronics,'./trip-features/catalog.mjs':boatCatalog,'./trip-features/ports.mjs':portCatalog,'./trip-features/waters.mjs':waterCatalog,'./captain-fishing/catalog.mjs':fishingCatalog});
const reader=(records=published,holdData=holds)=>load('lib/guide-public-page-claims.ts',{'./guide-public-page-claims.json':records,'./guide-evidence-holds.json':holdData});

// The production directory graph, with the published claims or with none.
function directory(records){
 const modules=new Map();
 function loadLib(path){
  if(modules.has(path))return modules.get(path).exports;
  if(path.endsWith('.json'))return path==='lib/guide-public-page-claims.json'?records:json(path);
  const module={exports:{}};modules.set(path,module);
  const js=ts.transpileModule(read(path),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,esModuleInterop:true}}).outputText;
  vm.runInNewContext(js,{module,exports:module.exports,URL,URLSearchParams,Date,Set,Map,require:name=>{
   if(name==='./trip-features/ports.mjs')return portCatalog; if(name==='./trip-features/waters.mjs')return waterCatalog;
   if(name==='./captain-fishing/catalog.mjs')return fishingCatalog; if(name==='./trip-features/catalog.mjs')return boatCatalog;
   if(name==='./trip-features/marine-electronics.mjs')return marineElectronics;
   if(!name.startsWith('./'))throw new Error('unexpected dependency '+name);
   return loadLib('lib/'+name.slice(2)+(name.endsWith('.json')?'':'.ts'));
  }});
  return module.exports;
 }
 return plain(loadLib('lib/directory.ts').directoryEntries);
}
const withClaims=directory(published),withoutClaims=directory([]);
const registry=new Map([
 ...json('lib/oregon-guides.json').map(guide=>[guide.registration,{name:guide.name,business:guide.business}]),
 ...withoutClaims.filter(entry=>entry.id.startsWith('wa-')).map(entry=>[entry.id,{name:entry.name,business:entry.business}]),
]);

test('the dataset holds only labelled public fields: no address, evidence text, score or contact detail',()=>{
 const fields=['guide_id','expected_name','expected_business','source_kind','observed_on','species','waters','methods','seasons'];
 assert.ok(Array.isArray(published));
 for(const record of published){
  assert.deepEqual(Object.keys(record).filter(key=>!fields.includes(key)),[],record.guide_id);
  assert.match(record.source_kind,/^(operator_site|third_party_directory)$/);
  assert.match(record.observed_on,/^\d{4}-\d{2}-\d{2}$/);
 }
 // A listing's own name and business are already printed by the site; everything else is scanned.
 const text=JSON.stringify(published.map(({expected_name,expected_business,...rest})=>rest));
 assert.doesNotMatch(text,forbidden);
 assert.doesNotMatch(text,forbiddenContact);
 // The registry website column is never published; no host from it may appear here either.
 const hosts=new Set(json('lib/oregon-guides.json').flatMap(guide=>typeof guide.website==='string'&&guide.website.includes('.')
  ?[guide.website.toLowerCase().replace(/^https?:\/\//,'').replace(/^www\./,'').split(/[/?#]/)[0]]:[]).filter(host=>host.length>5));
 const lower=text.toLowerCase();
 assert.deepEqual([...hosts].filter(host=>lower.includes(host)),[]);
});

test('every record names one exact, unheld directory listing and uses only the existing vocabulary',()=>{
 const held=new Set(holds.held_guides.map(item=>item.guide_id));
 const methods=new Set(fishingCatalog.selectableFishingOptions('method').map(option=>option.label));
 const shown=new Set(withoutClaims.flatMap(entry=>entry.advertisedWaters));
 const seen=new Set();
 for(const record of published){
  assert.ok(!seen.has(record.guide_id),'one record per listing: '+record.guide_id);seen.add(record.guide_id);
  const listing=registry.get(record.guide_id);
  assert.ok(listing,record.guide_id+' is a public listing');
  assert.equal(record.expected_name,listing.name);assert.equal(record.expected_business,listing.business);
  assert.ok(!held.has(record.guide_id),record.guide_id+' is on the evidence hold list');
  assert.ok(record.species.length+record.waters.length+record.methods.length>0);
  for(const species of record.species){
   assert.ok(query.knownDirectorySpecies(species),species);
   assert.equal(query.canonicalFisheryLabel(species),species);
   assert.equal(query.directoryCatalogMethodId(species),undefined,species+' is a method');
  }
  for(const method of record.methods)assert.ok(methods.has(method),method);
  for(const water of record.waters){
   const place=waterCatalog.resolveFishingPlace(water,'OR')??waterCatalog.resolveFishingPlace(water,'WA');
   assert.ok((place&&place.name===water&&waterCatalog.namedWaterById(place.id))||shown.has(water),water);
   assert.ok(!holds.excluded_waterways.some(item=>item.guide_id===record.guide_id&&item.value.toLowerCase()===water.toLowerCase()),water);
  }
  for(const season of record.seasons??[]){
   assert.ok(record.species.includes(season.species),'season for a species the record does not list');
   assert.ok(season.months.length>0&&season.months.every(month=>Number.isInteger(month)&&month>=1&&month<=12));
  }
 }
});

test('the reader attaches a record only to the exact listing and respects both hold lists',()=>{
 const guide={id:'OG.9990001',name:'Fixture Guide',business:'Fixture Outfit'};
 const record={guide_id:guide.id,expected_name:guide.name,expected_business:guide.business,source_kind:'operator_site',observed_on:'2026-12-01',
  species:['Steelhead'],waters:['Rogue River','Held Lake'],methods:['Fly fishing'],seasons:[{species:'Steelhead',months:[12,1,2]}]};
 const claims=(records,target=guide,holdData={held_guides:[],excluded_waterways:[]})=>plain(reader(records,holdData).publicPageClaimsFor(target)??null);
 assert.deepEqual(claims([record]),{sourceKind:'operator_site',observedOn:'2026-12-01',species:['Steelhead'],waters:['Rogue River','Held Lake'],methods:['Fly fishing'],seasons:[{species:'Steelhead',months:[1,2,12]}]});
 assert.equal(claims([record],{...guide,name:'Other Name'}),null);
 assert.equal(claims([record],{...guide,business:null}),null);
 assert.equal(claims([record],{...guide,id:'OG.9990002'}),null);
 assert.equal(claims([record,{...record,species:['Walleye']}]),null,'two records for one listing publish neither');
 assert.equal(claims([{...record,page_url:'https://example.invalid/'}]),null,'an unknown field rejects the record');
 assert.equal(claims([{...record,waters:['see https://example.invalid/']}]),null);
 assert.equal(claims([{...record,source_kind:'verified'}]),null);
 assert.equal(claims([{...record,seasons:[{species:'Walleye',months:[5]}]}]),null);
 assert.equal(claims([{...record,seasons:[{species:'Steelhead',months:[13]}]}]),null);
 assert.equal(claims([record],guide,{held_guides:[{guide_id:guide.id,reason:'fixture'}],excluded_waterways:[]}),null);
 assert.deepEqual(claims([record],guide,{held_guides:[],excluded_waterways:[{guide_id:guide.id,value:'held lake'}]}).waters,['Rogue River']);
 // The production hold lists apply to the published file.
 for(const {guide_id} of holds.held_guides)assert.equal(reader().publicPageClaimsFor({id:guide_id,...registry.get(guide_id)}),undefined);
});

test('listings without a record are unchanged, and editorial facts are never replaced or reordered',()=>{
 assert.equal(withClaims.length,withoutClaims.length);
 const enriched=new Set(published.map(record=>record.guide_id));
 let untouched=0;
 withClaims.forEach((entry,index)=>{
  const before=withoutClaims[index];
  if(!entry.publicPageClaims){assert.deepEqual(entry,before);untouched++;return;}
  assert.ok(enriched.has(entry.id));
  const {publicPageClaims:claims,advertisedSpecies,advertisedMethods,advertisedWaters,...rest}=entry;
  const {advertisedSpecies:species=[],advertisedMethods:methods=[],advertisedWaters:waters,...restBefore}=before;
  assert.deepEqual(rest,restBefore,entry.id);
  assert.deepEqual(advertisedSpecies,[...species,...claims.species],entry.id);
  assert.deepEqual(advertisedMethods,[...methods,...claims.methods],entry.id);
  assert.deepEqual(advertisedWaters,[...waters,...claims.waters],entry.id);
  // A claim never repeats something an editorial source already says.
  assert.ok(!claims.species.some(value=>species.map(query.canonicalFisheryLabel).includes(value)),entry.id);
  assert.ok(!claims.waters.some(value=>waters.includes(value)),entry.id);
 });
 assert.equal(untouched,withClaims.length-withClaims.filter(entry=>entry.publicPageClaims).length);
 assert.ok(withClaims.some(entry=>entry.publicPageClaims)||published.length===0);
});

const all={state:'All',sourceZone:'All areas',advertisedWater:'All advertised waters',query:''};
const fixture=(id,claims,extra={})=>({id,name:'Guide '+id,business:null,states:[id.startsWith('wa-')?'Washington':'Oregon'],areas:[],searchAliases:[],href:'/guides/'+id,source:'fixture',
 advertisedWaters:[...(extra.waters??[]),...claims.waters],advertisedSpecies:[...(extra.species??[]),...claims.species],advertisedMethods:claims.methods,
 publicPageClaims:{sourceKind:'operator_site',observedOn:'2026-12-01',...claims}});
const rows=[
 fixture('OG.9990001',{species:['Steelhead','Chinook Salmon'],waters:['Rogue River'],methods:['Fly fishing'],seasons:[{species:'Steelhead',months:[1,2,12]}]}),
 fixture('wa-990',{species:['Walleye'],waters:['Banks Lake'],methods:[]}),
 {id:'OG.9990003',name:'Plain Listing',business:null,states:['Oregon'],areas:[],advertisedWaters:[],searchAliases:[],href:'/guides/og-9990003',source:'fixture'},
];
const ids=filters=>Array.from(query.filterDirectoryEntries(rows,{...all,...filters}),entry=>entry.id);

test('the existing species, water and method filters find a listing through its claims',()=>{
 assert.deepEqual(ids({species:'Steelhead'}),['OG.9990001']);
 assert.deepEqual(ids({species:'Salmon'}),[],'a broad label is not invented for a specific one the site does not group');
 assert.deepEqual(ids({species:'Chinook Salmon'}),['OG.9990001']);
 assert.deepEqual(ids({species:'Walleye',state:'Washington'}),['wa-990']);
 assert.deepEqual(ids({advertisedWater:'Rogue River'}),['OG.9990001']);
 assert.deepEqual(ids({method:'Fly fishing'}),['OG.9990001']);
 assert.deepEqual(ids({query:'steelhead'}),['OG.9990001']);
 assert.deepEqual(ids({query:'walleye banks'}),['wa-990']);
 // A fragment of a name search ("T.J.") never reaches a listing through a word that only a claim supplies.
 for(const fragment of ['ba','r','fl','ch','ro','f b'])assert.deepEqual(ids({query:fragment}),[],fragment);
 assert.deepEqual(ids({query:'steel'}),['OG.9990001']);
 assert.deepEqual(ids({query:'rog'}),['OG.9990001']);
 assert.deepEqual(ids({species:'Halibut'}),[]);
 // The page never said which species is fished on which water, so the strict browse pairing stays empty.
 assert.deepEqual(ids({species:'Steelhead',advertisedWater:'Rogue River',strictWater:true}),[]);
});

test('a month filter matches only months the page states for a species, never a water or method pairing',()=>{
 assert.deepEqual(ids({month:1}),['OG.9990001']);
 assert.deepEqual(ids({month:1,species:'Steelhead'}),['OG.9990001']);
 assert.deepEqual(ids({month:6}),[]);
 assert.deepEqual(ids({month:1,species:'Chinook Salmon'}),[]);
 assert.deepEqual(ids({month:1,advertisedWater:'Rogue River'}),[]);
 assert.deepEqual(ids({month:1,method:'Fly fishing'}),[]);
 assert.deepEqual(ids({month:1,state:'Washington'}),[]);
 assert.equal(query.matchingPublicPageSeasons(rows[0],{...all}).length,0,'not consulted without a month filter');
 assert.equal(query.publicPageMonths([1,2,12]),'Dec–Feb');
 assert.equal(query.publicPageMonths([4,6,7,8,9,10]),'Apr, Jun–Oct');
 assert.equal(query.publicPageMonths([1,2,3,4,5,6,7,8,9,10,11,12]),'Year-round');
});

test('every surface labels the claims as advertised and not verified',()=>{
 for(const kind of ['operator_site','third_party_directory']){
  const label=query.publicPageClaimsLabel(kind),note=query.publicPageClaimsNote({sourceKind:kind,observedOn:'2026-12-01'});
  for(const text of [label,note]){
   assert.match(text,/not verified/i);
   assert.doesNotMatch(text.replace(/has not verified|not verified|not a licence check|not an endorsement|not a statement from the captain/gi,''),/verif|licen[cs]|endors|confirmed|captain/i,text);
  }
  assert.match(note,/as read on 2026-12-01/);
 }
 assert.match(query.publicPageClaimsLabel('operator_site'),/guide’s own website/);
 assert.doesNotMatch(query.publicPageClaimsLabel('third_party_directory'),/own website/);
 const card=read('components/UnifiedSearch.tsx'),profile=read('components/GuideEnrichmentPanel.tsx');
 assert.match(card,/publicPageClaimsLabel\(claims\.sourceKind\)/);
 assert.match(card,/fishingLabels=labels\.filter\(label=>!outfitterLabels\.includes\(label\)&&!claimed\.has\(label\)\)/,'claims are not printed on the Fishing line');
 assert.match(card,/const waters=claims\?allWaters\.filter\(water=>!claims\.waters\.includes\(water\)\):allWaters/,'claims are not printed on the Waters line');
 assert.match(profile,/Advertised fishing, not verified/);
 assert.match(profile,/publicPageClaimsNote\(claims\)/);
 // The profile never links to, or prints, where a claim was read.
 for(const source of [card,profile,read('lib/guide-public-page-claims.ts')])assert.doesNotMatch(source,/claims\.(?:url|page|source[A-Z]\w*Url|website)/);
});
