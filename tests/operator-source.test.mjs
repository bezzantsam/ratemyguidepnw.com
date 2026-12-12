import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const source=readFileSync('lib/guide-enrichment.ts','utf8');
const data=JSON.parse(readFileSync('lib/guide-enrichment.json','utf8'));
const exports={};
const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,esModuleInterop:true}}).outputText;
vm.runInNewContext(js,{exports,URL,require:name=>{if(name==='./guide-enrichment.json')return data;throw Error(name)}});

test('Rod’s trip details belong to his exact registry listing and preserve water and port roles',()=>{
 const guide=JSON.parse(readFileSync('lib/oregon-guides.json','utf8')).find(g=>g.registration==='OG.0002193');
 const {trips}=exports.listingDetailsFor(guide);
 const fit={jurisdiction:'OR',beginnerFriendly:true,boatGearIds:['heated-boat','covered-boat']};
 assert.deepEqual(trips.map(trip=>trip.facts),[{...fit,waters:['or-buoy-10']},{...fit,departurePorts:['Garibaldi']}]);
 assert.ok(trips.every(trip=>new URL(trip.source.url).protocol==='https:'));
 for(const changed of [{registration:'OG.9999999'},{name:'Someone else'},{business:'Other outfit'}]){
  assert.equal(exports.listingDetailsFor({...guide,...changed}),undefined);
 }
});

test('source records retain the evidence for advertised fishing waters',()=>{
 const evidence=exports.guideEnrichmentFor('OG.0002254');
 assert.ok(evidence.advertisedWaters.some(water=>water.sourceType==='operator_site'&&water.sourceUrl==='https://fishingwithbeck.com/salmon-fishing/'));
});
