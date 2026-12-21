import assert from 'node:assert/strict';
import test from 'node:test';
import {
  fishingPlaceById, fishingRegions, namedWaterById, namedWaters,
  resolveFishingPlace, searchFishingRegions, searchNamedWaters,
} from '../lib/trip-features/waters.mjs';

test('every selectable source and name resolves to one state-qualified entry', () => {
  const entries = [...namedWaters, ...fishingRegions];
  assert.equal(new Set(entries.map(entry => entry.id)).size, entries.length);
  const regions = new Map(fishingRegions.map(region => [region.id, region]));
  for (const entry of entries) {
    assert.match(entry.id, new RegExp('^' + entry.state.toLowerCase() + '-[a-z0-9]+(?:-[a-z0-9]+)*$'));
    assert.equal(new URL(entry.source).protocol, 'https:');
    assert.equal(fishingPlaceById(entry.id), entry);
    assert.equal(resolveFishingPlace(entry.id), entry);
    for (const term of [entry.name, ...entry.aliases]) {
      assert.equal(resolveFishingPlace(term, entry.state), entry, term);
    }
    for (const id of entry.regionIds) {
      assert.equal(regions.get(id)?.state, entry.state);
      assert.notEqual(id, entry.id);
    }
  }
});

test('waters, jurisdictions and broader regions remain separately selectable', () => {
  const op = resolveFishingPlace(' OP ', 'WA');
  const reservation = resolveFishingPlace('Quinault Indian Reservation');
  assert.equal(op.id, 'wa-olympic-peninsula');
  assert.equal(op.kind, 'region');
  assert.equal(reservation.kind, 'reservation');
  assert.deepEqual(reservation.regionIds, [op.id]);
  assert.equal(namedWaterById(reservation.id), undefined);
  assert.equal(fishingPlaceById(reservation.id), reservation);
  assert.equal(searchFishingRegions('WA', 'Olympic Peninsula')[0], op);
  assert.equal(searchFishingRegions('WA', 'OP')[0], op);
  assert.equal(searchFishingRegions('WA', 'Quinault Indian Reservation')[0], reservation);
  assert.equal(searchFishingRegions('OR', 'OP').length, 0);
  const onPeninsula = searchNamedWaters('WA', 'OP').map(water => water.id);
  const onReservation = searchNamedWaters('WA', 'Quinault Reservation').map(water => water.id);
  for (const river of ['wa-quinault-river', 'wa-queets-river']) {
    assert(onPeninsula.includes(river));
    assert(!onReservation.includes(river));
    assert(onReservation.includes(river + '-quinault-reservation'));
  }
  assert(onReservation.includes('wa-lake-quinault'));
  assert(onReservation.includes('wa-cook-creek-quinault'));
  assert(!onPeninsula.includes('wa-kalama-river'));
  assert(!onPeninsula.includes(reservation.id));
});

test('Olympic Peninsula search includes its southern and eastern waters only in Washington', () => {
  const peninsula = searchNamedWaters('WA', 'OP');
  const reservation = searchNamedWaters('WA', 'Quinault Reservation');
  const oregon = searchNamedWaters('OR', 'Olympic Peninsula');
  for (const id of ['wa-lake-cushman', 'wa-wynoochee-lake', 'wa-skokomish-river',
    'wa-humptulips-river', 'wa-satsop-river', 'wa-wynoochee-river']) {
    const water = namedWaterById(id);
    assert(peninsula.includes(water), id);
    assert(!reservation.includes(water), id);
    assert(!oregon.includes(water), id);
    assert.equal(resolveFishingPlace(water.name, 'OR'), undefined);
  }
  assert(!peninsula.includes(namedWaterById('wa-chehalis-river')));
  assert(!peninsula.includes(namedWaterById('wa-lake-chelan')));
});

test('ambiguous or partial names can suggest choices without attaching the wrong location', () => {
  const cook = namedWaterById('wa-cook-creek-quinault');
  assert.equal(resolveFishingPlace('Cook Creek (Quinault River)', 'WA'), cook);
  assert.equal(resolveFishingPlace('Cook Creek'), undefined);
  assert.equal(resolveFishingPlace('Cook Creek', 'WA'), undefined);
  assert.equal(searchNamedWaters('OR', 'Cook Creek')[0].id, 'or-cook-creek-nehalem');
  assert.equal(searchNamedWaters('WA', 'Cook Creek')[0], cook);
  assert.equal(resolveFishingPlace('Quinault', 'WA'), undefined);
  assert.equal(resolveFishingPlace('Quinalt', 'WA'), undefined);
  assert.equal(resolveFishingPlace('Quinalt River', 'WA').id, 'wa-quinault-river');
  assert.equal(resolveFishingPlace('Quinalt Lake', 'WA').id, 'wa-lake-quinault');
  assert.equal(resolveFishingPlace('Quinalt Reservation', 'WA').id, 'wa-quinault-reservation');
  assert.equal(resolveFishingPlace('Quinalt Cook Creek', 'WA'), cook);
  assert.equal(searchFishingRegions('WA', 'Quinalt')[0].id, 'wa-quinault-reservation');
  for (const id of ['wa-quinault-river', 'wa-lake-quinault', cook.id]) {
    assert(searchNamedWaters('WA', 'Quinalt').some(place => place.id === id));
  }
  assert.equal(resolveFishingPlace('columbia river'), undefined);
  assert.equal(resolveFishingPlace('deschutes-river', 'WA').state, 'WA');
  assert.equal(resolveFishingPlace('deschutes-river', 'OR').state, 'OR');
  assert.equal(resolveFishingPlace('wa-kalama-river', 'OR'), undefined);
  assert.equal(resolveFishingPlace('Cowlitz', 'WA').id, 'wa-cowlitz-river');
  assert.equal(resolveFishingPlace('Kalama', 'WA').id, 'wa-kalama-river');
  assert.equal(fishingPlaceById('Cook Creek (Quinault Reservation)'), undefined);
  assert.equal(fishingPlaceById({id: 'wa-kalama-river'}), undefined);
});

test('existing Oregon and Washington captain labels remain discoverable alongside statewide waters', () => {
  const existing = {
    OR: ['Buoy 10 / Columbia Estuary', 'Lower Columbia River', 'Willamette River', 'Multnomah Channel', 'Tillamook Bay', 'Nehalem Bay', 'Nestucca River', 'Lower Deschutes River', 'Pacific Ocean / Oregon Coast'],
    WA: ['Buoy 10 / Columbia Estuary', 'Lower Columbia River', 'Cowlitz River', 'Kalama River', 'Lewis River', 'Drano Lake', 'Hanford Reach', 'Grays Harbor', 'Puget Sound', 'Strait of Juan de Fuca'],
  };
  for (const [state, terms] of Object.entries(existing)) {
    for (const term of terms) assert.equal(resolveFishingPlace(term, state)?.state, state, term);
  }
  assert.equal(resolveFishingPlace('Wilson River', 'OR').id, 'or-wilson-river');
  assert.equal(searchNamedWaters('WA', 'wilson river').length, 0);
  for (const name of ['Lake Washington', 'Lake Chelan', 'Banks Lake', 'Potholes Reservoir', 'Lake Roosevelt', 'Lake Tapps', 'Lake Merwin', 'Moses Lake', 'Riffe Lake', 'Spokane River', 'Kettle River', 'Cowlitz River', 'Skagit River', 'Walla Walla River', 'Columbia River']) {
    assert.equal(resolveFishingPlace(name, 'WA')?.state, 'WA', name);
  }
  assert.equal(searchNamedWaters('WA', 'Quinault River')[0].id, 'wa-quinault-river');
  assert.equal(searchNamedWaters('WA', '').length, namedWaters.filter(x => x.state === 'WA').length);
  assert.equal(searchFishingRegions('WA', '').length, fishingRegions.length);
});

test('author water suggestions map legacy shared reaches to current state IDs without relabeling stored IDs', async()=>{
 const {sharedWaterName,sharedWaterPlace,selectableNamedWaters}=await import('../lib/trip-features/waters.mjs');
 for(const state of ['OR','WA']){
  const prefix=state.toLowerCase()+'-';
  const ids=selectableNamedWaters(state,'Columbia').map(p=>p.id);
  assert.equal(ids.filter(id=>sharedWaterName(id)==='Columbia River').length,1);
  assert.ok(ids.includes(prefix+'columbia-river'));
  assert.equal(sharedWaterPlace('Buoy 10',state).id,prefix+'buoy-10');
  assert.equal(fishingPlaceById(prefix+'columbia-river-estuary').name,'Columbia River estuary');
  assert.equal(sharedWaterName(prefix+'lower-columbia-river'),'Columbia River');
  assert.equal(sharedWaterName('Buoy 10 / Columbia Estuary'),'Buoy 10');
  assert.equal(sharedWaterName('Hanford Reach of the Columbia River'),undefined);
 }
});
