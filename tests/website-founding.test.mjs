import test from 'node:test';
import assert from 'node:assert/strict';
import {foundingHeadline, foundingSpots} from '../lib/website-plans/founding.mjs';

const env = {NEXT_PUBLIC_SUPABASE_URL:'http://localhost:9876', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'fixture-public',
  RMG_PREMIUM_STRIPE_MODE:'test'};

function db(reply) {
  const calls = [];
  const createClient = (url, key, options) => {
    calls.push({url, key, persist:options.auth.persistSession});
    return {rpc:(name, params) => {
      calls.push({name, params});
      const result = Promise.resolve(typeof reply === 'function' ? reply() : reply);
      result.abortSignal = signal => { calls.push({signal}); return result; };
      return result;
    }};
  };
  return {calls, createClient};
}

test('founding spots: reads only the public count for the deployment mode, with the public key', async () => {
  const f = db({data:{cap:10, left:3}});
  const signal = AbortSignal.timeout(1000);
  assert.deepEqual(await foundingSpots({createClient:f.createClient, env, signal}), {left:3, cap:10});
  assert.deepEqual(f.calls[0], {url:env.NEXT_PUBLIC_SUPABASE_URL, key:'fixture-public', persist:false});
  assert.deepEqual(f.calls[1], {name:'rmg_website_founding_spots_v1', params:{p_live_mode:false}});
  assert.equal(f.calls[2].signal, signal);
  assert.equal(foundingHeadline({left:3, cap:10}), 'Founding guide offer: first 3 months free — 3 of 10 spots left');
});

test('founding spots: hidden when none are left or anything is in doubt', async () => {
  for (const reply of [{data:{cap:10, left:0}}, {data:{cap:0, left:0}}, {error:{code:'42883'}}, {data:null},
    {data:{cap:10, left:11}}, {data:{cap:10, left:-1}}, {data:{cap:'10', left:'3'}}, () => { throw Error('network'); }]) {
    assert.equal(await foundingSpots({createClient:db(reply).createClient, env}), null, JSON.stringify(reply));
  }
  for (const override of [{NEXT_PUBLIC_SUPABASE_URL:undefined}, {NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:undefined},
    {RMG_PREMIUM_STRIPE_MODE:'live'}, {VERCEL_ENV:'production'}]) {
    const f = db({data:{cap:10, left:3}});
    assert.equal(await foundingSpots({createClient:f.createClient, env:{...env, ...override}}), null, JSON.stringify(override));
    assert.equal(f.calls.length, 0);
  }
});
