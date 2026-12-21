import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

const guideFeatures={
 boat:{brand:'Synthetic Boat Works',model:'Fixture 20'},
 rods:[{brand:'Synthetic Rod Craft'},{brand:'Synthetic Rod Craft',model:'Fixture A'}],
 reels:[{brand:'Synthetic Reel Lab',model:'Fixture 300'}],
 ports:[{state:'OR',name:'Fixture Bay'},{state:'WA',name:'Fixture Bay'}],
 filleting:{status:'included'},
 bagging:{status:'extra',fee:{cents:0,basis:'per_pound'}},
 price:{cents:45000,basis:'per_person'},
};
const anglerFeatures={...guideFeatures,limitReached:'no',price:{cents:0,basis:'per_boat'}};

export async function checkBookingFeatures({flags,db,launch,call,actors,sqlLiteral,wa,held,publicWa,ownerWa,photoSql,candidate,apply,rollback}){
 const or={jurisdiction:'OR',sourceId:'OG.0001225.F&F'};
 const auth='featureAngler';
 const eligible=[or,wa];
 const view=(source,id,client=launch,status=200)=>client({operation:'review_detail',...source,id},undefined,status);
 const survey={version:2,answers:{target_species:{state:'answered',value:['Halibut','Lingcod']},
  forward_sonar:{state:'answered',value:'used'},forward_sonar_skill:{state:'answered',value:5},
  fish_landed:{state:'answered',value:0}}};
 const create=(source,fields)=>({operation:'submit_review',...source,quality:5,firsthandAttested:true,
  relationship:'none',publish:true,requestId:randomUUID(),ratingVersion:1,...fields});
 const edit=(reviewId,fields)=>({operation:'submit_revision',reviewId,quality:4,firsthandAttested:true,
  relationship:'none',publish:true,requestId:randomUUID(),ratingVersion:1,...fields});
 const ownerSave=(revision,draft)=>({...ownerWa,operation:'owner_save',expectedRevision:revision,draft});
 const ownerSubmit=revision=>({...ownerWa,operation:'owner_submit',expectedRevision:revision});
 const operatorDecide=(id,approve)=>({operation:'moderator_decide',proposalId:id,approve,
  reason:'Synthetic independent booking feature approval'});
 const snapshot=await call(publicWa);
 const savedBefore=await call(ownerWa,'waOwner');
 const trip=savedBefore.draft.offerings[0];
 const chosen=tripFeatures=>({vessels:savedBefore.draft.vessels,offerings:[{...trip,tripFeatures}]});
 const post=create(or,{tripFeatures:anglerFeatures,tripResponses:survey});
 await db('INSERT INTO auth.users(id,email_confirmed_at) VALUES ('+sqlLiteral(actors[auth])+',now()),('+
  sqlLiteral(actors.featureWaAngler)+',now());');
 await apply(...(photoSql?[photoSql]:[]),...['review-trip-details-v2','booking-trip-features-v1',
  'review-booking-features-v1','offerings-booking-features-v1'].map(name=>candidate+name+'.sql'));
 if(photoSql){
  assert.equal(await db("SELECT string_agg(attname,',' ORDER BY attnum) FROM pg_attribute"+
   " WHERE attrelid='public.public_angler_reviews'::regclass AND attname IN ('catch_photo_id','trip_features')"),
   'catch_photo_id,trip_features');
  console.log('PASS ancestor catch-photo view column retained in its original position');
 }
 await db('UPDATE rmg_private.instant_review_control_v1 SET enabled=true WHERE singleton;');
 assert.deepEqual(await call(publicWa),snapshot);
 assert.deepEqual(await launch(post,auth,503),{error:'trip_features_unavailable'});
 flags.RMG_TRIP_FEATURES_ENABLED='true';
 assert.deepEqual(await launch(post,auth,503),{error:'trip_features_unavailable'});
 assert.deepEqual(await call(ownerSave(savedBefore.draft.revision,chosen(guideFeatures)),'waOwner',503),
  {error:'trip_features_unavailable'});
 assert.deepEqual(await call(ownerWa,'waOwner'),savedBefore);
 await db('UPDATE rmg_private.booking_trip_features_control_v1 SET enabled=true WHERE singleton;');
 assert.equal(await db("SELECT has_table_privilege('anon','rmg_private.booking_trip_features_control_v1','SELECT')"),'f');
 for(const invalid of [
  {...anglerFeatures,price:{cents:1.5,basis:'per_person'}},
  {...anglerFeatures,price:{cents:0,basis:'per_fish'}},
  {...anglerFeatures,price:{cents:9007199254740992,basis:'per_boat'}},
  {...anglerFeatures,ports:[{state:'WA',name:'Fixture Bay'},{state:'WA',name:'fixture bay'}]},
  {...anglerFeatures,bagging:{status:'included',fee:{cents:0,basis:'per_fish'}}},
  {...anglerFeatures,boat:{brand:'Contains\u0009Control'}},
  {...anglerFeatures,accountEmail:'synthetic only'},
 ])await launch(create(or,{tripFeatures:invalid}),auth,400);
 await launch(post,undefined,401);
 await launch(create(held,{tripFeatures:anglerFeatures}),auth,503);

 for(const source of eligible){
  const actor=source.jurisdiction==='WA'?'featureWaAngler':auth;
  const write=create(source,{tripFeatures:anglerFeatures,tripResponses:survey});
  const receipt=await launch(write,actor);
  assert.deepEqual(await launch(write,actor),receipt);
  let row=(await view(source,receipt.id)).review;
  assert.deepEqual(row.trip_features,anglerFeatures);
  assert.deepEqual(row.trip_responses,survey);
  assert.equal('author_id' in row,false);
  assert.equal(row.body,null);
  await launch(edit(receipt.id,{tripFeatures:null}),'instantOther',404);
  const earlierEditor=edit(receipt.id,{body:'Synthetic legacy style edit'});
  delete earlierEditor.publish;
  delete earlierEditor.requestId;
  const proposal=await launch(earlierEditor,actor);
  assert.equal(proposal.status,'pending');
  await launch({operation:'operator_decide',kind:'revision',id:proposal.id,approve:true,
   reason:'Synthetic independent approval of legacy edit'},'moderator');
  row=(await view(source,receipt.id)).review;
  assert.deepEqual(row.trip_features,anglerFeatures);
  assert.deepEqual(row.trip_responses,survey);
  const currentEdit=edit(receipt.id,{tripFeatures:source.jurisdiction==='WA'?null:{...anglerFeatures,limitReached:'unsure'}});
  assert.equal((await launch(currentEdit,actor)).id,receipt.id);
  assert.deepEqual((await view(source,receipt.id)).review.trip_features,
   source.jurisdiction==='WA'?null:{...anglerFeatures,limitReached:'unsure'});
  assert.equal((await view(source,receipt.id,rollback)).review.trip_features,undefined);
 }

 const invalidGuide=ownerSave(savedBefore.draft.revision,chosen(anglerFeatures));
 await call(invalidGuide,'waOwner',400);
 await call(ownerSave(savedBefore.draft.revision,chosen(guideFeatures)),'instantOther',403);
 const privateSave=await call(ownerSave(savedBefore.draft.revision,chosen(guideFeatures)),'waOwner');
 assert.deepEqual(privateSave.draft.offerings[0].tripFeatures,guideFeatures);
 assert.deepEqual(await call(publicWa),snapshot);
 await call(ownerSave(savedBefore.draft.revision,chosen(null)),'waOwner',409);
 const unmarkedDraft={vessels:savedBefore.draft.vessels,offerings:[{...trip,title:'Synthetic unrelated title'}]};
 const legacySave=await call(ownerSave(privateSave.draft.revision,unmarkedDraft),'waOwner');
 assert.deepEqual(legacySave.draft.offerings[0].tripFeatures,guideFeatures);
 const submitted=await call(ownerSubmit(legacySave.draft.revision),'waOwner');
 assert.deepEqual(await call(publicWa),snapshot);
 const queue=await call({operation:'moderator_list',offset:0,limit:50},'moderator');
 assert.deepEqual(queue.items.find(row=>row.id===submitted.proposal.id).draft.offerings[0].tripFeatures,guideFeatures);
 await call(operatorDecide(submitted.proposal.id,true),'waOwner',403);
 await call(operatorDecide(submitted.proposal.id,true),'moderator');
 assert.deepEqual((await call(publicWa)).profile.offerings[0].tripFeatures,guideFeatures);
 const retainedGuide=await call(publicWa);
 await apply(candidate+'booking-trip-features-disable-v1.sql');
 assert.deepEqual(await launch(create(or,{tripFeatures:anglerFeatures}),'waOther',503),
  {error:'trip_features_unavailable'});
 assert.deepEqual(await call(ownerSave(legacySave.draft.revision,chosen(null)),'waOwner',503),
  {error:'trip_features_unavailable'});
 const rollbackSave=await call(ownerSave(legacySave.draft.revision,unmarkedDraft),'waOwner');
 assert.deepEqual(rollbackSave.draft.offerings[0].tripFeatures,guideFeatures);
 assert.deepEqual(await call(publicWa),retainedGuide);
 await db('UPDATE rmg_private.booking_trip_features_control_v1 SET enabled=true WHERE singleton;');
 const cleared=await call(ownerSave(rollbackSave.draft.revision,chosen(null)),'waOwner');
 assert.equal(cleared.draft.offerings[0].tripFeatures,null);
 const clearProposal=await call(ownerSubmit(cleared.draft.revision),'waOwner');
 await call(operatorDecide(clearProposal.proposal.id,true),'moderator');
 assert.equal((await call(publicWa)).profile.offerings[0].tripFeatures,null);
 console.log('PASS booking features: OR/WA review v2 coexistence, author and moderator scope, captain pending privacy, legacy omission, clear and surgical pause');
}
