// Node 22, run at the app root. No external services. Species names that listings print must land in the right filter choice.
import test from 'node:test';
import assert from 'node:assert/strict';
import {modules} from './release-offline.mjs';

const load=modules();
const {scopeGeo,scopedJoin,searchScoped}=load('lib/scoped-search/live');
const {DEFAULT_QUERY,resolveScope,resolveSpecies,speciesGroup,findSpeciesInText}=load('lib/scoped-search/core');
const {records}=scopedJoin();
const ids=(state,species)=>new Set(searchScoped({...DEFAULT_QUERY,scope:resolveScope(state,scopeGeo),species}).ids);

test('spotted seatrout is the same fish as speckled trout',()=>{
  for(const name of ['Spotted seatrout','spotted sea trout','Speckled trout']) assert.equal(resolveSpecies(name),'Speckled trout',name);
  assert.equal(findSpeciesInText('who fishes for spotted seatrout near Charleston?'),'Speckled trout');
});

test('every listing that prints spotted seatrout is found under Speckled trout',()=>{
  const printed=load('lib/national-profiles/data/south-carolina.json');
  const all=Array.isArray(printed)?printed:printed.profiles;
  const listed=all.filter(p=>(p.species??[]).some(s=>/^spotted seatrout$/i.test(s))).map(p=>p.id);
  assert.ok(listed.length>0);
  const found=ids('South Carolina','Speckled trout');
  for(const id of listed) assert.ok(found.has(id),id);
});

test('California sheephead is a different fish and is never filed under Sheepshead',()=>{
  assert.equal(speciesGroup('California sheephead'),undefined);
  assert.equal(speciesGroup('Sheepshead'),'Sheepshead');
  const data=load('lib/national-profiles/data/california.json');
  const all=Array.isArray(data)?data:data.profiles;
  const sheephead=all.filter(p=>(p.species??[]).some(s=>/sheephead/i.test(s))&&!(p.species??[]).some(s=>/^sheepshead$/i.test(s))).map(p=>p.id);
  assert.ok(sheephead.length>0);
  const found=ids('California','Sheepshead');
  for(const id of sheephead) assert.ok(!found.has(id),id);
});

test('named fish join their own group, and look-alikes stay apart',()=>{
  for(const [name,group] of [['Alligator gar','Gar'],['Golden trout','Trout (general)'],['Gag grouper','Grouper'],['Mutton snapper','Snapper (other)'],
    ['Redear sunfish (shellcracker)','Panfish'],['Giant trevally (ulua)','Trevally'],['Yellowtail amberjack (California yellowtail)','Yellowtail'],
    ['Yellowtail snapper','Snapper (other)'],['Yellowtail','Yellowtail'],['Winter flounder','Flounder'],['Narrow-barred Spanish mackerel','Spanish mackerel']]) assert.equal(speciesGroup(name),group,name);
  assert.equal(speciesGroup('Porgy'),undefined);
  assert.ok(records.length>9000);
});
