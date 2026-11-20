import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {createRequire} from 'node:module';
import React from 'react';
import * as catalog from '../lib/captain-fishing/catalog.mjs';
import {renderToStaticMarkup} from 'react-dom/server';

function load(path){const exports={};vm.runInNewContext(ts.transpileModule(readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText,{exports,require(name){assert.equal(name,'./captain-fishing/catalog.mjs');return catalog}});return exports}
const {preferredDisplayName,applyPreferredNames,loadPreferredNames}=load('lib/preferred-name.ts');
const {guideSearchScore}=load('lib/directory-query.ts');
test('preferred display is a reversible overlay on the same source record',()=>{
 const source={id:'OG.0000359',name:'Douglas Wolfe',business:'Douglas Scott Wolfe LLC',states:['Oregon'],areas:['Coos-Coquille'],advertisedWaters:[],searchAliases:['Scott Wolfe'],href:'/guides/og-0000359',source:'Oregon registry'};
 assert.equal(preferredDisplayName(source.name,'Scott'),'Douglas “Scott” Wolfe');
 assert.equal(preferredDisplayName(source.name,'Scott Wolfe'),'Scott Wolfe');
 assert.equal(preferredDisplayName(source.name,null),source.name);
 assert.equal(guideSearchScore(source,'李明'),null);
 const [updated]=applyPreferredNames([source],[{jurisdiction:'OR',sourceId:source.id,name:'李明',provenance:'captain'}]);
 assert.notEqual(updated,source);assert.equal(updated.name,source.name);assert.equal(updated.id,source.id);assert.equal(updated.href,source.href);
 assert.equal(updated.preferredName.name,'李明');assert.equal(updated.preferredName.provenance,'captain');
 assert.notEqual(guideSearchScore(updated,'李明'),null);assert.equal(guideSearchScore(source,'李明'),null);
 assert.ok(updated.searchAliases.includes('Scott Wolfe'));
});
test('profile attributes captain and editorial names while source fallback stays unlabelled',()=>{
 const requireNode=createRequire(import.meta.url),code=ts.transpileModule(readFileSync('components/launch/PreferredNameHeading.tsx','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 function render(provenance){const exports={};vm.runInNewContext(code,{exports,process:{env:{NEXT_PUBLIC_RMG_PREFERRED_NAMES_ENABLED:'true'}},require:name=>name==='./usePreferredName'?{usePreferredName:()=>provenance?{displayName:'Douglas “Scott” Wolfe',value:{name:'Scott',provenance}}:{displayName:'Douglas Wolfe',value:null}}:requireNode(name)});return renderToStaticMarkup(React.createElement(exports.PreferredNameHeading,{source:{jurisdiction:'OR',sourceId:'OG.0000359'},listed:'Douglas Wolfe',enabled:true}))}
 assert.match(render('captain'),/Captain-declared name.*Scott/);assert.match(render('admin'),/Editorially corrected name.*Scott/);assert.match(render('admin'),/Listed as Douglas Wolfe/);assert.doesNotMatch(render(null),/Captain-declared name|Editorially corrected name/);
 const source={id:'OG.0000359',name:'Douglas Wolfe',searchAliases:[]};const [admin]=applyPreferredNames([source],[{jurisdiction:'OR',sourceId:source.id,name:'Scott',provenance:'admin'}]);assert.equal(admin.preferredName.provenance,'admin');assert.equal(source.preferredName,undefined);
});
test('complete Oregon name projection uses bounded batches and stops on initial failure',async()=>{
 const entries=[
  ...Array.from({length:205},(_,i)=>({id:`OG.${String(i).padStart(7,'0')}`,href:`/guides/og-${i}`})),
  {id:'OG.0001225.F&F',href:'/guides/og-0001225-f-f'},
  {id:'wa-001',href:'/washington/wa-001'},
 ];
 const calls=[];
 await loadPreferredNames(entries,async ids=>{calls.push(ids);return []});
 assert.equal(calls.length,3);
 assert.deepEqual(calls.map(ids=>ids.length),[100,100,6]);
 assert.equal(calls[2].at(-1),'OG.0001225.F&F');
 let failedCalls=0;
 await assert.rejects(loadPreferredNames(entries,async()=>{failedCalls++;throw Error('unavailable')}));
 assert.equal(failedCalls,1);
});
