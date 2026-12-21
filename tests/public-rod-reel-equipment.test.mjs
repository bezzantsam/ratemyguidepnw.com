import assert from 'node:assert/strict';
import test from 'node:test';
import {projectTripEvidencePage} from '../lib/backend-launch/public-trip-evidence.mjs';
import {equipmentCatalog, publicRodReelEquipment} from '../lib/trip-features/catalog.mjs';

test('public tackle resolves exact matches within the same catalog brand and category', () => {
  for (const kind of ['rod', 'reel']) {
    for (const {brand, aliases, models} of equipmentCatalog[kind]) {
      for (const name of [brand, ...aliases]) {
        assert.deepEqual(publicRodReelEquipment({brand: name}, kind), {brand});
        for (const model of models) {
          assert.deepEqual(publicRodReelEquipment({brand: name, model}, kind), {brand, model});
        }
      }
    }
  }
  assert.equal(publicRodReelEquipment({brand: 'Lami'}, 'reel'), null);
  assert.equal(publicRodReelEquipment({brand: 'Avet Reels'}, 'rod'), null);
  assert.equal(publicRodReelEquipment({brand: 'Daiwa'}, 'boat'), null);
  assert.deepEqual(publicRodReelEquipment({brand: 'Dáiwa', model: 1500}, 'reel'), {brand: 'Daiwa'});
});

test('anonymous page keeps only canonical tackle on its own trip for both roles', () => {
  const emptyTrip = {jurisdiction:'OR', species:[], waterwayId:null, waters:[], areas:[],
    methodIds:[], gearIds:[], months:[], ports:[]};
  const trip = {...emptyTrip, species:['Sturgeon'],
    rods:[{brand:'G Loomis',model:'custom finish',memo:'private'}, {brand:'GLoomis'},
      {brand:'custom maker',model:'North Coast SS Rods'}, {brand:'Daiwa',model:'north coast ss rods'}],
    reels:[{brand:'Avet Reels',model:'North Coast SS Rods'}, {brand:'Lami'}]};
  const item = trip => ({sourceJurisdiction:'OR',sourceId:'OG.0000001',trip});
  const overflow = {...emptyTrip,reels:Array.from({length:9},()=>({brand:'Avet'}))};
  for (const captain of [false,true]) {
    assert.deepEqual(projectTripEvidencePage({items:[item(trip),item(overflow)],nextCursor:null},
      'OR',2,new Map(),captain), {items:[
      item({...emptyTrip,species:['Sturgeon'],rods:[{brand:'G. Loomis'},{brand:'Daiwa',model:'North Coast SS Rods'}],
        reels:[{brand:'Avet'}]}), item(emptyTrip)],nextCursor:null});
  }
});

test('regional rod aliases canonicalize within the named maker without inventing a model',()=>{
  const family='X-Troll Salmon Trolling Rods';
  assert.deepEqual(publicRodReelEquipment({brand:'Okuma',model:'X Troll Rods'},'rod'),{brand:'Okuma',model:family});
  assert.deepEqual(publicRodReelEquipment({brand:'Okuma',model:'xt c 992xh'},'rod'),{brand:'Okuma',model:'XT-C-992XH'});
  assert.equal(publicRodReelEquipment({brand:'X-Troll'},'rod'),null);
  assert.deepEqual(publicRodReelEquipment({brand:'Talon Rods',model:'TRO104'},'rod'),{brand:'Talon',model:'TRO104'});
  assert.deepEqual(publicRodReelEquipment({brand:'Talon Rods',model:'X-Troll'},'rod'),{brand:'Talon'});
  assert.deepEqual(publicRodReelEquipment({brand:'Lami',model:'xcc 934 gh'},'rod'),{brand:'Lamiglas',model:'XCC934GH'});
  assert.deepEqual(publicRodReelEquipment({brand:'Loomis',model:'GCX 1265-2C SATR'},'rod'),{brand:'G. Loomis',model:'GCX 1265-2C SATR'});
  assert.deepEqual(publicRodReelEquipment({brand:'G. Loomis Rods',model:'Synthetic rod'},'rod'),{brand:'G. Loomis'});
  assert.equal(publicRodReelEquipment({brand:'Talon'},'reel'),null);
});
