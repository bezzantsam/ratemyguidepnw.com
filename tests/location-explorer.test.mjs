import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';

const modules = new Map();
function load(file) {
  const path = resolve(file);
  if (modules.has(path)) return modules.get(path);
  const localRequire = createRequire(path);
  const exports = {};
  modules.set(path, exports);
  const js = ts.transpileModule(readFileSync(path, 'utf8'), {compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true,
  }}).outputText;
  vm.runInNewContext(js, {exports, URL, URLSearchParams, process: {env: {}}, require(name) {
    return /\.(json|mjs)$/.test(name) ? localRequire(name) : load(localRequire.resolve(name + '.ts'));
  }}, {filename: path});
  return exports;
}

const {buildLocationExplorer, filterExplorerPlaces} = load('lib/location-explorer.ts');
const {directoryEntries} = load('lib/directory.ts');
const {charterOfferings} = load('lib/charter-offerings-server.ts');
const {filterCharterOfferings} = load('lib/charter-offerings.ts');
const {applyDirectoryWaterQuery, filterDirectoryEntries} = load('lib/directory-query.ts');
const {directoryUrl, parseDirectoryState} = load('lib/directory-url.ts');

function follow(place, entries, charters, enabled) {
  const url = new URL(place.href, 'http://localhost');
  assert.equal(url.pathname, '/guides');
  const selected = parseDirectoryState(url.search, entries, charters, false, enabled);
  assert.equal(directoryUrl(selected), place.href, 'link should survive directory reload: ' + place.href);
  assert.notEqual(selected.waterway, 'All advertised waters');
  const filters = {state:selected.state, sourceZone:selected.area, advertisedWater:selected.waterway, query:''};
  const effective = applyDirectoryWaterQuery(entries, filters);
  assert.ok(effective);
  return [
    ...filterDirectoryEntries(entries, filters),
    ...filterCharterOfferings(charters, {...selected, waterway:effective.advertisedWater}),
  ];
}

test('every advertised destination survives directory reload and has a real local listing or offering', () => {
  for (const enabled of [false, true]) {
    const places = buildLocationExplorer(directoryEntries, charterOfferings, enabled);
    assert.equal(new Set(places.map(p => p.id)).size, places.length);
    for (const state of ['OR','WA']) {
      assert.ok(places.some(p => p.state === state && p.evidence === 'advertised'));
    }
    assert.equal(places.some(p => p.evidence === 'catalog'), enabled);
    for (const place of places.filter(p => p.evidence === 'advertised')) {
      assert.ok(follow(place, directoryEntries, charterOfferings, enabled).length, place.href);
    }
    assert.ok(!places.some(p => p.name === 'Nushagak River'));
  }
});

test('a state-specific water can belong to an out-of-state guide; other locations and registry zones confer no trip', () => {
  const guide = {
    id:'OG.test', name:'Fixture', states:['Oregon'], areas:['Olympic Peninsula'],
    searchAliases:[], advertisedWaters:['Puget Sound','Unscoped Mystery River','Deschutes River'],
    fisheryOfferings:[{state:'WA', kind:'species', value:'Salmon', relationship:{waterway:'Puget Sound'}}],
  };
  const charter = {operator:'Fixture II', state:'Oregon', city:'Garibaldi', portAliases:['Astoria'],
    waters:['Local Fixture Bay'], sourceUrl:'https://example.invalid'};
  const places = buildLocationExplorer([guide], [charter], false);
  assert.deepEqual(Array.from(places, p => [p.state,p.name]), [['OR','Local Fixture Bay'],['WA','Puget Sound']]);
  for (const place of places) assert.equal(follow(place, [guide], [charter], false).length, 1);
});

test('enabled catalog separates border places, searches aliases and leaves empty waters and areas searchable', () => {
  const places = buildLocationExplorer([], [], true);
  const wa = filterExplorerPlaces(places, 'WA', 'Merwin Reservoir');
  assert.equal(wa[0].name, 'Lake Merwin');
  assert.equal(filterExplorerPlaces(places, 'OR', 'Merwin Reservoir').length, 0);
  assert.equal(filterExplorerPlaces(places, 'WA', 'Quinalt Reservation')[0].id, 'wa-quinault-reservation');
  assert.equal(filterExplorerPlaces(places, 'OR', 'Quinalt').length, 0);
  const border = places.filter(p => p.name === 'Buoy 10');
  assert.deepEqual(Array.from(border, p => p.state).sort(), ['OR','WA']);
  for (const place of [...border, wa[0], places.find(p => p.id === 'wa-quinault-reservation')]) {
    assert.equal(place.evidence, 'catalog');
    assert.deepEqual(follow(place, [], [], true), []);
  }
  assert.equal(buildLocationExplorer([], [], false).length, 0);
});

test('an advertised charter water alias opens the same water on directory reload', () => {
  const charter = {operator:'Fixture', city:'Example', state:'Washington', waterway:'Merwin Reservoir'};
  for (const enabled of [false, true]) {
    const places = buildLocationExplorer([], [charter], enabled);
    const [place] = filterExplorerPlaces(places, 'WA', 'Merwin Reservoir');
    assert.equal(place.name,'Lake Merwin');
    assert.equal(place.evidence,'advertised');
    assert.equal(new URL(place.href,'http://localhost').searchParams.get('water'),enabled ? place.id : 'Merwin Reservoir');
    assert.deepEqual(follow(place, [], [charter], enabled),[charter]);
    assert.equal(filterExplorerPlaces(places, 'OR', 'Merwin Reservoir').length,0);
  }
});

test('operator-linked live-bait albacore trips match the actual departure and survive a directory reload',()=>{
  const names=(state,search,params={})=>{
    const selections=new URLSearchParams({state,q:search,...params});
    const filters=parseDirectoryState(selections.toString(),directoryEntries,charterOfferings,false,true,true);
    const stateAfterReload=parseDirectoryState(new URL(directoryUrl(filters),'https://example.invalid').search,directoryEntries,charterOfferings,false,true,true);
    const {area,waterway,...rest}=stateAfterReload;
    const rows=filterDirectoryEntries(directoryEntries,{...rest,sourceZone:area,advertisedWater:waterway,strictWater:true});
    return [
      ...Array.from(rows,guide=>guide.id),
      ...Array.from(filterCharterOfferings(charterOfferings,stateAfterReload),trip=>trip.operator),
    ].sort();
  };
  const west=['wa-026','wa-050','Sudsy Sportfishing Charters'].sort();
  const ilwaco=['Shake N’ Bake Sportfishing'];
  for(const port of ['Westport','Westport Marina','Westport Boat Basin']){
    assert.deepEqual(names('Washington','',{species:'Albacore tuna',method:'Live-bait fishing',port}),west);
    assert.deepEqual(names('Washington','albacore on live bait from '+port),west);
    assert.deepEqual(names('Oregon','live bait tuna '+port),[]);
  }
  for(const port of ['Ilwaco','Port of Ilwaco','Ilwaco Marina']){
    assert.deepEqual(names('Washington',port+' live bait tuna'),ilwaco);
    assert.deepEqual(names('Washington','',{species:'Tuna',method:'Live-bait fishing',port}),ilwaco);
    assert.deepEqual(names('Oregon',port+' live bait tuna'),[]);
  }
  assert.deepEqual(names('Washington','live bait tuna out of Ilwaco',{port:'Westport'}),[]);
  assert.deepEqual(names('Washington','live bait tuna Westport',{species:'Halibut'}),[]);
  assert.deepEqual(names('Washington','live bait tuna Westport',{method:'Mooching'}),[]);
  const sea=charterOfferings.find(row=>row.operator==='Sea Breeze Charters'&&row.species==='Albacore tuna');
  assert.ok(sea);
  assert.equal(sea.method,undefined,'supplied bait when available does not establish the fishing technique');
  assert.equal(directoryEntries.find(entry=>entry.id==='wa-026').business,'Far Corners Adventures');
});

test('shared Columbia uses one destination per state tab while listing evidence remains local',()=>{
 const charters=[
  {operator:'OR example',city:'OR landing',state:'Oregon',waterway:'Lower Columbia River'},
  {operator:'WA example',city:'WA landing',state:'Washington',waterway:'Columbia River estuary (Astoria)'},
 ];
 for(const enabled of [true,false]){
  const places=buildLocationExplorer([],charters,enabled);
  for(const [state,expected] of [['OR','OR example'],['WA','WA example']]){
   const matches=filterExplorerPlaces(places,state,'Columbia River estuary').filter(p=>p.name==='Columbia River');
   assert.equal(matches.length,1);
   assert.equal(matches[0].evidence,'advertised');
   assert.deepEqual(Array.from(follow(matches[0],[],charters,enabled),match=>match.operator),[expected]);
   assert.equal(places.some(p=>p.state===state&&['Lower Columbia River','Columbia River estuary'].includes(p.name)),false);
  }
 }
});
