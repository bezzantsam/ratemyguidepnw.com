import test from 'node:test';
import assert from 'node:assert/strict';
import {suggestedTripGear} from '../lib/trip-features/context-options.mjs';

test('freshwater fishing and salmon prompt for sonar on both states’ forms and searches', () => {
  for (const name of ['Chinook Salmon','Coho','Walleye','Smallmouth bass','Steelhead','Kokanee','Rainbow trout','Sea-run cutthroat','American shad']) {
    assert.deepEqual(suggestedTripGear({species:[name]}),['forward-facing-sonar']);
    assert.deepEqual(suggestedTripGear({query:name}),['forward-facing-sonar']);
  }
});

test('crabbing and Columbia selections surface two independent boat comfort options', () => {
  const comfort = ['heated-boat','covered-boat'];
  for (const context of [{species:['Crabbing']},{species:['Dungeness crab']},{method:'crab-pot-fishing'},
    {water:'wa-lower-columbia-river'},{water:'or-buoy-10'},{query:'Columbia River'}]) {
    assert.deepEqual(suggestedTripGear(context),comfort);
  }
  assert.deepEqual(suggestedTripGear({species:['Salmon','Crabbing'],water:'or-columbia-river'}),['forward-facing-sonar',...comfort]);
});

test('an offshore or charter context suggests a toilet without implying its presence', () => {
  for (const context of [{water:'Pacific Ocean'},{query:'offshore'},{query:'charter boats'},{boatType:'Ocean charter boat'},{charter:true},{species:['Tuna']},{setting:'value:ocean'}]) {
    assert.deepEqual(suggestedTripGear(context),['onboard-restroom']);
  }
  for (const context of [{},{query:'Sean Oregon'},{water:'Columbia City Marina'},{query:'Crabtree Creek'},{boatType:'Drift boat'}]) {
    assert.deepEqual(suggestedTripGear(context),[]);
  }
});
