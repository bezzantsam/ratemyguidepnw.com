import {test} from 'node:test';
import assert from 'node:assert/strict';
import {handleProfileVerification} from '../lib/profile-verification/handler.mjs';

const url = 'http://localhost/api/profile-verification';
const env = {NEXT_PUBLIC_SUPABASE_URL:'https://fixture.invalid', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'public'};
const user = {id:'fixture-actor', email_confirmed_at:'2026-01-01'};
const bearer = {Authorization:'Bearer fixture'};
const get = (query, headers) => new Request(url + '?' + query, {headers});
const post = (body, headers = bearer) => new Request(url, {method:'POST', headers:{'Content-Type':'application/json', ...headers}, body:JSON.stringify(body)});
const scope = {jurisdiction:'OR', sourceId:'OG.0004049'};
const known = (state, id) => (state === 'OR' && id === scope.sourceId) || (state === 'WA' && id === 'wa-144');

function fixture(result, session = {data:{user}}) {
  const calls = [];
  const create = (_url, _key, opts) => ({
    auth:{getUser:async token => { calls.push({token}); return session; }},
    rpc:async (name,args) => { calls.push({name,args,headers:opts.global.headers}); return result; },
  });
  return {calls, run:req => handleProfileVerification(req, create, env, known)};
}

test('public reads use exact catalog membership and return only the current boolean', async () => {
  for (const [jurisdiction,sourceId] of [['OR',scope.sourceId],['WA','wa-144']]) {
    const f = fixture({data:false});
    const res = await f.run(get(new URLSearchParams({jurisdiction,sourceId}), bearer));
    assert.equal(res.status,200);
    assert.equal(res.headers.get('cache-control'),'private, no-store');
    assert.deepEqual(await res.json(),{confirmed:false});
    assert.deepEqual(f.calls,[{name:'rmg_profile_verification_v1',args:{p_jurisdiction:jurisdiction,p_source_id:sourceId},headers:{}}]);
  }
  for (const [query,status] of [['jurisdiction=OR&sourceId=wa-144',404],['jurisdiction=WA&sourceId=wa-999',404],
    ['jurisdiction=OR&sourceId=OG.0004049&sourceId=OG.0004049',400],['capability=1&sourceId=wa-144',400]]) {
    const f = fixture({data:true});
    assert.equal((await f.run(get(query))).status,status);
    assert.equal(f.calls.length,0);
  }
  const res = await fixture({data:{confirmed:true,actor:'private'}}).run(get('jurisdiction=WA&sourceId=wa-144'));
  assert.equal(res.status,503);
  assert.deepEqual(await res.json(),{error:'service_unavailable'});
});

test('only signed-in sessions can ask their own capability or submit exact desired state', async () => {
  const f = fixture({data:false});
  assert.equal((await f.run(get('capability=1'))).status,401);
  assert.equal((await f.run(post({...scope,confirmed:true},{}))).status,401);
  assert.deepEqual(f.calls,[]);
  assert.deepEqual(await (await f.run(get('capability=1',bearer))).json(),{canVerify:false});
  assert.deepEqual(f.calls,[{token:'fixture'},{name:'rmg_profile_verifier_v1',args:{},headers:bearer}]);
  for (const confirmed of [true,false]) {
    const f = fixture({data:confirmed});
    const res = await f.run(post({...scope,confirmed}));
    assert.deepEqual(await res.json(),{confirmed});
    assert.deepEqual(f.calls,[{token:'fixture'},{name:'rmg_set_profile_verification_v1',args:{
      p_jurisdiction:'OR',p_source_id:scope.sourceId,p_confirmed:confirmed},headers:bearer}]);
  }
  assert.equal((await fixture({data:false}).run(post({...scope,confirmed:true}))).status,503);
});

test('invalid bodies, sessions and database denials cannot produce a positive confirmation', async () => {
  for (const body of [{...scope,confirmed:'true'},{...scope,confirmed:true,actor:'other'},{...scope,confirmed:true,extra:'x'.repeat(8500)}]) {
    const f = fixture({data:true});
    assert.equal((await f.run(post(body))).status,400);
    assert.deepEqual(f.calls,[]);
  }
  for (const [session,status] of [[{data:{user:{...user,is_anonymous:true}}},401],[{error:{status:401}},401],[{error:{status:503}},503]]) {
    const f = fixture({data:true},session);
    assert.equal((await f.run(post({...scope,confirmed:true}))).status,status);
    assert.deepEqual(f.calls,[{token:'fixture'}]);
  }
  for (const [code,status] of [['42501',403],['P0002',404],['PGRST000',503]]) {
    const res = await fixture({error:{code,message:'private'}}).run(post({...scope,confirmed:true}));
    assert.equal(res.status,status);
    assert.doesNotMatch(await res.text(),/private/);
  }
});

test('patch 23a: a published national card reads and confirms like an Oregon listing', async () => {
  const cards = (state, id) => state === 'US' && id === 'al-sea-hunter';
  const calls = [];
  const create = (_url, _key, opts) => ({auth:{getUser:async () => ({data:{user}})},
    rpc:async (name,args) => { calls.push({name,args}); return {data:true}; }});
  const run = req => handleProfileVerification(req, create, env, cards);
  assert.deepEqual(await (await run(get('jurisdiction=US&sourceId=al-sea-hunter'))).json(), {confirmed:true});
  assert.deepEqual(await (await run(post({jurisdiction:'US',sourceId:'al-sea-hunter',confirmed:true}))).json(), {confirmed:true});
  assert.deepEqual(calls.map(c => c.args), [{p_jurisdiction:'US',p_source_id:'al-sea-hunter'},
    {p_jurisdiction:'US',p_source_id:'al-sea-hunter',p_confirmed:true}]);
  assert.equal((await run(get('jurisdiction=US&sourceId=zz-not-a-card'))).status, 404);
  assert.equal((await run(get('jurisdiction=XX&sourceId=al-sea-hunter'))).status, 400);
  assert.equal(calls.length, 2);
});
