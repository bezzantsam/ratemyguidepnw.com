// Regression guard (stream coastal-species, 2026-12-14): saltwater charters on every coastal state page must show saltwater species on the card
// and be findable by a saltwater species filter. Reads the same catalogs and the same tokens()/speciesGroups() the page and /search use.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import test from 'node:test';
import ts from 'typescript';

const require = createRequire(import.meta.url);
require.extensions['.ts'] = (module, file) => module._compile(ts.transpileModule(readFileSync(file, 'utf8'),
  {compilerOptions: {module: ts.ModuleKind.CommonJS, esModuleInterop: true, target: ts.ScriptTarget.ES2020}}).outputText, file);
const core = require('../lib/scoped-search/core.ts');
const statePage = require('../lib/state-page.ts');

// Species groups (lib/scoped-search/species-groups.json) that are fished in salt water. Striped bass is left out on purpose: it is also a freshwater fish.
const SALTWATER_GROUPS = new Set(['Redfish', 'Flounder', 'Shark', 'Speckled trout', 'Mahi-mahi', 'Bluefish', 'Cobia', 'Tuna (other)', 'King mackerel', 'Black drum', 'Black sea bass',
  'Spanish mackerel', 'Wahoo', 'Grouper', 'Sheepshead', 'Snapper (other)', 'Tarpon', 'Red snapper', 'Amberjack', 'Marlin', 'Tautog', 'Bluefin tuna', 'Halibut', 'Sailfish', 'Yellowfin tuna',
  'Jack crevalle', 'Snook', 'Scup', 'Rockfish & cabezon', 'Triggerfish', 'Mangrove snapper', 'Bonito', 'Cod', 'Swordfish', 'Barracuda', 'Tripletail', 'False albacore', 'Mackerel (other)',
  'Weakfish', 'Tilefish', 'Haddock', 'Pompano', 'Permit', 'Bonefish', 'Kingfish (whiting)', 'Spadefish', 'Pollock', 'Albacore', 'Yellowtail', 'White seabass', 'Trevally', 'Calico & sand bass',
  'Lingcod', 'Surfperch']);
const SALT_WATER_TYPES = new Set(['offshore', 'nearshore', 'inshore-and-flats', 'bay']);
const camel = (slug) => slug.replace(/-([a-z])/g, (_, c) => c.toUpperCase());

// Floors measured on release candidate c723c1d and production cfd8d77 (identical catalogs): [saltwater charters showing a saltwater species, ... also findable by a named saltwater filter, named saltwater filter choices].
// They may rise as listings are added; falling below one means saltwater species were dropped from cards or filters.
const FLOORS = {alabama: [140, 140, 20], georgia: [39, 39, 12], mississippi: [54, 54, 18], 'south-carolina': [88, 88, 18], 'north-carolina': [148, 146, 19], virginia: [80, 80, 16], maryland: [52, 52, 16],
  delaware: [36, 36, 18], 'new-jersey': [80, 80, 19], 'new-york': [107, 107, 11], connecticut: [48, 48, 12], 'rhode-island': [48, 48, 15], massachusetts: [94, 94, 14], 'new-hampshire': [19, 18, 8],
  maine: [41, 41, 9], texas: [201, 200, 13], louisiana: [135, 135, 20], florida: [469, 461, 19], california: [85, 85, 13], alaska: [86, 86, 5], hawaii: [79, 79, 12]};

for (const [state, [showFloor, findFloor, optionFloor]] of Object.entries(FLOORS)) {
  test(`${state}: saltwater charters show saltwater species and are findable by saltwater filters`, () => {
    const data = require(`../app/${state}/catalog.ts`);
    const name = camel(state);
    const listings = data[`${name}PublicListings`], labels = data[`${name}SpeciesLabels`], options = data[`${name}SpeciesOptions`];
    const saltGroups = (card) => core.speciesGroups((card.species ?? []).map((id) => labels[id])).filter((group) => SALTWATER_GROUPS.has(group));
    const optionGroup = new Map(options.map((option) => [option.id, core.speciesGroups([option.label])[0]]));
    const saltOptionIds = new Set(options.filter((option) => SALTWATER_GROUPS.has(optionGroup.get(option.id))).map((option) => option.id));
    const saltCharters = listings.filter((card) => (card.waterTypes ?? []).some((water) => SALT_WATER_TYPES.has(water)));
    const showing = saltCharters.filter((card) => saltGroups(card).length);
    const findable = showing.filter((card) => (statePage.tokens(options, card.species) ?? '').split(' ').some((token) => saltOptionIds.has(token)));

    assert.ok(saltOptionIds.size >= optionFloor, `${state}: ${saltOptionIds.size} saltwater filter choices, expected at least ${optionFloor}`);
    assert.ok(showing.length >= showFloor, `${state}: ${showing.length} saltwater charters show a saltwater species, expected at least ${showFloor}`);
    assert.ok(findable.length >= findFloor, `${state}: ${findable.length} are findable by a named saltwater filter, expected at least ${findFloor}`);
    // Most saltwater-tagged cards list a saltwater species; the rest are freshwater, bait-only or Atlantic striped-bass guides tagged "bay".
    assert.ok(showing.length / saltCharters.length >= 0.7, `${state}: only ${showing.length} of ${saltCharters.length} saltwater charters show a saltwater species`);
    // Relevance rule: a card that lists a saltwater species is always reachable, by a named choice or by "Other species" (rare species fold there), never by neither.
    for (const card of showing) {
      assert.ok((statePage.tokens(options, card.species) ?? '').length > 0, `${card.id} lists ${saltGroups(card).join(', ')} but carries no species filter token`);
    }
    // The same species reach the "Popular species" chips and /search: at least one saltwater group among the chips of the state.
    const chips = statePage.popularSpecies(state, listings, labels, new Set());
    assert.ok(chips.some((chip) => SALTWATER_GROUPS.has(chip.label)), `${state}: no saltwater group among the popular species chips (${chips.map((chip) => chip.label).join(', ')})`);
  });
}
