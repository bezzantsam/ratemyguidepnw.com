import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {existsSync,readFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {basename,join} from 'node:path';
import {Readable} from 'node:stream';
import {promisify} from 'node:util';
import {handleLaunch} from '../../lib/backend-launch/handler.mjs';
import {handleGuideOfferings} from '../../lib/guide-offerings/handler.mjs';

const [socket,mode,waClaimPause]=process.argv.slice(2);
assert.ok(socket&&basename(socket).startsWith('rmg-guide-offerings.')&&existsSync(join(socket,'data/PG_VERSION')));
assert.equal(readFileSync(join(socket,'data/PG_VERSION'),'utf8').trim(),'17');
const run=promisify(execFile);
const psql=['-XAtq','-v','ON_ERROR_STOP=1','-v','VERBOSITY=verbose','-h',socket,
 '-U','audit_owner','-d','postgres'];
const actors={owner:'00000000-0000-0000-0000-000000000005',
 waOwner:'00000000-0000-0000-0000-000000000081',waOther:'00000000-0000-0000-0000-000000000082',
 moderator:'00000000-0000-0000-0000-000000000004',angler:'00000000-0000-0000-0000-000000000003'};
const sqlLiteral=value=>"'"+value.replaceAll("'","''")+"'";
function fixtureClient(_url,_key,options){
 const role=options.global.headers.Authorization?.slice(7);
 return {
  auth:{async getUser(token){
   return {data:{user:Object.hasOwn(actors,token)?{email_confirmed_at:'2026-11-19',is_anonymous:false}:null}};
  }},
  async rpc(name,params={}){
   assert.match(name,/^(is_site_admin|rmg_(guide_offerings_(authorized|public|public_wa_batch)|public_captain_trip_evidence|claim_(availability|status|queue)|submit_claim|decide_claim)_v1)$/);
   const actor=Object.hasOwn(actors,role)?actors[role]:null;
   const setup=actor?'SET ROLE authenticated; SET request.jwt.claim.sub='+sqlLiteral(actor)+';':'SET ROLE anon;';
   const args=Object.entries(params).map(([key,value])=>key+'=>'+(
    ['p_input','p_listings','p_wa_listings'].includes(key)?sqlLiteral(JSON.stringify(value))+'::jsonb':typeof value==='string'?sqlLiteral(value):String(value)
   )).join(',');
   const sql=setup+'SELECT to_jsonb(public.'+name+'('+args+'));';
   try{
    const result=await run('psql',[...psql,'-c',sql],{timeout:8000});
    return {data:JSON.parse(result.stdout)};
   }catch(error){
    const code=String(error.stderr).match(/ERROR:\s+([0-9A-Z]{5}):/)?.[1];
    if(!code)throw error;
    return {error:{code}};
   }
  },
 };
}
const waVersions={'wa-081':'81'.repeat(32),'wa-082':'82'.repeat(32),'wa-083':'83'.repeat(32)};
const versionFor=(id,kind)=>kind==='catalog'?waVersions[id]:undefined;
const washingtonListings=()=>Object.entries(waVersions).map(([sourceId,listingSha256])=>({sourceId,listingSha256}));
const labelFor=(id,digest)=>id==='wa-081'&&digest===waVersions[id]?'Synthetic Washington guide':undefined;
const flags={RMG_GUIDE_OFFERINGS_ENABLED:'true',RMG_LAUNCH_ENABLED:'true',RMG_CLAIMS_ENABLED:'true',
 RMG_WA_CLAIMS_ENABLED:'true',NEXT_PUBLIC_SUPABASE_URL:'https://example.invalid',
 NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'synthetic'};
const server=createServer(async(incoming,outgoing)=>{
 try{
  assert.ok(['/api/guide-offerings','/api/launch'].includes(incoming.url));
  assert.equal(incoming.method,'POST');
  const request=new Request(`http://127.0.0.1${incoming.url}`,{
   method:incoming.method,headers:incoming.headers,body:Readable.toWeb(incoming),duplex:'half',
  });
  const response=await (incoming.url==='/api/launch'
   ? handleLaunch(request,fixtureClient,flags,versionFor,labelFor,Object.keys(waVersions))
   : handleGuideOfferings(request,fixtureClient,flags,washingtonListings));
  outgoing.writeHead(response.status,Object.fromEntries(response.headers));
  outgoing.end(await response.text());
 }catch(error){
  outgoing.writeHead(500);
  outgoing.end(String(error));
 }
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
try{
 const url=`http://127.0.0.1:${server.address().port}/api/guide-offerings`;
 async function call(value,token,status=200,endpoint=url){
  const answer=await fetch(endpoint,{method:'POST',headers:{'content-type':'application/json',
   ...(token?{authorization:`Bearer ${token}`}:{})},body:JSON.stringify(value)});
  const body=await answer.json();
  assert.equal(answer.status,status,JSON.stringify(body));
  assert.equal(answer.headers.get('cache-control'),'no-store');
  return body;
 }
 const source={jurisdiction:'OR',sourceId:'OG.0000001'};
 const owner={operation:'owner_get',...source};
 assert.deepEqual(await call(owner,'angler',403),{error:'forbidden'});
 const baseline=await call(owner,'owner');
 const revision=baseline.draft.revision;
 const draft={vessels:[],offerings:[{id:'p1',title:'Synthetic river trip',jurisdiction:'OR',
  waterway:'Columbia Estuary',launchArea:'Astoria',species:['Sturgeon'],months:[7],vesselId:null,
  bookingStyle:'call_to_confirm',duration:'half_day',methodIds:['plunking'],gearIds:[]}]};
 const saved=await call({operation:'owner_save',...source,expectedRevision:revision,draft},'owner');
 assert.equal(saved.draft.revision,revision+1);
 const submitted=await call({operation:'owner_submit',...source,expectedRevision:saved.draft.revision},'owner');
 const profile={operation:'public_profile',...source};
 assert.equal((await call(profile)).profile.offerings.length,0);
 assert.equal((await call({operation:'moderator_list',offset:0,limit:10},'moderator')).items[0].id,submitted.proposal.id);
 await call({operation:'moderator_decide',proposalId:submitted.proposal.id,approve:true,
  reason:'Verified synthetic loopback proposal'},'moderator');
 assert.deepEqual((await call(profile)).profile.offerings,draft.offerings);
 const batch=await call({operation:'public_batch',afterSourceId:'OG.0000001',limit:1});
 assert.equal(batch.items[0].sourceId,'OG.0001225.F&F');
 console.log('PASS loopback HTTP with synthetic Auth and real PG owner-save/submit, pending privacy, moderator publish and exact suffix batch');
 if(mode==='--wa-catalog-review'&&waClaimPause){
  const launch=(input,token,status)=>call(input,token,status,url.replace('/api/guide-offerings','/api/launch'));
  const db=async statement=>(await run('psql',[...psql,'-c',statement])).stdout.trim();
  const wa={jurisdiction:'WA',sourceId:'wa-081'};
  const unbound={...wa,sourceId:'wa-082'},held={...wa,sourceId:'wa-083'};
  const verify=(claimId,id=wa.sourceId,digest=waVersions[id])=>'SELECT rmg_private.verify_wa_listed_claim_v1('+
   sqlLiteral(claimId)+','+sqlLiteral(id)+','+sqlLiteral(digest)+
   ",'verified-first-party','Synthetic independently verified claimant source');";
  const availability=source=>launch({operation:'claim_availability',...source});
  const claimStatus=(source,actor,status)=>launch({operation:'claim_status',...source},actor,status);
  const claim={operation:'submit_claim',...wa,claimantName:'Synthetic Angler',businessName:'Fixture operator',
   evidence:'Synthetic ownership evidence independently checked'};
  const publicWa={operation:'public_profile',...wa};
  const washingtonBatch={operation:'public_wa_batch',afterSourceId:null,limit:100};
  const discovery={operation:'public_captain_trip_evidence',jurisdiction:'WA',afterSourceId:null,limit:10};
  flags.RMG_TRIP_DISCOVERY_ENABLED='true';
  await db('UPDATE rmg_private.review_trip_discovery_control_v1 SET enabled=true WHERE singleton;');
  const ownerWa={operation:'owner_get',...wa};
  const waRef=wa.sourceId+'@claim:'+waVersions[wa.sourceId];
  const seed=Object.keys(waVersions).map((id,i)=>({sourceId:id,sourceKeySha256:String(i+51).repeat(32),
   listingSha256:waVersions[id],holdReason:id===held.sourceId?'ambiguous-source':null}));
  await db('INSERT INTO auth.users(id,email_confirmed_at) VALUES ('+sqlLiteral(actors.waOwner)+',now()),('+
   sqlLiteral(actors.waOther)+',now());'+
   'UPDATE rmg_private.wa_catalog_review_control_v1 SET enabled=false WHERE singleton;'+
   'SELECT rmg_private.seed_wa_review_catalog_v1('+sqlLiteral(JSON.stringify(seed))+'::jsonb);');
  assert.deepEqual(await availability(wa),{available:false});
  assert.deepEqual(await call(washingtonBatch),{items:[],nextCursor:null});
  await db('UPDATE rmg_private.wa_listed_claim_control_v1 SET enabled=true WHERE singleton;'+
   'UPDATE rmg_private.wa_catalog_review_control_v1 SET enabled=true WHERE singleton;');
  assert.deepEqual(await availability(wa),{available:true});
  assert.deepEqual(await availability(unbound),{available:true});
  assert.deepEqual(await availability(held),{available:false});
  assert.equal(await db("SET ROLE anon; SELECT public.rmg_claim_availability_v1('WA','wa-081');"),'{"available": false}');
  assert.equal(await db("SET ROLE anon; SELECT public.rmg_claim_availability_v1('WA','wa-081@claim:"+waVersions[unbound.sourceId]+"');"),'{"available": false}');
  const reviewRef=wa.sourceId+'@catalog:'+waVersions[wa.sourceId];
  const asActor=actor=>'SET ROLE authenticated; SET request.jwt.claim.sub='+sqlLiteral(actors[actor])+';';
  const writeReview=" SELECT public.rmg_submit_review_v2('WA',"+sqlLiteral(reviewRef)+
   ",4::smallint,NULL,NULL,'Synthetic existing angler review',true,'none',NULL,NULL);";
  const existingWaReview=JSON.parse(await db(asActor('waOther')+writeReview));
  assert.equal(existingWaReview.status,'published');
  const conflict=await launch(claim,'waOther');
  await db(verify(conflict.id));
  const conflictDecision={operation:'operator_decide',kind:'claim',id:conflict.id,approve:true,
   reason:'Synthetic moderator test of ownership review conflict'};
  await launch(conflictDecision,'moderator',409);
  await launch({...conflictDecision,approve:false},'moderator');
  assert.deepEqual(await claimStatus(wa,'waOther'),{status:'denied'});

  const reviewSql="SET ROLE anon; SELECT jsonb_build_object('OR',public.rmg_review_summary('OR','OG.0000001'),"+
   "'WA',public.rmg_review_summary('WA',"+sqlLiteral(reviewRef)+"));";
  const ratingsBefore=await db(reviewSql);
  assert.equal(JSON.parse(ratingsBefore).WA.count,1);
  const oregonPublication=await call(profile);
  await launch(claim,undefined,401);
  assert.deepEqual(await claimStatus(wa,'waOwner'),{status:'none'});
  await launch({...claim,sourceId:held.sourceId},'waOwner',404);
  const neighborReceipt=await launch({...claim,sourceId:unbound.sourceId},'waOwner');
  assert.equal(neighborReceipt.status,'pending');
  const receipt=await launch(claim,'waOwner');
  assert.equal(receipt.status,'pending');
  assert.equal((await launch(claim,'waOwner')).id,receipt.id);
  assert.deepEqual(await claimStatus(wa,'angler'),{status:'none'});
  await call(ownerWa,'waOwner',403);
  const action={operation:'operator_decide',kind:'claim',id:receipt.id,approve:true,
   reason:'Synthetic moderator independently verified ownership'};
  await launch(action,'waOwner',403);
  const queue=await launch({operation:'operator_queue',kind:'claim',offset:0,limit:100},'moderator');
  const row=queue.items.find(item=>item.id===receipt.id);
  assert.equal(row.source_id,wa.sourceId);
  assert.equal(row.jurisdiction,'WA');
  assert.equal(row.is_own_submission,false);
  assert.equal(row.ownership_verified,false);
  assert.equal(row.guide_profile_path,'/washington/'+wa.sourceId);
  assert.equal(row.guide_name,'Synthetic Washington guide');
  assert.equal('catalog_listing_sha256' in row,false);
  await launch(action,'moderator',409);
  await assert.rejects(()=>db(verify(receipt.id,unbound.sourceId)),e=>e.stderr.includes('P0002'));
  await assert.rejects(()=>db(verify(neighborReceipt.id)),e=>e.stderr.includes('P0002'));
  await assert.rejects(()=>db('SET ROLE authenticated;'+verify(receipt.id)),e=>e.stderr.includes('42501'));
  await db(verify(receipt.id));
  const verifiedQueue=await launch({operation:'operator_queue',kind:'claim',offset:0,limit:100},'moderator');
  const verifiedRow=verifiedQueue.items.find(item=>item.id===receipt.id);
  assert.equal(verifiedRow.ownership_verified,true);
  assert.equal('verification_reference' in verifiedRow,false);
  await call(ownerWa,'waOwner',403);
  assert.equal(verifiedQueue.items.find(item=>item.id===neighborReceipt.id).ownership_verified,false);
  assert.equal((await launch(action,'moderator')).status,'approved');
  assert.deepEqual(await claimStatus(wa,'waOwner'),{status:'approved'});
  assert.deepEqual(await claimStatus(wa,'angler'),{status:'unavailable'});
  await assert.rejects(()=>db(asActor('waOwner')+writeReview),e=>e.stderr.includes('42501'));
  await call(ownerWa,'waOther',403);
  await call({...ownerWa,sourceId:unbound.sourceId},'waOwner',403);
  await call({...ownerWa,sourceId:waRef},'waOwner',400);
  assert.deepEqual(await call(publicWa),{profile:null});
  assert.equal((await call(ownerWa,'waOwner')).draft.revision,0);
  const waTrip={...draft.offerings[0],jurisdiction:'WA',waterway:'Synthetic WA water',
   species:['Chinook Salmon'],gearIds:['forward-facing-sonar'],
   tripFeatures:{electronicsIds:['garmin-livescope-plus'],beginnerFriendly:false}};
  await db('UPDATE rmg_private.booking_trip_features_control_v1 SET enabled=true WHERE singleton;');
  const savedWa=await call({operation:'owner_save',...wa,expectedRevision:0,draft:{vessels:[],offerings:[waTrip]}},'waOwner');
  assert.equal(savedWa.draft.revision,1);
  await call({operation:'owner_save',...wa,expectedRevision:0,draft:{vessels:[],offerings:[waTrip]}},'waOwner',409);
  const proposalWa=await call({operation:'owner_submit',...wa,expectedRevision:1},'waOwner');
  assert.deepEqual(await call(publicWa),{profile:null});
  const offerQueue=await call({operation:'moderator_list',offset:0,limit:50},'moderator');
  const tripRow=offerQueue.items.find(item=>item.id===proposalWa.proposal.id);
  assert.equal(tripRow.jurisdiction,'WA');
  assert.equal(tripRow.sourceId,wa.sourceId);
  await call({operation:'moderator_decide',proposalId:tripRow.id,approve:true,
   reason:'Synthetic approved Washington offering'},'moderator');
  const publishedWa=await call(publicWa);
  assert.equal(publishedWa.profile.sourceId,wa.sourceId);
  assert.deepEqual(publishedWa.profile.offerings,[waTrip]);
  assert.deepEqual(await call(washingtonBatch),{items:[publishedWa.profile],nextCursor:null});
  const evidence=(await launch(discovery)).items;
  assert.deepEqual(evidence.map(row=>row.sourceId),[wa.sourceId]);
  assert.deepEqual(evidence[0].trip.electronicsIds,['garmin-livescope-plus']);
  assert.equal(evidence[0].trip.beginnerFriendly,false);
  assert.deepEqual(evidence[0].trip.gearIds,['forward-facing-sonar']);
  assert.deepEqual(evidence[0].trip.species,['Chinook Salmon']);
  const exactVersion=waVersions[wa.sourceId];
  waVersions[wa.sourceId]='ff'.repeat(32);
  try {
   assert.deepEqual(await availability(wa),{available:false});
   assert.deepEqual(await call(publicWa),{profile:null});
   assert.deepEqual(await call(washingtonBatch),{items:[],nextCursor:null});
   assert.deepEqual(await launch(discovery),{items:[],nextCursor:null});
   await call(ownerWa,'waOwner',404);
  } finally {
   waVersions[wa.sourceId]=exactVersion;
  }
  flags.RMG_WA_CLAIMS_ENABLED='false';
  try {
   assert.deepEqual(await availability(wa),{available:false});
   assert.deepEqual(await call(publicWa),{profile:null});
   assert.deepEqual(await call(washingtonBatch),{items:[],nextCursor:null});
   assert.deepEqual(await launch(discovery),{items:[],nextCursor:null});
   await call(ownerWa,'waOwner',400);
  } finally {
   flags.RMG_WA_CLAIMS_ENABLED='true';
  }
  console.log('PASS post-stars exact public profile/batch parity and isolation on stale version and app-only pause');
  assert.deepEqual(await call({...publicWa,sourceId:unbound.sourceId}),{profile:null});
  assert.ok((await call({operation:'public_batch',afterSourceId:null,limit:100})).items.every(item=>item.jurisdiction==='OR'));
  assert.deepEqual(await call(profile),oregonPublication);
  assert.equal(await db(reviewSql),ratingsBefore);

  const ownerState=await call(ownerWa,'waOwner');
  await run('psql',[...psql,'-1','-f',waClaimPause]);
  assert.deepEqual(await availability(wa),{available:false});
  await call(ownerWa,'waOwner',503);
  assert.deepEqual(await call(publicWa),{profile:null});
  assert.deepEqual(await call(washingtonBatch),{items:[],nextCursor:null});
  assert.deepEqual(await call(profile),oregonPublication);
  assert.deepEqual(await availability(source),{available:true});
  assert.equal(await db(reviewSql),ratingsBefore);
  await db('UPDATE rmg_private.wa_listed_claim_control_v1 SET enabled=true WHERE singleton;');
  assert.deepEqual(await call(ownerWa,'waOwner'),ownerState);
  assert.deepEqual(await call(publicWa),publishedWa);
  console.log('PASS WA private intake before proof, receipt-bound independent verification/approval, exact owner publication and data-preserving WA-only pause');
 }
}finally{
 await new Promise(resolve=>server.close(resolve));
}
