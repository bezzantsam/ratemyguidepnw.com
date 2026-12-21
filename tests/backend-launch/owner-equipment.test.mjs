import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {selectableTripGearOptions} from '../../lib/captain-fishing/catalog.mjs';
import {marineElectronicsCatalog} from '../../lib/trip-features/marine-electronics.mjs';
import {handleGuideOfferings} from '../../lib/guide-offerings/handler.mjs';

const env={RMG_GUIDE_OFFERINGS_ENABLED:'true',RMG_OWNER_EQUIPMENT_UPDATES_ENABLED:'true',RMG_TRIP_DISCOVERY_ENABLED:'true',
 NEXT_PUBLIC_SUPABASE_URL:'https://example.invalid',NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'synthetic'};
const source={jurisdiction:'OR',sourceId:'OG.0001225.F&F'};
const base={operation:'owner_equipment_set',...source,scopeId:'10000000-0000-0000-0000-000000000001',
 expectedPublishedVersion:1,expectedEquipmentRevision:0,
 changes:[{kind:'gear',id:'marine-autopilot',present:false},
  {kind:'electronics',id:marineElectronicsCatalog[0].id,present:true}]};

function fixture(){
 const calls=[];
 let error;
 function send(value,token='actor-token',flags=env){
  return handleGuideOfferings(new Request('http://127.0.0.1/api/guide-offerings',{
   method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:`Bearer ${token}`}:{})},
   body:JSON.stringify(value),
  }),()=>({
   auth:{getUser:async verifiedToken=>{
    assert.equal(verifiedToken,'actor-token');
    return {data:{user:{email_confirmed_at:'2026-11-20',is_anonymous:false}}};
   }},
   rpc:async(...args)=>{
    calls.push(args);
    return {data:{publishedVersion:1,items:[]},error};
   },
  }),flags);
 }
 return {send,calls,setError:value=>{error=value;}};
}

test('owner equipment uses isolated opt-in and authenticated typed RPC',async()=>{
 const {send,calls,setError}=fixture();
 assert.equal((await send(base,'actor-token',{})).status,503);
 assert.equal((await send(base,'actor-token',{...env,RMG_TRIP_DISCOVERY_ENABLED:'false'})).status,503);
 assert.equal((await send(base,null)).status,401);
 assert.deepEqual(calls,[]);
 const {operation,...patch}=base;
 const reply=await send(base);
 assert.equal(reply.status,200);
 assert.deepEqual(await reply.json(),{publishedVersion:1,items:[]});
 assert.deepEqual(calls.at(-1),['rmg_guide_offerings_owner_equipment_v1',{p_operation:operation,p_input:patch}]);
 assert.equal((await send({operation:'owner_equipment_get',...source})).status,200);
 setError({code:'P0001'});
 assert.equal((await send(base)).status,409);
 setError({code:'P4091'});
 const categoryConflict=await send(base);
 assert.equal(categoryConflict.status,409);
 assert.deepEqual(await categoryConflict.json(),{error:'equipment_category_unavailable'});
 setError({code:'42501'});
 assert.equal((await send(base)).status,403);
});

test('owner equipment rejects alternate identities, old display names, and non-typed changes',async()=>{
 const {send,calls}=fixture();
 for(const patch of [{jurisdiction:'WA',sourceId:'wa-001'},{expectedPublishedVersion:0},
  {expectedEquipmentRevision:0.1},{ownerId:'someone'},{draft:{}},{scopeId:'other-trip'},
  {changes:[]},{changes:[base.changes[0],base.changes[0]]},
  {changes:[{kind:'gear',id:'heated-boat',present:true}]},
  {changes:[{kind:'gear',id:'Mercury Skyhook',present:true}]},
  {changes:[{kind:'electronics',id:'FLIR',present:true}]},
  {changes:[{kind:'electronics',id:marineElectronicsCatalog[0].id,present:'true'}]},
  {changes:[{...base.changes[0],date:'2026-11-20'}]}])
  assert.equal((await send({...base,...patch})).status,400,JSON.stringify(patch));
 assert.deepEqual(calls,[]);
});

test('owner gear SQL accepts the same exact editable gear IDs as the picker',async()=>{
 const {applyInstalledSqlPatches}=await import('./taxonomy-fixture.mjs');
 const base=readFileSync('supabase/review-candidates/guide-offerings-owner-equipment-v1.sql','utf8');
 const sql=applyInstalledSqlPatches(base,'trip-discovery-rod-holder-models-v1.sql','rmg_private.owner_equipment_gear_ids_v1()');
 const ids=Array.from(sql.match(/SELECT ARRAY\[([^\]]+)\]::text\[\]/)[1].matchAll(/'([^']+)'/g),row=>row[1]);
 assert.deepEqual(ids,selectableTripGearOptions().map(row=>row.id));
});

test('owner HTTP forwards exact rod holder models as separate gear facts',async()=>{
 const {send,calls}=fixture();
 const changes=['folbe-advantage','folbe-advantage-jr','scotty-striker','tempress-fish-on-original']
  .map(id=>({kind:'gear',id,present:true}));
 const {operation,...input}={...base,changes};
 assert.equal((await send({operation,...input})).status,200);
 assert.deepEqual(calls,[['rmg_guide_offerings_owner_equipment_v1',{p_operation:operation,p_input:input}]]);
});
