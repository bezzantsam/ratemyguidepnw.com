import test from 'node:test';
import assert from 'node:assert/strict';
import {validBoatLengthFt,validEquipmentTrip,validGuideTripFeaturesDraft,validTripFeatureName,validTripFeatures} from '../lib/trip-features/model.mjs';
import {equipmentCatalog,saltwaterPorts} from '../lib/trip-features/catalog.mjs';
import {marineElectronicsCatalog} from '../lib/trip-features/marine-electronics.mjs';

test('trip features distinguish skipped, explicit zero, unknown fees and role-specific outcomes',()=>{
  const values={
    boat:{brand:'Guide custom make'},rods:[{brand:'Shimano'},{brand:'Shimano',model:'Custom model'}],
    ports:[{state:'OR',name:'Custom port'},{state:'WA',name:'Custom port'}],
    filleting:{status:'extra',fee:{cents:0,basis:'per_fish'}},bagging:{status:'extra'},
    price:{cents:Number.MAX_SAFE_INTEGER,basis:'per_boat'},
  };
  assert.equal(validTripFeatures({},'angler'),true);
  assert.equal(validTripFeatures(values,'guide'),true);
  assert.equal(validTripFeatures({...values,limitReached:'not_applicable'},'angler'),true);
  assert.equal(validTripFeatures({...values,limitReached:'not_applicable'},'guide'),false);
  for(const invalid of [
    {bagging:{status:'included',fee:{cents:0,basis:'per_person'}}},
    {price:{cents:-1,basis:'per_boat'}},{price:{cents:1.5,basis:'per_boat'}},
    {price:{cents:Number.MAX_SAFE_INTEGER+1,basis:'per_boat'}},
    {price:{cents:0,basis:'per_fish'}},{boat:{model:'Unknown make'}},
    {limits:'guaranteed'},null,[],new Date(),
  ]) assert.equal(validTripFeatures(invalid,'angler'),false);
});

test('limits, custom labels, exact state and case-insensitive duplicates follow the SQL shape',()=>{
  assert.equal(validTripFeatureName('🛥'.repeat(80)),true);
  for(const name of ['', ' trailing', 'line\nbreak', 'a'.repeat(81),'\uD800'])
    assert.equal(validTripFeatureName(name),false);
  assert.equal(validTripFeatures({ports:[{state:'OR',name:'My port'},{state:'OR',name:'MY PORT'}]},'guide'),false);
  assert.equal(validTripFeatures({ports:[{state:'BC',name:'Port'}]},'guide'),false);
  assert.equal(validTripFeatures({rods:[{brand:'Brand'},{brand:'brand'}]},'angler'),false);
  assert.equal(validTripFeatures({rods:[]},'angler'),false);
  assert.equal(validTripFeatures({reels:Array.from({length:9},(_,i)=>({brand:`Model ${i}`}))},'guide'),false);
  const large=Array.from({length:8},(_,i)=>({brand:String(i)+'🛥'.repeat(79),model:'🛥'.repeat(80)}));
  const ports=Array.from({length:16},(_,i)=>({state:'OR',name:String(i)+'🛥'.repeat(78)}));
  assert.equal(validTripFeatures({rods:large,reels:large,ports},'guide'),false);
});

test('public custom names reject the existing offering contact and markup patterns in every position',()=>{
  const restricted=['Book at booking@example.invalid','HTTPS://example.invalid','www.example.invalid',
    'Call 503-555-0100','Call 503.555.0100','Call 5035550100','<b>Fixture model</b>'];
  for(const name of restricted){
    assert.equal(validTripFeatureName(name),false,name);
    for(const value of [{boat:{brand:name}},{rods:[{brand:'Fixture',model:name}]},
      {reels:[{brand:name}]},{ports:[{state:'WA',name}]}]){
      assert.equal(validTripFeatures(value,'angler'),false);
      assert.equal(validTripFeatures(value,'guide'),false);
    }
  }
  for(const name of ['Fixture & Family',"7’6\" 10–20 lb",'West Landing (Pier 5)']){
    assert.equal(validTripFeatureName(name),true,name);
  }
  for(const entries of Object.values(equipmentCatalog)){
    for(const {brand,models} of entries)for(const name of [brand,...models]){
      assert.equal(validTripFeatureName(name),true,name);
    }
  }
  for(const {name} of saltwaterPorts)assert.equal(validTripFeatureName(name),true,name);
});

test('explicit fishing observations use canonical IDs, a numeric month, and the angler role',()=>{
  const observation={methodIds:['trolling','bottom-fishing'],gearIds:['gps-anchor','downriggers'],fishedMonth:11};
  assert.equal(validTripFeatures(observation,'angler'),true);
  assert.equal(validTripFeatures(observation,'guide'),false);
  assert.equal(validTripFeatures({gearIds:['forward-facing-sonar']},'angler'),true);
  assert.equal(validTripFeatures({methodIds:['clam-digging'],gearIds:['manual-downriggers','clam-guns']},'angler'),true);
  assert.equal(validTripFeatures({price:{cents:0,basis:'per_person'}},'angler'),true);
  for(const value of [
    {methodIds:['Trolling']},{methodIds:['gps-anchor']},{gearIds:['trolling']},
    {gearIds:['gps-anchor','gps-anchor']},{methodIds:[]},{gearIds:null},
    {fishedMonth:0},{fishedMonth:13},{fishedMonth:'11'},{fishedMonth:3.5},{fishedMonth:null},
  ])assert.equal(validTripFeatures(value,'angler'),false);
  for(const value of [{methodIds:['trolling']},{gearIds:['gps-anchor']},{fishedMonth:1}]){
    assert.equal(validTripFeatures(value,'angler'),true);
    assert.equal(validTripFeatures(value,'guide'),false);
  }
});

test('observed boat length and beginner experience use exact optional types by role',()=>{
  for(const length of [4,4.1,23.6,199.9,200]){
    assert.equal(validBoatLengthFt(length),true);
    assert.equal(validTripFeatures({boatLengthFt:length},'angler'),true);
    assert.equal(validTripFeatures({boatLengthFt:length},'guide'),false);
  }
  for(const length of [null,'24',0,3.9,200.1,12.25,Infinity,NaN]){
    assert.equal(validBoatLengthFt(length),false);
    assert.equal(validTripFeatures({boatLengthFt:length},'angler'),false);
  }
  for(const role of ['angler','guide']){
    assert.equal(validTripFeatures({},role),true);
    assert.equal(validTripFeatures({beginnerFriendly:true},role),true);
    assert.equal(validTripFeatures({beginnerFriendly:false},role),true);
    for(const invalid of [null,'false',1,0])assert.equal(validTripFeatures({beginnerFriendly:invalid},role),false);
  }
});

test('electronics choices are unique exact product IDs and work for both authors',async()=>{
  const {marineElectronicsCatalog}=await import('../lib/trip-features/marine-electronics.mjs');
  const {maxTripElectronics}=await import('../lib/trip-features/model.mjs');
  const ids=marineElectronicsCatalog.slice(0,maxTripElectronics+1).map(product=>product.id);
  assert.equal(ids.length,maxTripElectronics+1);
  for(const role of ['angler','guide']){
    assert.equal(validTripFeatures({electronicsIds:ids.slice(0,-1)},role),true);
    for(const electronicsIds of [ids,[],null,[ids[0],ids[0]],['made-up-product'],[ids[0].toUpperCase()]])
      assert.equal(validTripFeatures({electronicsIds},role),false);
  }
});

test('pending captain negatives are exact guide-only gear IDs and cannot contradict selected gear',()=>{
  const unavailableGearIds=['marine-autopilot','manual-downriggers'];
  assert.equal(validTripFeatures({unavailableGearIds},'guide',['gps-anchor']),true);
  assert.equal(validTripFeatures({unavailableGearIds},'guide',['marine-autopilot']),false);
  assert.equal(validTripFeatures({unavailableGearIds},'angler'),false);
  for(const invalid of [[],['Marine autopilot'],['heated-boat'],['marine-autopilot','marine-autopilot']]){
    assert.equal(validTripFeatures({unavailableGearIds:invalid},'guide'),false);
  }
});

test('equipment trip bindings accept only exact offering/vessel IDs and int32 publication versions',()=>{
  const trip={offeringId:'p12',vesselId:'v3',publishedVersion:2};
  assert.equal(validEquipmentTrip(trip),true);
  for(const invalid of [null,{}, {...trip,offeringId:'p0'}, {...trip,vesselId:'v10000'},
    {...trip,publishedVersion:2**31}, {...trip,publishedVersion:'2'}, {...trip,scopeId:'private'}]){
    assert.equal(validEquipmentTrip(invalid),false);
  }
});

test('only guide draft validation accepts an explicit empty list to clear gear negatives',()=>{
  const cleared={unavailableGearIds:[],beginnerFriendly:false};
  assert.equal(validGuideTripFeaturesDraft(cleared,['marine-autopilot']),true);
  assert.equal(validTripFeatures(cleared,'guide'),false);
  assert.equal(validTripFeatures(cleared,'angler'),false);
  assert.equal(validGuideTripFeaturesDraft({unavailableGearIds:['marine-autopilot']},['marine-autopilot']),false);
  assert.equal(validGuideTripFeaturesDraft({unavailableGearIds:['heated-boat']}),false);
  assert.equal(validGuideTripFeaturesDraft({unavailableGearIds:['marine-autopilot','marine-autopilot']}),false);
});

test('captain writes reject exact electronics from a denied category without breaking legacy reads',()=>{
  for(const {id,categoryId} of marineElectronicsCatalog){
    const conflict={electronicsIds:[id],unavailableGearIds:[categoryId]};
    assert.equal(validGuideTripFeaturesDraft(conflict),false,id);
    assert.equal(validTripFeatures(conflict,'guide'),true,id);
    assert.equal(validGuideTripFeaturesDraft({...conflict,unavailableGearIds:[]}),true,id);
  }
  assert.equal(validGuideTripFeaturesDraft({electronicsIds:['simrad-halo24'],unavailableGearIds:['thermal-camera']}),true);
  assert.equal(validTripFeatures({electronicsIds:['simrad-halo24']},'angler'),true);
});

test('an explicit electronics clear is allowed only in guide draft writes',()=>{
  const clear={electronicsIds:[]};
  assert.equal(validGuideTripFeaturesDraft(clear),true);
  assert.equal(validGuideTripFeaturesDraft({unavailableGearIds:[],...clear}),true);
  assert.equal(validGuideTripFeaturesDraft({unavailableGearIds:['marine-radar'],...clear}),true);
  assert.equal(validTripFeatures(clear,'guide'),false);
  assert.equal(validTripFeatures(clear,'angler'),false);
  assert.equal(validGuideTripFeaturesDraft({beginnerFriendly:false}),true);
  for(const electronicsIds of [null,'',{},['unknown-product']]){
    assert.equal(validGuideTripFeaturesDraft({electronicsIds}),false);
  }
});

test('captain author validation rejects canonical downrigger conflicts without rewriting legacy gear',()=>{
  for(const available of ['downriggers','manual-downriggers','electric-downriggers']){
    for(const unavailable of ['downriggers','manual-downriggers','electric-downriggers']){
      const selected=[available];
      const value={unavailableGearIds:[unavailable]};
      assert.equal(validGuideTripFeaturesDraft(value,selected),false);
      assert.deepEqual(selected,[available]);
      assert.deepEqual(value.unavailableGearIds,[unavailable]);
    }
  }
  const prior={unavailableGearIds:['downriggers']};
  assert.equal(validTripFeatures(prior,'guide',['electric-downriggers']),true);
  assert.equal(validGuideTripFeaturesDraft({unavailableGearIds:['marine-radar']},['electric-downriggers']),true);
});

test('a positive rod holder model conflicts with an unavailable parent capability',()=>{
  const unavailableGearIds=['trolling-rod-holders'];
  for(const selected of ['folbe-advantage','folbe-advantage-jr','scotty-striker','tempress-fish-on-original']){
    assert.equal(validGuideTripFeaturesDraft({unavailableGearIds},[selected]),false);
  }
  assert.equal(validGuideTripFeaturesDraft({unavailableGearIds},['offshore-outboard-bracket']),true);
});

test('only a captain draft accepts null for a first-timer answer',()=>{
  const clear={beginnerFriendly:null};
  assert.equal(validGuideTripFeaturesDraft(clear),true);
  assert.equal(validTripFeatures(clear,'guide'),false);
  assert.equal(validTripFeatures(clear,'angler'),false);
  for(const invalid of ['false',0,undefined]){
    assert.equal(validGuideTripFeaturesDraft({beginnerFriendly:invalid}),false);
  }
});
