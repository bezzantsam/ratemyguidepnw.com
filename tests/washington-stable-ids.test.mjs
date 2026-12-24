import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const rows=JSON.parse(readFileSync('lib/washington-raw.json','utf8'));
const allocations=JSON.parse(readFileSync('lib/washington-stable-ids.json','utf8'));
const reconciled={};
vm.runInNewContext(ts.transpileModule(readFileSync('lib/washington-reconciled.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText,{exports:reconciled,URL,Date,Set});
const heldKeys=new Set(reconciled.unresolvedWashingtonSourceHolds.map(x=>x.key));
const source=readFileSync('lib/washington.ts','utf8');
const compiled=ts.transpileModule(source,{
 compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,esModuleInterop:true,resolveJsonModule:true}
}).outputText;

function load(assigned=allocations){
 const module={exports:{}};
 const require=path=>{
  if(path==='./washington-raw.json')return rows;
  if(path==='./washington-stable-ids.json')return assigned;
  if(path==='./washington-reconciled')return reconciled;
  throw new Error('unexpected import '+path);
 };
 vm.runInNewContext(compiled,{module,exports:module.exports,require,Set,Error,URL,Date});
 return module.exports;
}

test('all preexisting WA guide URLs exactly match the old source-order IDs',()=>{
 const guides=load().washingtonGuides;
 const api=load();
 const listed=rows.filter(row=>allocations[api.washingtonSourceKey(row)]);
 const formerlyListed=listed.slice(0,158);
 assert.equal(formerlyListed.length,158);
 assert.equal(guides.length,listed.length);
 // Added after launch: appended rows with explicit IDs, skipping wa-158 to wa-162 (reserved for held rows).
 assert.deepEqual(Array.from(guides.slice(158),g=>[g.id,g.name,g.business]),
  [['wa-163','Jacob Lamont','Salmon Man Lamont'],['wa-164','Rodney','Rodfather Charters']]);
 for(let i=0;i<formerlyListed.length;i++){
  assert.equal(guides[i].id,'wa-'+String(i).padStart(3,'0'));
  assert.equal(guides[i].name,formerlyListed[i].name);
  assert.equal(guides[i].business,formerlyListed[i].business);
 }
});

test('reordering preserves URLs and a new same-name source requires review',()=>{
 const api=load();
 const original=Object.fromEntries(api.washingtonGuides.map(row=>[api.washingtonSourceKey(row),row.id]));
 const after=api.mapWashingtonGuides([...rows].reverse());
 const reordered=Object.fromEntries(after.map(row=>[api.washingtonSourceKey(row),row.id]));
 assert.deepEqual(reordered,original);
 const excludedSource={name:'Tony Fisher',business:'Different Import',source:'WDFW',notes:null};
 // The former name-only suppression silently discarded distinct people.
 assert.throws(()=>api.mapWashingtonGuides([excludedSource,...rows]),/needs a reviewed stable ID assignment/);
});

test('new source identities must receive explicit reviewed ID before import',()=>{
 const api=load();
 assert.throws(()=>api.mapWashingtonGuides([...rows,{
  name:'New Captain',business:'New Outfit',source:'Unreviewed',notes:null
 }]),/needs a reviewed stable ID assignment/);
});

test('duplicate source identities never produce a public link',()=>{
 const api=load();
 const known=rows.find(row=>heldKeys.has(api.washingtonSourceKey(row)));
 assert.throws(()=>api.mapWashingtonGuides([...rows,known]),/Duplicate Washington source identity key/);
});

test('two distinct sources cannot share one public profile ID',()=>{
 const keys=Object.keys(allocations);
 const altered={...allocations,[keys[1]]:allocations[keys[0]]};
 assert.throws(()=>load(altered),/Washington public guide ID assigned twice/);
});

test('map covers every included imported source exactly once',()=>{
 const api=load();
 const ids=new Set();
 for(const row of api.washingtonGuides){
  const key=api.washingtonSourceKey(row);
  assert.equal(allocations[key],row.id);
  assert.equal(ids.has(row.id),false);
  ids.add(row.id);
 }
 assert.equal(ids.size,160);
});
