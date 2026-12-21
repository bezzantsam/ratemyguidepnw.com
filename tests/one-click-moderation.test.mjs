// Patch 36: one-click moderation for pending reviews, review edits and guide trip changes.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {handleGuideOfferings} from '../lib/guide-offerings/handler.mjs';

const proposalId='00000000-0000-4000-8000-000000000036';
const env={RMG_GUIDE_OFFERINGS_ENABLED:'true',NEXT_PUBLIC_SUPABASE_URL:'https://example.invalid',NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'public-test'};
const user={data:{user:{id:'u',email_confirmed_at:'2026-01-01',is_anonymous:false}},error:null};
function offerings(){
 const calls=[];
 const factory=()=>({auth:{getUser:async()=>user},rpc:async(name,params)=>{calls.push([name,JSON.parse(JSON.stringify(params))]);
  return {data:{proposalId,status:params.p_input.approve?'approved':'rejected',publishedVersion:params.p_input.approve?1:null},error:null}}});
 const post=body=>handleGuideOfferings(new Request('https://example.invalid/api/guide-offerings',{method:'POST',
  headers:{'content-type':'application/json',authorization:'Bearer token'},body:JSON.stringify(body)}),factory,env,()=>[],new Map());
 return {calls,post};
}
const decide=(approve,reason)=>({operation:'moderator_decide',proposalId,approve,reason});

test('trip changes approve with a blank or short note; a blank approval is sent as the neutral default',async()=>{
 for(const blank of ['','  ']){
  const o=offerings(),r=await o.post(decide(true,blank));
  assert.equal(r.status,200);
  assert.deepEqual(o.calls,[['rmg_guide_offerings_authorized_v1',{p_operation:'moderator_decide',
   p_input:{proposalId,approve:true,reason:'Approved by site admin'}}]]);
 }
 const o=offerings();
 assert.equal((await o.post(decide(true,'ok'))).status,200);
 assert.equal(o.calls[0][1].p_input.reason,'ok','a written note is sent as written');
});

test('returning trip changes still needs a reason, and every note keeps its 500-character limit',async()=>{
 for(const [approve,reason] of [[false,''],[false,'   '],[true,'x'.repeat(501)],[false,'x'.repeat(501)]]){
  const o=offerings();
  assert.equal((await o.post(decide(approve,reason))).status,400,`${approve}/${reason.length}`);
  assert.deepEqual(o.calls,[]);
 }
 const o=offerings();
 assert.equal((await o.post(decide(false,'Duplicate submission'))).status,200);
 assert.equal(o.calls[0][1].p_input.reason,'Duplicate submission');
 assert.equal((await offerings().post({operation:'moderator_decide',proposalId,approve:true})).status,400,'reason stays required in the request');
});

function attention(){
 const exports={},code=ts.transpileModule(readFileSync('lib/admin-attention.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText;
 vm.runInNewContext(code,{exports,require:()=>({})});
 return exports;
}

test('decision helpers: approval needs no note, rejection needs a reason, presets combine with a typed note',()=>{
 const a=attention();
 assert.equal(a.decisionReason(undefined,'  '),'');
 assert.equal(a.decisionReason('Duplicate review',''),'Duplicate review');
 assert.equal(a.decisionReason('Duplicate review','  Posted twice. '),'Duplicate review. Posted twice.');
 assert.equal(a.decisionProblem(true,''),null);
 assert.equal(a.decisionProblem(true,'ok'),null);
 assert.equal(a.decisionProblem(false,''),'Enter a reason before rejecting.');
 assert.equal(a.decisionProblem(false,'Duplicate review'),null);
 assert.equal(a.decisionProblem(true,'x'.repeat(501)),'Shorten your note so the reason fits in 500 characters.');
 assert.equal(a.DEFAULT_APPROVAL_NOTE,'Approved by site admin');
 for(const list of [a.REVIEW_REJECTION_REASONS,a.REVISION_REJECTION_REASONS,a.TRIP_REJECTION_REASONS,a.CLAIM_REJECTION_REASONS]){
  assert.ok(list.length>=2&&new Set(list).size===list.length);
  for(const reason of list)assert.ok(reason.trim()===reason&&reason.length>0&&reason.length<=120&&!reason.endsWith('.'),reason);
 }
 assert.deepEqual([...a.REVIEW_REJECTION_REASONS],['Doesn’t describe a real trip','Personal attack or off-topic','Duplicate review']);
 assert.deepEqual([...a.TRIP_REJECTION_REASONS].slice(0,2),['Couldn’t verify these trip details','Duplicate submission']);
});

test('no moderation surface still asks for a 20-character approval note',()=>{
 for(const path of ['components/launch/AdminConsole.tsx','components/launch/TripProposalQueue.tsx','lib/launch-client.ts',
  'lib/backend-launch/validation.mjs','lib/guide-offerings/handler.mjs']){
  let source=readFileSync(path,'utf8');
  // launch-client also checks claim evidence length; only its moderation decision is in scope here.
  if(path==='lib/launch-client.ts')source=source.slice(source.indexOf('async operatorDecide'),source.indexOf('async publicRatingBreakdown'));
  assert.ok(source.length>0,path);
  assert.doesNotMatch(source,/20 characters|length\s*<\s*20|approve\s*\?\s*20|text\(x\.reason,20/,path);
 }
});
