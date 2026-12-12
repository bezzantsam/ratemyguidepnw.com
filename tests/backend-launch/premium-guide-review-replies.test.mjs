import * as deployment from '../../lib/guide-premium/deployment.mjs';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import test from 'node:test';
import vm from 'node:vm';
import {handleGuideReviewReplies} from '../../lib/guide-review-replies/handler.mjs';

const id='30000000-0000-0000-0000-000000000001';
const source={jurisdiction:'OR',sourceId:'OG.0000001'};
const env={RMG_PREMIUM_BOOKING_ENABLED:'true',NEXT_PUBLIC_RMG_PREMIUM_REPLIES_ENABLED:'true',RMG_LAUNCH_ENABLED:'true',
 RMG_CLAIMS_ENABLED:'true',NEXT_PUBLIC_SUPABASE_URL:'https://fixture.invalid',NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'fixture'};
const read={operation:'read',...source,reviewIds:[id]};
const save={operation:'save',...source,reviewId:id,body:'  Thanks for visiting.  '};

const require=createRequire(import.meta.url);
const ts=require('typescript');

function loadModule(path,config,dependencies={}){
 const source=readFileSync(new URL(path,import.meta.url),'utf8');
 const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText;
 const exports={};
 vm.runInNewContext(code,{exports,process:{env:config},require:name=>dependencies[name]??require(name)});
 return exports;
}

function setup(result,{config=env,versionFor,user={email_confirmed_at:'2026-11-21'}}={}){
 const calls=[];
 const factory=(_url,_key,options)=>({
  auth:{getUser:async token=>{calls.push(['user',token]);return {data:{user}};}},
  rpc:async(name,args)=>{calls.push([name,args,options.global.headers]);return result;},
 });
 const flags=loadModule('../../lib/guide-premium/flags.ts',config,{'./deployment.mjs':deployment});
 const {POST}=loadModule('../../app/api/guide-review-replies/route.ts',config,{
  '@supabase/supabase-js':{createClient:factory},
  '@/lib/guide-premium/flags':flags,
  '@/lib/guide-review-replies/handler.mjs':{handleGuideReviewReplies},
  '@/lib/wa-listed-review-version':{washingtonReviewVersion:versionFor},
  '@/lib/national-profiles/profile-paths':{nationalProfilePaths:()=>new Map([['al-sea-hunter','/alabama/al-sea-hunter']])},
 });
 const invoke=(input,token)=>POST(new Request('http://localhost/api/guide-review-replies',{
  method:'POST',headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},body:JSON.stringify(input),
 }));
 return {invoke,calls};
}

test('reply switch and production pilot boundary default closed without a backend request',async()=>{
 for(const overrides of [
  {NEXT_PUBLIC_RMG_PREMIUM_REPLIES_ENABLED:undefined},
  {RMG_PREMIUM_BOOKING_ENABLED:undefined},
  {RMG_LAUNCH_ENABLED:'false'},
  {VERCEL_ENV:'production'},
  {VERCEL_TARGET_ENV:'production'},
 ]){
  const config={...env,...overrides};
  const {invoke,calls}=setup({}, {config});
  assert.equal((await invoke(read)).status,503);
  assert.deepEqual(calls,[]);
 }
});

test('owner saves and removes require an exact authenticated request and strip identity data from receipts',async()=>{
 const {invoke,calls}=setup({data:{reviewId:id,body:'Thanks for visiting.',claimant_id:'private'}});
 assert.equal((await invoke(save)).status,401);
 assert.equal((await invoke({...save,claimId:'private'},'fixture')).status,400);
 assert.equal((await invoke({...read,reviewIds:[id,id]})).status,400);
 assert.deepEqual(await (await invoke(save,'fixture')).json(),{reviewId:id,body:'Thanks for visiting.'});
 assert.deepEqual(calls,[['user','fixture'],['rmg_manage_guide_review_reply_v1',{
  p_jurisdiction:'OR',p_review_source:source.sourceId,p_owner_source:source.sourceId,p_review_id:id,p_body:'Thanks for visiting.',
 },{Authorization:'Bearer fixture'}]]);
 const removal=setup({data:{reviewId:id,body:null,claimant_id:'private'}});
 assert.deepEqual(await (await removal.invoke({operation:'remove',...source,reviewId:id},'fixture')).json(),{reviewId:id,body:null});
 assert.equal(removal.calls[1][1].p_body,null);
});

test('Washington public reads use exact server versions and return only public text',async()=>{
 const cfg={...env,RMG_WA_CLAIMS_ENABLED:'true',RMG_WA_CATALOG_REVIEWS_ENABLED:'true'};
 const version='b'.repeat(64),wa={jurisdiction:'WA',sourceId:'wa-021'};
 const {invoke,calls}=setup({data:{canReply:true,items:[{reviewId:id,body:'Glad you joined us.',claimant_id:'private'}]}},
  {config:cfg,versionFor:(id,kind)=>id===wa.sourceId&&kind==='catalog'?version:undefined});
 assert.deepEqual(await (await invoke({...read,...wa})).json(),{canReply:false,items:[{reviewId:id,body:'Glad you joined us.'}]});
 assert.deepEqual(calls,[['rmg_public_guide_review_replies_v1',{
  p_jurisdiction:'WA',p_review_source:'wa-021@catalog:'+version,p_owner_source:'wa-021@claim:'+version,p_review_ids:[id],
 },{}]]);
 assert.equal((await invoke({...read,...wa,sourceId:wa.sourceId+'@claim:'+version})).status,400);
 assert.deepEqual(await (await invoke({...read,...wa,sourceId:'wa-022'})).json(),{items:[],canReply:false});
});

test('stale reviews, closed entitlement and invalid plain text preserve distinct server failures',async()=>{
 for(const [code,status] of [['22023',400],['42501',403],['P0002',404],['P5030',503]]){
  const {invoke}=setup({error:{code,message:'private'}});
  const result=await invoke(save,'fixture');
  assert.equal(result.status,status);
  assert.doesNotMatch(await result.text(),/private/);
 }
});

test('the normal route forwards ordinary discussion verbatim as text',async()=>{
 const body='Thanks, <guest>. Landed 2.5 lb at 10.30 on trip 12345678. Ask angler@example.com or see https://example.com.';
 const {invoke,calls}=setup({data:{reviewId:id,body}});
 const response=await invoke({...save,body},'fixture');
 assert.equal(response.status,200);
 assert.deepEqual(await response.json(),{reviewId:id,body});
 assert.equal(calls[1][1].p_body,body);
});

test('patch 23a: a published national card replies under its card id; unknown and malformed cards never reach the database',async()=>{
 const us={jurisdiction:'US',sourceId:'al-sea-hunter'};
 const {invoke,calls}=setup({data:{reviewId:id,body:'Thanks for visiting.'}});
 assert.deepEqual(await (await invoke({...save,...us},'fixture')).json(),{reviewId:id,body:'Thanks for visiting.'});
 assert.deepEqual(calls[1],['rmg_manage_guide_review_reply_v1',{
  p_jurisdiction:'US',p_review_source:'al-sea-hunter',p_owner_source:'al-sea-hunter',p_review_id:id,p_body:'Thanks for visiting.',
 },{Authorization:'Bearer fixture'}]);
 const other=setup({data:{canReply:false,items:[]}});
 assert.deepEqual(await (await other.invoke({...read,jurisdiction:'US',sourceId:'zz-not-a-card'})).json(),{items:[],canReply:false});
 assert.equal((await other.invoke({...read,jurisdiction:'US',sourceId:'AL Sea Hunter'})).status,400);
 assert.equal((await other.invoke({...read,jurisdiction:'US',sourceId:'OG.0000001'})).status,400);
 assert.equal((await other.invoke({...save,jurisdiction:'US',sourceId:'zz-not-a-card'},'fixture')).status,403);
 assert.deepEqual(other.calls.filter(call=>call[0]!=='user'),[]);
});
