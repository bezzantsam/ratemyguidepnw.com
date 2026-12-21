// Patch 39: public "has an approved owner" flag (migration 39) and its server-side reader.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createClaimedReader, readClaimedListings, MAX_LISTINGS} from '../lib/listing-claimed.mjs';

const read = path => readFileSync(path, 'utf8');
function fake(reply) {
  const calls = [];
  const createClient = (url, key, options) => {
    calls.push({url, key, persist: options.auth.persistSession});
    return {rpc: (name, params) => { calls.push({name, params}); return Promise.resolve(typeof reply === 'function' ? reply(params) : reply); }};
  };
  return {calls, createClient};
}
const env = {NEXT_PUBLIC_SUPABASE_URL: 'https://db.example', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'pk'};
const listing = {jurisdiction: 'OR', sourceId: 'OG.0003297'};

test('reader: one listing per call with the publishable key; approved -> true, otherwise false; cached', async () => {
  let t = 0;
  const f = fake(({p_listings}) => ({data: {claimed: p_listings.filter(l => l.sourceId === 'OG.0003297')}, error: null}));
  const reader = createClaimedReader(f.createClient, env, {now: () => t});
  assert.equal(await reader.isClaimed('OR', 'OG.0003297'), true);
  assert.equal(await reader.isClaimed('OR', 'OG.0000001'), false);
  assert.deepEqual(f.calls.slice(0, 2), [{url: 'https://db.example', key: 'pk', persist: false},
    {name: 'rmg_listings_claimed_v1', params: {p_listings: [listing]}}]);
  const before = f.calls.length;
  assert.equal(await reader.isClaimed('OR', 'OG.0003297'), true);
  assert.equal(f.calls.length, before, 'served from cache');
  t = 6 * 60 * 1000;
  await reader.isClaimed('OR', 'OG.0003297');
  assert.ok(f.calls.length > before, 'refreshed after the TTL');
});

test('reader: unknown (null) when the function is missing, errors, replies oddly, or settings are absent', async () => {
  for (const reply of [{data: null, error: {code: 'PGRST202'}}, {data: {claimed: 'yes'}, error: null},
    {data: {claimed: [{jurisdiction: 'OR', sourceId: 'OG.9999999'}]}, error: null}, {data: {}, error: null},
    () => { throw new Error('network'); }]) {
    assert.equal(await createClaimedReader(fake(reply).createClient, env).isClaimed('OR', 'OG.0003297'), null, JSON.stringify(reply));
  }
  assert.equal(await createClaimedReader(fake({data: {claimed: []}, error: null}).createClient, {}).isClaimed('OR', 'OG.0003297'), null);
  assert.equal(await createClaimedReader(fake({data: {claimed: []}, error: null}).createClient, env).isClaimed('OR', 'bad id!'), null);
});

test('batch read: up to 200 listings; the reply may only name listings that were sent', async () => {
  const db = {rpc: (_name, {p_listings}) => Promise.resolve({data: {claimed: p_listings.slice(0, 1)}, error: null})};
  const many = Array.from({length: MAX_LISTINGS}, (_, i) => ({jurisdiction: 'US', sourceId: `al-card-${i}`}));
  assert.deepEqual([...await readClaimedListings(db, many)], ['US:al-card-0']);
  await assert.rejects(readClaimedListings(db, [...many, listing]));
});

test('migration 39: STABLE SECURITY DEFINER, empty search_path, capped input, ids only, anon grant, dry run shape', () => {
  const sql = read('supabase/review-candidates/39-public-claimed-flag.sql');
  assert.match(sql, /CREATE FUNCTION public\.rmg_listings_claimed_v1\(p_listings jsonb\)\nRETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''/);
  assert.match(sql, /jsonb_array_length\(p_listings\) > 200 THEN\n\s+RAISE EXCEPTION '[^']+' USING ERRCODE = '22023'/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.rmg_listings_claimed_v1\(jsonb\) FROM PUBLIC, anon, authenticated, service_role;/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.rmg_listings_claimed_v1\(jsonb\) TO anon, authenticated, service_role;/);
  const body = sql.slice(sql.indexOf('AS $f$'), sql.indexOf('END $f$'));
  assert.match(body, /c\.status = 'approved'/);
  assert.doesNotMatch(body, /claimant_id|claimant_name|claim_evidence|created_at|auth\.users/, 'no identity is read or returned');
  assert.deepEqual(body.match(/jsonb_build_object\('[a-z]+'/gi), ["jsonb_build_object('jurisdiction'", "jsonb_build_object('jurisdiction'", "jsonb_build_object('claimed'"]);
  const dry = read('supabase/review-candidates/39-test.sql');
  assert.ok(dry.startsWith('-- Dry run for migration 39'));
  assert.ok(dry.includes(sql), 'the dry run installs the migration verbatim');
  assert.match(dry, /RAISE EXCEPTION 'DRY RUN OK: migration 39 assertions passed \(rolled back\)' USING ERRCODE = 'XX999';\nEND \$t\$;\nROLLBACK;\n$/);
  for (const check of ["(g[1]::uuid, u1, 'approved'), (g[1]::uuid, u2, 'denied'), (g[2]::uuid, u1, 'pending'), (g[3]::uuid, u3, 'denied')",
    'SET LOCAL ROLE anon;\n  v := public.rmg_listings_claimed_v1(input);', "'201 listings accepted'", 'reply carries more than listing ids',
    "has_function_privilege('anon'"]) assert.ok(dry.includes(check), check);
});
