import test from 'node:test';
import assert from 'node:assert/strict';
import species from '../lib/guide-offerings/species.json' with { type: 'json' };
import {equipmentCatalog, matchEquipmentBrand, saltwaterFirstSpecies, saltwaterPorts} from '../lib/trip-features/catalog.mjs';

test('equipment suggestions resolve by type and alias and fit the persisted text fields', () => {
  for (const [kind, groups] of Object.entries(equipmentCatalog)) {
    for (const row of groups) {
      for (const name of [row.brand, ...row.aliases]) assert.equal(matchEquipmentBrand(kind, name), row);
      assert.ok(row.source.startsWith('https://'));
      assert.equal(new Set(row.models.map(name => name.toLowerCase())).size, row.models.length);
      // River Wild is the one make listed without models; anglers type their own.
      assert.ok((row.models.length || row.brand === 'River Wild') && row.models.every(model => model.trim() === model && [...model].length <= 80));
    }
  }
  assert.equal(matchEquipmentBrand('boat', 'Clackamcraft').brand, 'ClackaCraft');
  assert.equal(matchEquipmentBrand('boat', ' Hewes Craft ').brand, 'Hewescraft');
  assert.ok(matchEquipmentBrand('reel', 'SHIMANO').models.some(name => /tekota/i.test(name)));
  assert.equal(matchEquipmentBrand('boat', 'Shimano'), undefined);
  assert.equal(matchEquipmentBrand('rod', 'My custom build'), undefined);
});

test('marine departure suggestions retain the state, source and searchable local names', () => {
  const names = new Set();
  for (const port of saltwaterPorts) {
    assert.ok(port.state === 'OR' || port.state === 'WA');
    assert.ok(port.source.startsWith('https://'));
    assert.ok([...port.name].length <= 80);
    const key = port.state + '/' + port.name.toLowerCase();
    assert.ok(!names.has(key));
    names.add(key);
  }
  for (const [state, term] of [['OR','Pacific City'],['OR','Newport'],['WA','Westport'],['WA','Ilwaco']]) {
    assert.ok(saltwaterPorts.some(port => port.state === state && [port.name, ...port.aliases].some(n => n.includes(term))));
  }
});

test('the picker moves ocean targets to the top without rewriting species or losing custom targets', () => {
  const original = Object.freeze(['Walleye','Halibut','Other trip target','Lingcod','Clamming','Steelhead']);
  assert.deepEqual(saltwaterFirstSpecies(original), ['Halibut','Lingcod','Clamming','Walleye','Other trip target','Steelhead']);
  const ordered = saltwaterFirstSpecies(species);
  assert.ok(ordered.indexOf('Rockfish') < ordered.indexOf('Salmon'));
  assert.deepEqual(ordered.toSorted(), species.toSorted());
});

test('River Wild is a boat make in the catalog itself, with no model needed and no build-time patch', async () => {
  const {readFile} = await import('node:fs/promises');
  const makes = equipmentCatalog.boat.filter(({brand}) => brand === 'River Wild');
  assert.equal(makes.length, 1);
  assert.equal(matchEquipmentBrand('boat', ' river wild boats '), makes[0]);
  assert.deepEqual(Array.from(makes[0].models), []);
  assert.doesNotMatch(await readFile(new URL('../scripts/build-production.sh', import.meta.url), 'utf8'), /equipment\.json/);
});
