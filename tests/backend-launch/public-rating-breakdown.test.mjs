import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as reviewSpecies from '../../lib/guide-offerings/review-species.mjs';
import {handleLaunch} from '../../lib/backend-launch/handler.mjs';
import {parseRatingBreakdown,ratingBreakdownKeys} from '../../lib/backend-launch/rating-breakdown.mjs';

const env={RMG_LAUNCH_ENABLED:'true',NEXT_PUBLIC_SUPABASE_URL:'http://127.0.0.1:54321',NEXT_PUBLIC_SUPABASE_ANON_KEY:'fixture'};
const version='b'.repeat(64), catalog={...env,RMG_WA_CATALOG_REVIEWS_ENABLED:'true'};
const breakdown={items:[{key:'equipment',average:2.75,count:4},{key:'quality',average:4.5,count:102}]};
const normalized={items:[breakdown.items[1],breakdown.items[0]]};

function model(path){
 const exports={};
 const {outputText}=ts.transpileModule(readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}});
 vm.runInNewContext(outputText,{exports,require:name=>{assert.equal(name,'../../lib/guide-offerings/review-species.mjs');return reviewSpecies;}});
 return exports;
}

test('breakdown covers every numeric review and trip rating; legacy effort is one category',()=>{
 const scalar=model('components/launch/submission-model.ts').REVIEW_DIMENSIONS.map(field=>field.key);
 const survey=model('components/launch/trip-responses.ts').TRIP_FIELDS.filter(field=>field.kind==='rating').map(field=>field.key);
 assert.deepEqual(Array.from(survey).filter(key=>scalar.includes(key)),['effort']);
 assert.deepEqual(new Set(ratingBreakdownKeys),new Set(['quality','intensity',...scalar,...survey]));
 assert.equal(ratingBreakdownKeys.length,new Set(ratingBreakdownKeys).size);
});

test('only finite allowlisted aggregates with positive denominators are public',()=>{
 assert.deepEqual(parseRatingBreakdown(breakdown),normalized.items);
 assert.deepEqual(parseRatingBreakdown({items:[]}),[]);
 for(const payload of [
  null,[],{items:null},{...breakdown,guide_id:'private'}, {items:[null]},
  {items:[breakdown.items[0],breakdown.items[0]]},{items:[{...breakdown.items[0],author_id:'private'}]},
  ...['author_id','catch_iced','fish_landed','actual_duration_minutes','would_book_again','value_rating']
   .map(key=>({items:[{key,average:5,count:2}]})),
  ...[null,'4',0,5.001,2.345,NaN,Infinity].map(average=>({items:[{key:'quality',average,count:1}]})),
  ...[0,-1,null,'3',1.5,Number.MAX_SAFE_INTEGER+1].map(count=>({items:[{key:'quality',average:3,count}]})),
 ])assert.equal(parseRatingBreakdown(payload),null);
});

async function read(jurisdiction,sourceId,{flags=env,ready=true,versionFor=()=>version,payload=breakdown,error,extra={}}={}){
 const calls=[];
 const createClient=(_url,_key,config)=>{
  calls.push(config.global.headers);
  return {rpc:async(name,args)=>{
   calls.push([name,args]);
   if(name==='rmg_review_write_availability')return {data:{available:ready}};
   assert.equal(name,'rmg_public_rating_breakdown_v1');
   return {data:payload,error};
  }};
 };
 const request=new Request('http://127.0.0.1/api/launch',{method:'POST',
  headers:{'Content-Type':'application/json',Authorization:'Bearer unused'},
  body:JSON.stringify({operation:'public_rating_breakdown',jurisdiction,sourceId,...extra})});
 const response=await handleLaunch(request,createClient,flags,versionFor);
 return {status:response.status,body:await response.json(),calls};
}

test('OR & each admitted WA lane use guest credentials and only their exact reviewed source',async()=>{
 for(const [jurisdiction,sourceId,flags,expected] of [
  ['OR','OG.0000089',env,'OG.0000089'],
  ['WA','wa-089',catalog,'wa-089@catalog:'+version],
  ['WA','wa-089',{...env,RMG_WA_LISTED_REVIEW_PILOT_SOURCE_ID:'wa-089'},'wa-089@'+version],
  ['WA','wa-900089',{...env,RMG_WA_REVIEW_PILOT_SOURCE_ID:'wa-900089'},'wa-900089'],
 ]){
  const args={p_jurisdiction:jurisdiction,p_source_id:expected};
  const result=await read(jurisdiction,sourceId,{flags});
  assert.deepEqual(result,{status:200,body:normalized,calls:[{},...(jurisdiction==='WA'?[['rmg_review_write_availability',args]]:[]),['rmg_public_rating_breakdown_v1',args]]});
 }
 assert.deepEqual((await read('OR','OG.0000089',{payload:{items:[]}})).body,{items:[]});
 const off=await read('OR','OG.0000089',{flags:{...env,RMG_LAUNCH_ENABLED:'false'}});
 assert.equal(off.status,503);assert.deepEqual(off.calls,[]);
 for(const rejected of [await read('WA','wa-089'),await read('WA','wa-089',{flags:catalog,versionFor:()=>undefined})]){
  assert.equal(rejected.status,403);assert.deepEqual(rejected.calls,[]);
 }
 const paused=await read('WA','wa-089',{flags:catalog,ready:false});
 assert.equal(paused.status,403);assert.equal(paused.calls.length,2);
 const injected=await read('WA','wa-089@catalog:'+version,{flags:catalog});
 assert.equal(injected.status,400);assert.deepEqual(injected.calls,[]);
 const unknown=await read('OR','OG.0000089',{extra:{guideId:'private'}});
 assert.equal(unknown.status,400);assert.deepEqual(unknown.calls,[]);
 for(const response of [await read('OR','OG.0000089',{payload:{items:[{author:'private'}]}}),
  await read('OR','OG.0000089',{error:{code:'XX000',message:'private'}})]){
  assert.equal(response.status,503);assert.deepEqual(response.body,{error:'service_unavailable'});
 }
});
