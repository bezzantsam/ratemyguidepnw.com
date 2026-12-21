import assert from 'node:assert/strict';
import test from 'node:test';
import {handleLaunch} from '../../lib/backend-launch/handler.mjs';

const rid='00000000-0000-0000-0000-000000000701';
const revisionId='00000000-0000-0000-0000-000000000702';
const flags={NEXT_PUBLIC_SUPABASE_URL:'https://example.invalid',NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'fixture',
 RMG_LAUNCH_ENABLED:'true',RMG_INSTANT_REVIEWS_ENABLED:'true',RMG_TRIP_DISCOVERY_ENABLED:'true',RMG_GUIDE_OFFERINGS_ENABLED:'true'};
const equipmentTrip={offeringId:'p2',vesselId:'v1',publishedVersion:4};
const source={jurisdiction:'OR',sourceId:'OG.0000001'};
const common={quality:5,firsthandAttested:true,relationship:'none',publish:true,requestId:rid};
async function post(input,body,settings=flags,rpcError=null){
 const calls=[];
 const createClient=()=>({auth:{getUser:async()=>({data:{user:{id:rid,email_confirmed_at:'fixture',is_anonymous:false}}})},
  rpc:async(name,args)=>{calls.push({name,args});return {data:body,error:rpcError};}});
 const request=new Request('https://example.invalid/api/launch',{method:'POST',
  headers:{'Content-Type':'application/json',authorization:'Bearer fixture'},body:JSON.stringify(input)});
 const response=await handleLaunch(request,createClient,settings);
 return {status:response.status,data:await response.json(),calls};
}
test('review binding is optional, scoped, gated and explicit on revision',async()=>{
 const submit={operation:'submit_review',...source,...common};
 const edit={operation:'submit_revision',reviewId:rid,...common};
 const receipt={id:rid,status:'published'};
 const sent=await post({...submit,equipmentTrip},receipt);
 assert.equal(sent.status,200);
 assert.deepEqual(sent.calls[0].args.p_input.p_equipment_trip,equipmentTrip);
 for(const patch of [{},{equipmentTrip:null},{equipmentTrip}]){
  const updated=await post({...edit,...patch},{...receipt,revisionId});
  assert.equal(updated.status,200);
  assert.equal(Object.hasOwn(updated.calls[0].args.p_input,'p_equipment_trip'),Object.hasOwn(patch,'equipmentTrip'));
  assert.deepEqual(updated.calls[0].args.p_input.p_equipment_trip,patch.equipmentTrip);
 }
 for(const invalid of [null,{},'v1',{...equipmentTrip,scopeId:rid},{...equipmentTrip,offeringId:'p0'},
  {...equipmentTrip,vesselId:'private'},{...equipmentTrip,publishedVersion:2147483648}]){
  assert.equal((await post({...submit,equipmentTrip:invalid},receipt)).status,400);
 }
 const offeringsClosed={...flags,RMG_GUIDE_OFFERINGS_ENABLED:'false'};
 assert.equal((await post({...submit,equipmentTrip},receipt,{...flags,RMG_TRIP_DISCOVERY_ENABLED:'false'})).status,503);
 assert.equal((await post({...submit,equipmentTrip},receipt,offeringsClosed)).status,503);
 assert.equal((await post(submit,receipt,offeringsClosed)).status,200);
 assert.equal((await post({...edit,equipmentTrip:null},{...receipt,revisionId},offeringsClosed)).status,200);
});
test('a revision leaves listing proof to the database and returns a generic trip conflict',async()=>{
 const edit={operation:'submit_revision',reviewId:rid,...common};
 for(const selection of [equipmentTrip,null]){
  const conflict=await post({...edit,equipmentTrip:selection},null,flags,{code:'P0001',message:'Private listing lookup detail'});
  assert.equal(conflict.status,409);
  assert.deepEqual(conflict.data,{error:'conflict'});
  assert.equal(conflict.calls.length,1);
  const input=conflict.calls[0].args.p_input;
  assert.equal(input.p_review_id,rid);
  assert.equal(Object.hasOwn(input,'p_source_id'),false);
  assert.deepEqual(input.p_equipment_trip,selection);
 }

 const withSource=await post({...edit,...source,equipmentTrip},null);
 assert.equal(withSource.status,400);
 assert.deepEqual(withSource.calls,[]);
});
test('only an authenticated owner status response can return the whitelisted equipment trip',async()=>{
 const read={operation:'own_review_for_guide',...source};
 const own={id:rid,status:'published',equipmentTrip,actorId:'private'};
 assert.deepEqual((await post(read,own)).data,{review:{id:rid,status:'published',equipmentTrip}});
 assert.equal((await post(read,{...own,equipmentTrip:{...equipmentTrip,privateId:rid}})).status,503);
 assert.deepEqual((await post(read,own,{...flags,RMG_TRIP_DISCOVERY_ENABLED:'false'})).data,{review:{id:rid,status:'published'}});
});
