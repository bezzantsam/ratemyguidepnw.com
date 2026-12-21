import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import ts from 'typescript';
import * as gear from '../lib/captain-fishing/catalog.mjs';
import * as ports from '../lib/trip-features/catalog.mjs';
import * as places from '../lib/trip-features/waters.mjs';
import * as marineElectronics from '../lib/trip-features/marine-electronics.mjs';
import * as tripFeatures from '../lib/trip-features/model.mjs';
import * as species from '../lib/guide-offerings/review-species.mjs';

const code=ts.transpileModule(readFileSync(new URL('../lib/public-search-contributions.ts',import.meta.url),'utf8'),
  {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const dependencies={'./captain-fishing/catalog.mjs':gear,'./trip-features/catalog.mjs':ports,
  './trip-features/marine-electronics.mjs':marineElectronics,'./trip-features/model.mjs':tripFeatures,
  './trip-features/waters.mjs':places,'./guide-offerings/review-species.mjs':species};
const report={jurisdiction:'WA',species:['Halibut'],waterwayId:'wa-quinault-river',waters:['Quinault River'],
  areas:[],methodIds:['trolling'],gearIds:['downriggers'],months:[2],ports:[]};
const row=(sourceJurisdiction,sourceId,trip)=>({sourceJurisdiction,sourceId,trip});
const or='OG.0000047',wa='wa-001';
function client(reply) {
  const requests=[], exports={};
  runInNewContext(code,{exports,require:name=>dependencies[name],fetch:async(url,options)=>{
    const body=JSON.parse(options.body);requests.push(body);
    assert.equal(url,'/api/launch'); assert.equal(options.credentials,'same-origin');assert.equal(options.mode,'same-origin');assert.equal(options.cache,'no-store');
    assert.deepEqual(Object.keys(options.headers),['Content-Type']);
    if(body.operation==='public_captain_trip_evidence'){
      assert.deepEqual(Object.keys(body).sort(),['afterSourceId','jurisdiction','limit','operation']);
    }else{
      assert.deepEqual(Object.keys(body).sort(),['afterCursor','jurisdiction','limit','operation']);
      assert.equal(body.operation,'public_trip_evidence');
    }
    return {ok:true,json:()=>reply(body)};
  }});
  return {requests,read:role=>exports.fetchPublicSearchContributions(new AbortController().signal,role)};
}

test('public batches use source identity, keep trip location and limit retained fields',async()=>{
  const port=ports.saltwaterPorts.find(value=>value.state==='WA');
  const withPort={...report,ports:[{state:port.state,name:port.name}],photo:'private-marker',body:'private-marker'};
  const {read,requests}=client(({jurisdiction})=>({items:jurisdiction==='OR'?[row('OR',or,withPort),
    row('OR',or,{...report,waterwayId:'wa-olympic-peninsula',waters:[],areas:['Olympic Peninsula'],species:['Striped bass']})]:[],nextCursor:null}));
  const index=await read();
  assert.equal(requests.length,2);assert.deepEqual([...index.unavailable],[]);
  assert.equal(index.byGuide.get('WA:'+or),undefined);
  const terms=index.byGuide.get('OR:'+or);
  assert.equal(terms.length,2);assert.equal(terms[0].jurisdiction,'WA');assert.deepEqual([...terms[0].waters],['wa-quinault-river']);
  assert.deepEqual([...terms[1].waters],['wa-olympic-peninsula']);
  assert.equal(terms[0].ports[0].name,port.name);assert.equal(JSON.stringify(terms).includes('private-marker'),false);
});

test('invalid joins and repeated cursors discard that source state and retain complete independent data',async()=>{
  let reads=0;
  const cursor=or+'~'+'b'.repeat(64);
  const {read}=client(({jurisdiction,afterCursor})=>{
    if(jurisdiction==='WA')return {items:[row('WA',wa,report)],nextCursor:null};
    reads++;assert.equal(afterCursor,reads===1?null:cursor);
    return {items:Array.from({length:100},()=>row('OR',or,report)),nextCursor:cursor};
  });
  const index=await read();assert.equal(reads,2);assert.deepEqual([...index.unavailable],['OR']);
  assert.deepEqual([...index.byGuide.keys()],['WA:'+wa]);
  const bad=client(({jurisdiction})=>({items:jurisdiction==='OR'?[row('WA',wa,report)]:[],nextCursor:null}));
  assert.deepEqual([...(await bad.read()).unavailable],['OR']);
});

test('a malformed place, species or unlisted private port cannot become a public facet',async()=>{
  const {read}=client(({jurisdiction})=>({items:jurisdiction==='WA'?[
    row('WA',wa,{...report,waterwayId:null}),row('WA',wa,{...report,waters:['Cook Creek']}),
    row('WA',wa,{...report,species:['private prose']}),row('WA',wa,{...report,ports:[{state:'WA',name:'private dock'}]}),
    row('WA',wa,{...report,waterwayId:'or-wilson-river',waters:['Wilson River']}),
  ]:[],nextCursor:null}));
  assert.equal((await read()).byGuide.size,0);
});

test('Oregon keyset advances from a base ID to an exact suffixed ID',async()=>{
  const suffix=or+'.F&F';
  const first=or+'~'+'a'.repeat(64),second=suffix+'~'+'a'.repeat(64);
  const {read}=client(({jurisdiction,afterCursor})=>{
    if(jurisdiction==='WA'||afterCursor===second)return {items:[],nextCursor:null};
    const source=afterCursor===null?or:suffix;
    return {items:Array.from({length:100},()=>row('OR',source,report)),nextCursor:source===or?first:second};
  });
  const index=await read();
  assert.deepEqual([...index.unavailable],[]);
  assert.equal(index.byGuide.get('OR:'+or).length,100);
  assert.equal(index.byGuide.get('OR:'+suffix).length,100);
});


test('captain paging advances by approved source through empty pages and preserves multiple months',async()=>{
  const guideTrip={...report,months:[2,6],title:'not public search evidence',price:42};
  const next=or+'.F&F';
  const {read,requests}=client(({jurisdiction,afterSourceId})=>{
    if(jurisdiction==='WA')return {items:[row('WA',wa,guideTrip)],nextCursor:null};
    if(afterSourceId===null)return {items:[],nextCursor:or};
    if(afterSourceId===or)return {items:[row('OR',next,guideTrip)],nextCursor:next};
    return {items:[],nextCursor:null};
  });
  const index=await read('captain');
  assert.deepEqual([...index.unavailable],[]);
  assert.equal(index.byGuide.get('OR:'+or),undefined);
  for(const key of ['OR:'+next,'WA:'+wa]){
    const [trip]=index.byGuide.get(key);
    assert.deepEqual([...trip.months],[2,6]);
    assert.equal(Object.hasOwn(trip,'title'),false);
    assert.equal(Object.hasOwn(trip,'price'),false);
  }
  assert.equal(requests.filter(request=>request.jurisdiction==='OR').length,3);
  const invalid=client(({jurisdiction})=>({items:jurisdiction==='OR'?Array.from({length:9},()=>row('OR',or,guideTrip)):[],nextCursor:null}));
  assert.deepEqual([...(await invalid.read('captain')).unavailable],['OR']);
  const repeated=client(({jurisdiction,afterSourceId})=>jurisdiction==='OR'
    ? {items:[row('OR',or,guideTrip)],nextCursor:afterSourceId===null?or:null}
    : {items:[row('WA',wa,guideTrip)],nextCursor:null});
  const partial=await repeated.read('captain');
  assert.deepEqual([...partial.unavailable],['OR']);
  assert.deepEqual([...partial.byGuide.keys()],['WA:'+wa]);
});

test('both role feeds keep only known boat facts on their original trip rows',async()=>{
  const {read}=client(({jurisdiction})=>({items:jurisdiction==='WA'?[
    row('WA',wa,{...report,boat:{brand:'Hewescraft',model:'Sea Runner',vesselId:'private-vessel'}}),
    row('WA',wa,{...report,boat:{brand:'Duckworth',model:'private-model'}}),
    row('WA',wa,{...report,boat:{brand:'private-brand',model:'private-model'}}),
    row('WA',wa,{...report,waterwayId:null,waters:[],species:[],methodIds:[],gearIds:[],months:[],boat:{brand:'Allied Boats'}}),
  ]:[],nextCursor:null}));
  for(const role of ['angler','captain']){
    const trips=(await read(role)).byGuide.get('WA:'+wa);
    assert.deepEqual(JSON.parse(JSON.stringify(trips.map(trip=>trip.boat))),
      [{make:'Hewescraft',model:'Sea Runner'},{make:'Duckworth'},null,{make:'Allied Boats'}]);
    assert.doesNotMatch(JSON.stringify(trips),/private/);
  }
});

test('narrow evidence retains explicit true, false and valid length with only canonical electronics IDs',async()=>{
  const facts={jurisdiction:'WA',species:[],waterwayId:null,waters:[],areas:[],methodIds:[],gearIds:[],months:[],ports:[]};
  const {read}=client(({jurisdiction})=>({items:jurisdiction==='WA'?[
    row('WA',wa,{...facts,boatLengthFt:22.1,beginnerFriendly:false,electronicsIds:['garmin-livescope-plus'],actorId:'private'}),
    row('WA',wa,{...facts,beginnerFriendly:true}),
    row('WA',wa,{...facts,boatLengthFt:4,electronicsIds:['raymarine-quantum-2','raymarine-quantum-2']}),
    row('WA',wa,{...facts,boatLengthFt:200.1,beginnerFriendly:'false',electronicsIds:['custom-private']}),
  ]:[],nextCursor:null}));
  for(const role of ['captain','angler']){
    const trips=(await read(role)).byGuide.get('WA:'+wa);
    assert.equal(trips.length,3);
    assert.equal(trips[0].boatLengthFt,22.1);assert.equal(trips[0].beginnerFriendly,false);
    assert.deepEqual([...trips[0].electronicsIds],['garmin-livescope-plus']);
    assert.equal(trips[1].beginnerFriendly,true);assert.equal(trips[1].boatLengthFt,undefined);
    assert.equal(trips[2].boatLengthFt,4);assert.equal(trips[2].beginnerFriendly,undefined);assert.equal(trips[2].electronicsIds,undefined);
    assert.doesNotMatch(JSON.stringify(trips),/private/);
  }
});

test('tackle options retain only bounded canonical same-kind facts on each evidence row',async()=>{
 const payload={
  ...report,rods:[{brand:'Shimano',model:'Clarus Casting',price:99},{brand:'Shimano',model:'Stradic FM'},
   {brand:'Private custom rod',model:'Private number'},{brand:'Shimano',model:'Clarus Casting'}],
  reels:[{brand:'Shimano',model:'Stradic FM',serial:'private'},{brand:'Shimano',model:['not canonical']}],
 };
 for(const role of ['captain','angler']){
  const {read}=client(({jurisdiction})=>({items:jurisdiction==='WA'?[row('WA',wa,payload),
   row('WA',wa,{...report,rods:Array.from({length:9},()=>({brand:'Shimano'}))})]:[],nextCursor:null}));
  const [item,oversized]=(await read(role)).byGuide.get('WA:'+wa);
  const external=JSON.parse(JSON.stringify(item));
  assert.deepEqual(external.rods,[{brand:'Shimano',model:'Clarus Casting'},{brand:'Shimano'}]);
  assert.deepEqual(external.reels,[{brand:'Shimano',model:'Stradic FM'},{brand:'Shimano'}]);
  assert.equal(oversized.rods,undefined);
  assert.doesNotMatch(JSON.stringify(external),/private|price|serial/i);
 }
});

test('both public role projections retain a standalone restroom No or Yes and discard an unknown answer',async()=>{
 const facts={jurisdiction:'WA',species:[],waterwayId:null,waters:[],areas:[],methodIds:[],gearIds:[],months:[],ports:[]};
 const {projectTripEvidencePage}=await import('../lib/backend-launch/public-trip-evidence.mjs');
 for(const role of ['captain','angler']){
  const rows=[{onboardRestroom:false},{onboardRestroom:true},{onboardRestroom:'true'},{}].map(patch=>row('WA',wa,{...facts,...patch}));
  const page=projectTripEvidencePage({items:rows,nextCursor:null},'WA',100,new Set([wa]),role==='captain');
  assert.deepEqual(page.items.map(item=>item.trip.onboardRestroom),[false,true,undefined,undefined]);
  const {read}=client(({jurisdiction})=>jurisdiction==='WA'?page:{items:[],nextCursor:null});
  const trips=(await read(role)).byGuide.get('WA:'+wa);
  assert.deepEqual(Array.from(trips,item=>item.onboardRestroom),[false,true]);
 }
});
