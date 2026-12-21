import test from 'node:test';
import assert from 'node:assert/strict';
import {handleListings, readPublicListing} from '../lib/listing-suggestions/handler.mjs';

const env = {RMG_GUIDE_SUGGESTIONS_ENABLED:'true', NEXT_PUBLIC_SUPABASE_URL:'https://example.invalid', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'public-fixture'};
const id = '00000000-0000-4000-8000-000000000001';
const source = '/guides/og-0002254';
const submit = {operation:'submit', requestId:id, name:' Cedar Guide Service ', state:'WA'};
const receipt = {id,status:'pending'};
const display = {id,name:'Cedar Guide Service',state:'WA',area:null};
function fixture(result, user = {email_confirmed_at:'2026-01-01'}) {
  const calls = [];
  const create = (_url, _key, options) => ({
    auth:{getUser:async token => { calls.push(['user',token,options.global.headers]); return {data:{user}}; }},
    rpc:async (name,args) => { calls.push([name,args,options.global.headers]); return result; },
  });
  return {calls,create};
}
function request(value, token = 'angler') {
  return new Request('http://localhost/api/listing-suggestions', {
    method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},
    body: JSON.stringify(value),
  });
}
const handle = (req,f,config=env) => handleListings(req,f.create,config,path=>path===source);

test('submission uses the signed-in actor, bounds fields and returns only a pending receipt', async()=>{
  const f=fixture({data:{...receipt,submitter_email:'private@example.invalid'}});
  const res=await handle(request(submit),f);
  assert.deepEqual(await res.json(),receipt);
  assert.deepEqual(f.calls[1],['rmg_listing_suggest_v1',{p_request_id:id,p_name:'Cedar Guide Service',p_state:'WA',p_area:null,p_website:null},{Authorization:'Bearer angler'}]);
  for(const values of [{...submit,author:'other'},{...submit,state:'XX'},{...submit,website:'javascript:void(0)'},{...submit,area:'x'.repeat(101)},{...submit,name:'a'.repeat(9000)}]){
    const f=fixture({data:receipt});
    assert.equal((await handle(request(values),f)).status,400);
    assert.ok(f.calls.every(([operation])=>operation==='user'));
  }
});

test('the feature switch, existing account verification and verifier refusal fail closed', async()=>{
  const f=fixture({data:receipt});
  assert.equal((await handle(request(submit),f,{...env,RMG_GUIDE_SUGGESTIONS_ENABLED:'false'})).status,503);
  assert.equal((await handle(request(submit,''),f)).status,401);
  assert.equal(f.calls.length,0);
  assert.equal((await handle(request(submit),fixture({},{}))).status,401);
  for(const [code,status] of [['42501',403],['P4290',429],['P0001',409]]) {
    assert.equal((await handle(request({operation:'queue'}),fixture({error:{code}}))).status,status);
  }
});

test('a designated reviewer can link only to a catalog route or an approved community identifier',async()=>{
  for(const path of [source,'/listings/'+id]){
    const f=fixture({data:{id,status:'linked',existingPath:path}});
    assert.equal((await handle(request({operation:'decide',id,action:'link',existingPath:path}),f)).status,200);
    assert.equal(f.calls[1][1].p_existing_path,path);
  }
  for(const path of ['//outside.invalid','/guides/og-9999999',source+'?intent=review','/listings/invalid']){
    const f=fixture({data:{id,status:'linked'}});
    assert.equal((await handle(request({operation:'decide',id,action:'link',existingPath:path}),f)).status,400);
    assert.equal(f.calls.length,1);
  }
});

test('publication and rejection cannot accidentally republish the private website or submitter',async()=>{
  const f=fixture({data:{id,status:'published',listingId:id}});
  const res=await handle(request({operation:'decide',id,action:'publish',name:'Corrected Guide',state:'OR',area:'Newport'}),f);
  assert.deepEqual(await res.json(),{id,status:'published',listingId:id});
  assert.deepEqual(f.calls[1][1],{p_id:id,p_action:'publish',p_name:'Corrected Guide',p_state:'OR',p_area:'Newport',p_existing_path:null});
  assert.equal((await handle(request({operation:'decide',id,action:'reject',website:'https://example.org'}),f)).status,400);
});

test('public list and detail return only approved display fields, independently of caller credentials',async()=>{
  const privateRow={...display,website:'https://example.invalid',submitter:'hidden',createdAt:'hidden'};
  const f=fixture({data:[privateRow]});
  const req=new Request('http://localhost/api/listing-suggestions',{headers:{Authorization:'Bearer private'}});
  const res=await handle(req,f);
  assert.deepEqual(await res.json(),{items:[display],nextCursor:null});
  assert.deepEqual(f.calls,[['rmg_public_suggested_listings_v1',{p_after:null,p_limit:100},{}]]);
  assert.deepEqual(await readPublicListing({rpc:async()=>({data:privateRow})},id),display);
  assert.equal(await readPublicListing({rpc:async()=>({data:null})},id),null);
  await assert.rejects(readPublicListing({rpc:async()=>({error:{code:'unavailable'}})},id));
});

test('a full public page advances, while a repeated cursor and malformed RPC responses fail closed',async()=>{
  const rows=Array.from({length:100},(_,n)=>({...display,id:'00000000-0000-4000-8000-'+String(n+1).padStart(12,'0')}));
  const req=suffix=>new Request('http://localhost/api/listing-suggestions'+suffix);
  const res=await handle(req(''),fixture({data:rows}));
  assert.equal((await res.json()).nextCursor,rows.at(-1).id);
  assert.equal((await handle(req('?after='+rows[0].id),fixture({data:rows}))).status,503);
  assert.equal((await handle(req('?after=bad'),fixture({data:[]}))).status,400);
  assert.equal((await handle(request(submit),fixture({data:{id,status:'published'}}))).status,503);
});
