import assert from 'node:assert/strict';
import test from 'node:test';
import { equipmentCatalog, publicBoatEquipment } from '../lib/trip-features/catalog.mjs';

test('every supported boat and model round-trips to its catalog spelling', () => {
  for (const { brand, aliases, models } of equipmentCatalog.boat) {
    for (const make of [brand, ...aliases]) {
      assert.deepEqual(publicBoatEquipment({ brand: make }), { brand });
      for (const model of models) {
        assert.deepEqual(publicBoatEquipment({ brand: make, model }), { brand, model });
      }
    }
  }
});

test('public boat facts use only labels from the selected boat make', () => {
  assert.deepEqual(publicBoatEquipment({ brand: 'Hewes Craft', model: 'ocean-pro', notes: 'private' }),
    { brand: 'Hewescraft', model: 'Ocean Pro' });
  assert.deepEqual(publicBoatEquipment({ brand: 'Clackamcraft', model: "16' low profile" }),
    { brand: 'ClackaCraft', model: '16′ Low Profile' });
  for (const model of ['private custom model', '22 Navigator', 22, '', undefined]) {
    assert.deepEqual(publicBoatEquipment({ brand: 'Hewescraft', model }), { brand: 'Hewescraft' });
  }
  for (const value of [null, [], {}, 'Hewescraft', { brand: 'custom make', model: 'Ocean Pro' },
    { brand: 'Shimano' }, { name: 'Hewescraft' }]) {
    assert.equal(publicBoatEquipment(value), null);
  }
});
