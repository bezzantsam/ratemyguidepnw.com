import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getMarineElectronicsProduct, marineElectronicsCatalog, marineElectronicsSearchTerms,
  matchMarineElectronicsProduct, searchMarineElectronics,
} from '../lib/trip-features/marine-electronics.mjs';

const ids = rows => rows.map(row => row.id);

test('each model and manufacturer source round-trips to a unique stable product ID', () => {
  const hosts = {
    Garmin: ['www.garmin.com', 'www8.garmin.com', 'support.garmin.com'],
    Humminbird: ['humminbird.johnsonoutdoors.com'], Lowrance: ['www.lowrance.com'],
    Furuno: ['www.furuno.com', 'www.furunousa.com'], Raymarine: ['www.raymarine.com'],
    Simrad: ['www.simrad-yachting.com'], FLIR: ['marine.flir.com'],
    'Minn Kota': ['minnkota.johnsonoutdoors.com'], Mercury: ['www.mercurymarine.com'],
  };
  assert.equal(new Set(ids(marineElectronicsCatalog)).size, marineElectronicsCatalog.length);
  for (const row of marineElectronicsCatalog) {
    const url = new URL(row.source);
    assert.equal(url.protocol, 'https:');
    assert.ok(hosts[row.brand]?.includes(url.hostname), row.id);
    assert.match(row.id, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    assert.equal(getMarineElectronicsProduct(row.id), row);
    for (const name of [row.model, ...row.aliases]) {
      assert.equal(matchMarineElectronicsProduct(name, row.categoryId), row, name);
      assert.equal(matchMarineElectronicsProduct(row.brand + ' ' + name), row, name);
    }
    assert.ok(searchMarineElectronics(row.model, row.categoryId).includes(row), row.model);
    assert.ok(marineElectronicsSearchTerms(row.id).includes(row.brand + ' ' + row.model));
  }
});

test('model evidence excludes accessory compatibility, vague families and brand-only answers', () => {
  for (const text of ['Garmin', 'Garmin LiveScope', 'Reactor 40', 'FLIR', 'Spot-Lock', 'sonar',
    'Garmin GPSMAP', 'Humminbird XPLORE', 'HDS-9 LIVE', 'Simrad GO9', 'NAC-1',
    'GHC 50', 'p70Rs', 'GLS 10', 'FLIR M300C', 'Guide-installed custom sonar', '', null, {}]) {
    assert.equal(matchMarineElectronicsProduct(text), undefined, String(text));
    assert.equal(getMarineElectronicsProduct(text), undefined);
    assert.deepEqual(marineElectronicsSearchTerms(text), []);
  }
  assert.equal(matchMarineElectronicsProduct('lvs-34').id, 'garmin-livescope-plus');
  assert.equal(matchMarineElectronicsProduct('Garmin Live Scope XR').id, 'garmin-livescope-xr');
  assert.equal(matchMarineElectronicsProduct('active target 2', 'fishfinders'), undefined);
  assert.equal(getMarineElectronicsProduct(' Garmin LiveScope Plus '), undefined);
  assert.equal(matchMarineElectronicsProduct('HALO 20').id, 'simrad-halo20');
  assert.equal(matchMarineElectronicsProduct('HALO 20 plus').id, 'simrad-halo20-plus');
});

test('brand, category and partial model queries respect which piece of equipment was reported', () => {
  assert.deepEqual(searchMarineElectronics(), marineElectronicsCatalog);
  assert.deepEqual(searchMarineElectronics(null), []);
  assert.deepEqual(searchMarineElectronics('-----'), []);
  assert.deepEqual(searchMarineElectronics('', 'unknown'), []);
  assert.deepEqual(searchMarineElectronics('fish finders', 'marine-radar'), []);
  assert.deepEqual(ids(searchMarineElectronics('Garmin auto pilot')),
    ['garmin-reactor-40-hydraulic', 'garmin-reactor-40-kicker']);
  assert.deepEqual(ids(searchMarineElectronics('Lowrance live sonar')),
    ['lowrance-activetarget-2', 'lowrance-activetarget-2-xl']);
  assert.deepEqual(ids(searchMarineElectronics('Garmin fishfinder 93sv')), ['garmin-echomap-uhd2-93sv']);
  assert.deepEqual(ids(searchMarineElectronics('LVS 34 Garmin')), ['garmin-livescope-plus']);
  assert.deepEqual(ids(searchMarineElectronics('HDS LIVE')), ['lowrance-hds-9-live-active-imaging']);
  assert.deepEqual(searchMarineElectronics('HDS LIVE', 'forward-facing-sonar'), []);
  assert.deepEqual(searchMarineElectronics('Garmin Spot-Lock'), []);
  assert.deepEqual(searchMarineElectronics('Ultrex QUEST', 'marine-autopilot'), []);
  assert.deepEqual(searchMarineElectronics('FLIR', 'marine-radar'), []);
  assert.deepEqual(ids(searchMarineElectronics('Spot Lock')),
    ['minn-kota-ultrex-quest', 'minn-kota-riptide-terrova-quest']);
  assert.deepEqual(ids(searchMarineElectronics('fish finder Furuno')), ['furuno-fcv-628']);
  assert.deepEqual(ids(searchMarineElectronics('Simrad radar 24')), ['simrad-halo24']);
  assert.deepEqual(ids(searchMarineElectronics('thermal camera FLIR')), ['flir-m232', 'flir-m364c']);
});
