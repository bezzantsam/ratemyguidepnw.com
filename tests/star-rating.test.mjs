import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const require=createRequire(import.meta.url),ts=require('typescript'),React=require('react');
const {renderToStaticMarkup}=require('react-dom/server');
const code=ts.transpileModule(readFileSync('components/launch/StarRating.tsx','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
function load(imports={}){
  const exports={};
  vm.runInNewContext(code,{exports,require:name=>({'./OverallRating.module.css':{default:{}},...imports})[name]??require(name)});
  return exports.default;
}
const html=props=>renderToStaticMarkup(React.createElement(load(),{label:'Safety',value:'',onChange(){},...props}));
function findAll(element,predicate,found=[]){
  if(!element||typeof element!=='object')return found;
  if(predicate(element))found.push(element);
  for(const child of [element.props?.children].flat(Infinity))findAll(child,predicate,found);
  return found;
}

test('a detail rating starts empty, is optional, and names each star by its score',()=>{
  const empty=html();
  assert.match(empty,/<legend>Safety<\/legend>/);
  assert.deepEqual([...empty.matchAll(/aria-label="([^"]+)"/g)].map(match=>match[1]),['1 of 5','2 of 5','3 of 5','4 of 5','5 of 5']);
  assert.doesNotMatch(empty,/checked=""|data-filled|required|Clear|Not applicable/);
});

test('a chosen score fills its stars and can be cleared',()=>{
  const rated=html({value:'3'});
  assert.equal((rated.match(/data-filled="true"/g)??[]).length,3);
  assert.match(rated.match(/<input[^>]*aria-label="3 of 5"[^>]*>/)[0],/checked=""/);
  assert.equal((rated.match(/checked=""/g)??[]).length,1);
  assert.match(rated,/<button type="button"[^>]*aria-label="Clear Safety"/);
});

test('not applicable is offered only when the question allows it, and fills no stars',()=>{
  const skipped=html({value:'na',notApplicableLabel:'Not applicable'});
  assert.match(skipped.match(/<input[^>]*value="na"[^>]*>/)[0],/checked=""/);
  assert.doesNotMatch(skipped,/data-filled/);
  assert.match(skipped,/Clear Safety/);
});

test('tapping a star reports its score and Clear returns focus to the first star',()=>{
  const sent=[];let focused=0;
  const StarRating=load({react:{useId:()=>':test:',useRef:()=>({current:{focus(){focused++}}})}});
  const tree=StarRating({label:'Safety',value:'2',onChange:value=>sent.push(value),notApplicableLabel:'Not applicable'});
  const radios=findAll(tree,node=>node.type==='input');
  assert.equal(new Set(radios.map(node=>node.props.name)).size,1,'stars and not applicable are one question');
  radios[3].props.onChange();radios[5].props.onChange();
  findAll(tree,node=>node.type==='button')[0].props.onClick();
  assert.deepEqual(sent,['4','na','']);assert.equal(focused,1);
});
