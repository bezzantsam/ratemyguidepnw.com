import {installedTaxonomySql} from './taxonomy-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {validate,validateTripResponses,safeReturnTo} from '../../lib/backend-launch/validation.mjs';
const review={operation:'submit_review',jurisdiction:'OR',sourceId:'or-1',quality:5,intensity:3,wouldBookAgain:true,body:'x'.repeat(80),firsthandAttested:true,relationship:'none'};
const claim={operation:'submit_claim',jurisdiction:'OR',sourceId:'or-1',claimantName:'Test Name',businessName:'',evidence:'e'.repeat(20)};
test('review requires firsthand, full ratings, disclosure and source identity',()=>{
 assert.equal(validate(review),true);
 for(const change of [{firsthandAttested:false},{relationship:'unknown'},{quality:0},{quality:6},{quality:'5'},{intensity:0},{wouldBookAgain:'no'},{body:'x'.repeat(3001)},{jurisdiction:'CA'},{sourceId:''},{status:'published'},{authorId:'other'}])assert.equal(validate({...review,...change}),false,JSON.stringify(change));
 assert.equal(validate({...review,intensity:null,wouldBookAgain:null,body:'Good'}),true);
 const {intensity,wouldBookAgain,...basic}=review;assert.equal(validate({...basic,body:'Good'}),true);
});
test('claim evidence is optional (patch 38), capped at 1,200, and forged status is refused',()=>{
 assert.equal(validate(claim),true);
 assert.equal(validate({...claim,evidence:'e'.repeat(1200)}),true);
 for(const evidence of ['','  ','short'])assert.equal(validate({...claim,evidence}),true,evidence);
 for(const change of [{evidence:null},{evidence:'e'.repeat(1201)},{claimantName:'x'},{businessName:null},{status:'approved'},{claimantId:'other'}])assert.equal(validate({...claim,...change}),false);
});
test('operator and status inputs are bounded and cannot assert authority',()=>{
 const id='00000000-0000-0000-0000-000000000001';
 assert.equal(validate({operation:'own_status',kind:'review',id}),true);
 assert.equal(validate({operation:'own_status',kind:'review',id:'bad'}),false);
 assert.equal(validate({operation:'operator_queue',kind:'claim',offset:0,limit:100}),true);
 assert.equal(validate({operation:'operator_queue',kind:'claim',offset:0,limit:101}),false);
 assert.equal(validate({operation:'operator_queue',kind:'claim',offset:0,limit:1,isAdmin:true}),false);
 // Patch 31 (owner decision): a claim approves in one click, so its note may be short or blank.
 assert.equal(validate({operation:'operator_decide',kind:'claim',id,approve:true,reason:'short'}),true);
 assert.equal(validate({operation:'operator_decide',kind:'claim',id,approve:true,reason:''}),true);
 assert.equal(validate({operation:'operator_decide',kind:'claim',id,approve:true,reason:'x'.repeat(501)}),false);
 assert.equal(validate({operation:'operator_decide',kind:'claim',id,approve:true,reason:'evidence independently checked'}),true);
 // Patch 36: pending reviews and review edits approve in one click too; every rejection still needs a reason.
 for(const kind of ['claim','review','revision']){
  for(const reason of ['','ok','x'.repeat(500)])assert.equal(validate({operation:'operator_decide',kind,id,approve:true,reason}),true,kind+' approve '+reason.length);
  assert.equal(validate({operation:'operator_decide',kind,id,approve:true,reason:'x'.repeat(501)}),false);
  assert.equal(validate({operation:'operator_decide',kind,id,approve:true,reason:'a\0b'}),false);
  for(const reason of ['','   ','\n'])assert.equal(validate({operation:'operator_decide',kind,id,approve:false,reason}),false,kind+' blank reject');
  assert.equal(validate({operation:'operator_decide',kind,id,approve:false,reason:'Duplicate'}),true);
  assert.equal(validate({operation:'operator_decide',kind,id,approve:false,reason:'x'.repeat(501)}),false);
  assert.equal(validate({operation:'operator_decide',kind,id,approve:false}),false);
 }
});
test('owner edit contract excludes registry identity and review fields',()=>{
 const x={operation:'edit_details',jurisdiction:'WA',sourceId:'wa-123',boat:'',gear:'',yearsExperience:null,expertise:'',species:''};
 assert.equal(validate(x),true);assert.equal(validate({...x,boat:'b'.repeat(250),gear:'g'.repeat(500),yearsExperience:80,expertise:'e'.repeat(500),species:'s'.repeat(350)}),true);
 for(const change of [{licenseNumber:'123'},{reviewId:'123'},{boat:'b'.repeat(251)},{gear:'g'.repeat(501)},{yearsExperience:81},{expertise:'e'.repeat(501)},{species:'s'.repeat(351)}])assert.equal(validate({...x,...change}),false);
});
test('versioned answers distinguish missing, not applicable, false and a rating',()=>{
 const v={version:1,answers:{children_present:{state:'answered',value:false},guide_patience:{state:'not_applicable'},effort:{state:'answered',value:1}}};
 assert.equal(validateTripResponses(undefined),true);assert.equal(validateTripResponses(null),true);assert.equal(validateTripResponses(v),true);
 for(const bad of [{version:4,answers:{}},{version:1,answers:{religion:{state:'answered',value:'x'}}},{version:1,answers:{children_present:{state:'answered',value:null}}},{version:1,answers:{effort:{state:'answered',value:0}}},{version:1,answers:{guide_patience:{state:'not_applicable',value:1}}},{version:1,answers:{children_name:{state:'answered',value:'child'}}}])assert.equal(validateTripResponses(bad),false);
 assert.equal(validate({...review,tripResponses:v}),true);assert.equal(validate({...review,tripResponses:{version:1,answers:{politics:{state:'answered',value:'x'}}}}),false);
});
test('auth return accepts only allowed internal destinations and intent',()=>{
 assert.equal(safeReturnTo('/guides/og-123?intent=review#write-review'),'/guides/og-123?intent=review#write-review');
 assert.equal(safeReturnTo('/claim/OG.A%26B'),'/claim/OG.A%26B');
 const id='00000000-0000-0000-0000-000000000001',other='00000000-0000-0000-0000-000000000002';
 assert.equal(safeReturnTo(`/guides/og-123?review=${id}`),`/guides/og-123?review=${id}`);
 assert.equal(safeReturnTo(`/washington/wa-123#review-${id}`),`/washington/wa-123#review-${id}`);
 assert.equal(safeReturnTo(`/guides/og-123?review=${id}#review-${id}`),`/guides/og-123?review=${id}#review-${id}`);
 for(const bad of ['https://evil.example/','//evil.example/','/\\evil.example','/%2f%2fevil.example','/guides/a?token=secret','/guides/a#private','/other','/guides/a\n',`/guides/a?review=${id}&x=1`,`/guides/a?review=${id}#review-${other}`,`/admin?review=${id}`,`/guides/a?intent=review#review-${id}`,`/guides/a?review=${id}#write-review`])assert.equal(safeReturnTo(bad),null,bad);
});

test('trip survey records subjective ratings independently of fish landed, including zero',()=>{
 const answered=value=>({state:'answered',value});
 const valid=answers=>validateTripResponses({version:1,answers});
 assert.equal(valid({organization:answered(3),kindness:answered(5),fishiness:answered(1),fish_landed:answered(0)}),true);
 assert.equal(valid({fishiness:answered(5),fish_landed:answered(2147483647)}),true);
 assert.equal(valid({fishiness:answered(5)}),true);
 assert.equal(valid({fish_landed:{state:'not_applicable'}}),true);
 for(const value of [-1,1.5,2147483648,'0',null,true]){
  assert.equal(valid({fish_landed:answered(value)}),false);
 }
 for(const key of ['fishiness','kindness']){
  for(const value of [0,2.5,6,'3'])assert.equal(valid({[key]:answered(value)}),false);
 }
});

test('optional narrative accepts absence and trims before enforcing the Unicode length limit',()=>{
 const {body,...base}=review;
 for(const optional of [{},{body:null},{body:''},{body:' \t\n\u00a0\u3000\ufeff '},{body:' \t'+'🎣'.repeat(3000)+'\n'}]){
  assert.equal(validate({...base,...optional}),true);
 }
 for(const invalid of [false,{},'a\0b','🎣'.repeat(3001)]){
  assert.equal(validate({...base,body:invalid}),false);
 }
});

test('trip v2 accepts catalog species, boat comfort and observed sonar independently of overall stars',()=>{
 const answered=value=>({state:'answered',value}),na={state:'not_applicable'};
 const valid=answers=>validateTripResponses({version:2,answers});
 const targets=['Halibut','Lingcod','Rockfish','Sturgeon','Walleye'];
 assert.ok(valid({target_species:answered(targets),boat_cover:answered(false),boat_heat:na,boat_seating:answered(2),boat_comfort:answered(5),
  forward_sonar:answered('used'),forward_sonar_skill:na,forward_sonar_explanation:answered(3)}));
 for(const value of [[],['Rockfish','Rockfish'],['unlisted'],['Unknown','Rockfish'],[null],[{}],'Rockfish'])assert.equal(valid({target_species:answered(value)}),false);
 for(const state of ['used','unused','absent','unknown'])assert.ok(valid({forward_sonar:answered(state)}));
 for(const answers of [{boat_cover:answered('no')},{boat_seating:answered(6)},{forward_sonar:answered('other')},{forward_sonar_skill:answered(3)},{forward_sonar:answered('unused'),forward_sonar_explanation:na}])assert.equal(valid(answers),false);
 for(const answers of [{target_species:answered(targets)},{boat_cover:na}])assert.equal(validateTripResponses({version:1,answers}),false);
 for(const version of [1,2])assert.ok(validateTripResponses({version,answers:{target_species:answered('chinook')}}));
});

test('trip v3 accepts an observed smoking answer and nothing else in its place',()=>{
 const valid=(answer,version=3)=>validateTripResponses({version,answers:{guide_smoked:answer}});
 for(const value of ['yes','no','unsure'])assert.ok(valid({state:'answered',value}));
 for(const answer of [{state:'answered',value:'maybe'},{state:'answered',value:true},{state:'answered'},{state:'not_applicable'}])assert.equal(valid(answer),false);
 for(const version of [1,2])assert.equal(valid({state:'answered',value:'no'},version),false);
});

test('PostgreSQL and the review picker use the same species catalog',async()=>{
 const {reviewSpecies}=await import('../../lib/guide-offerings/review-species.mjs');
 const sql=installedTaxonomySql('review-trip-details-v2.sql','rmg_private.valid_trip_responses(jsonb)');
 const match=sql.match(/offering_choices_v1\(val,ARRAY\[([\s\S]*?)\],1,(\d+)\)/);
 assert.ok(match);
 assert.deepEqual([...match[1].matchAll(/'([^']+)'/g)].map(item=>item[1]).sort(),[...reviewSpecies].sort());
 assert.equal(Number(match[2]),reviewSpecies.length);
});


test('PostgreSQL and the angler picker use the same observed method and gear IDs',async()=>{
 const {fishingOptions}=await import('../../lib/captain-fishing/catalog.mjs');
 const sql=installedTaxonomySql('review-trip-discovery-v1.sql','rmg_private.valid_booking_trip_features_v1(jsonb,text)',
  {boatElectronics:true,tripEquipment:true,rodHolderModels:true});
 for(const [key,kind] of [['methodIds','method'],['gearIds','gear']]){
  const match=sql.match(new RegExp("offering_choices_v1\\(doc->'"+key+"',\\s*ARRAY\\[([^\\]]+)\\],1,(\\d+)\\)"));
  assert.ok(match,key);
  const expected=fishingOptions.filter(option=>option.kind===kind).map(option=>option.id).sort();
  assert.deepEqual([...match[1].matchAll(/'([^']+)'/g)].map(item=>item[1]).sort(),expected);
  assert.equal(Number(match[2]),expected.length);
 }
});

test('PostgreSQL and the transport share the exact product list and limit',async()=>{
 const {marineElectronicsCatalog}=await import('../../lib/trip-features/marine-electronics.mjs');
 const {maxTripElectronics}=await import('../../lib/trip-features/model.mjs');
 const migration=readFileSync('supabase/review-candidates/trip-discovery-equipment-first-timers-v1.sql','utf8');
 const catalog=migration.split('SELECT unnest(ids),category FROM (VALUES')[1].split(') catalog(category,ids)')[0];
 const categories=[...catalog.matchAll(/\('([^']+)',ARRAY\[([^\]]+)\]\)/g)];
 const productCategories=Object.fromEntries(categories.flatMap(([,category,products])=>
  [...products.matchAll(/'([^']+)'/g)].map(([,id])=>[id,category])));
 assert.deepEqual(productCategories,Object.fromEntries(marineElectronicsCatalog.map(({id,categoryId})=>[id,categoryId])));
 const limit=migration.match(/ARRAY\(SELECT product_id FROM rmg_private\.trip_electronics_catalog_v1\(\)\),1,(\d+)\)/);
 assert.equal(Number(limit?.[1]),maxTripElectronics);
});


test('catch-care v3 is optional and enforces its exact enum and rating domain',()=>{
 const answered=value=>({state:'answered',value});
 const v3=answers=>({version:3,answers});
 for(const value of ['yes','no','unsure'])assert.equal(validateTripResponses(v3({catch_iced:answered(value)})),true);
 assert.equal(validateTripResponses(v3({})),true);
 assert.equal(validateTripResponses(v3({catch_iced:{state:'not_applicable'},catch_care:answered(5)})),true);
 for(const answers of [{catch_iced:answered('unknown')},{catch_iced:answered(true)},{catch_iced:{state:'not_applicable',value:'no'}},
  {catch_care:answered('4')},{catch_care:answered(6)},{catch_care:answered(2.5)},{catch_care:{state:'not_applicable'}}]){
  assert.equal(validateTripResponses(v3(answers)),false);
 }
 assert.equal(validateTripResponses({version:2,answers:{catch_care:answered(4)}}),false);
});
