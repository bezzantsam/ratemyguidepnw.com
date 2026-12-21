import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {setImmediate} from 'node:timers/promises';
import test from 'node:test';
import {runInNewContext} from 'node:vm';
import ts from 'typescript';

const proposalId='10000000-0000-4000-8000-000000000001';
const sourceId='OG.0001225.F&F';
const receipt={proposalId,status:'approved',publishedVersion:2};
const jsx=(type,props)=>({type,props});
function visit(node,predicate){
 if(Array.isArray(node))return node.map(child=>visit(child,predicate)).find(Boolean);
 if(!node||typeof node!=='object')return;
 return predicate(node)?node:visit(node.props?.children,predicate);
}
function load(path,imports,globals={}){
 const exports={};
 const code=ts.transpileModule(readFileSync(path,'utf8'),{compilerOptions:{
  module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,
 }}).outputText;
 runInNewContext(code,{exports,require:name=>imports[name],...globals});
 return exports;
}

// Patch 36: the queue reads the real one-click helpers.
const attention=load('lib/admin-attention.ts',{});
async function openQueue({offerings=[{id:'p1'}],response=receipt,ok=true}={}){
 const messages=[],requests=[],cells=[],effects=[];
 let cursor=0;
 const react={
  useState(initial){
   const index=cursor++;
   if(!(index in cells))cells[index]=initial;
   return [cells[index],value=>{cells[index]=value}];
  },
  useRef(initial){return {current:initial}},
  useEffect(fn){effects.push(fn)},
 };
 const ratings=load('lib/public-guide-ratings.ts',{},{
  BroadcastChannel:class {
   constructor(name){this.name=name}
   postMessage(key){messages.push([this.name,key])}
   close(){}
  },
 });
 const queue=load('components/launch/TripProposalQueue.tsx',{
  react,'react/jsx-runtime':{jsx,jsxs:jsx},
  '@/components/AuthPanel':{client:{auth:{getSession:async()=>({data:{session:{access_token:'fixture'}}})}}},
  '@/lib/public-captain-trips':{parseSubmittedTrips:draft=>draft,isCaptainTripSource:()=>true},
  '@/lib/admin-attention':attention,
  '@/lib/public-guide-ratings':ratings,
  './CaptainTripFields':{TripPreview:()=>null},
 },{
  AbortController,fetch:async(_url,options)=>{
   const input=JSON.parse(options.body);requests.push(input);
   if(input.operation==='moderator_list'){
    return {ok:true,json:async()=>({items:[{id:proposalId,jurisdiction:'OR',sourceId,revision:1,
     draft:{vessels:[],offerings}}],offset:0,limit:10})};
   }
   return {ok,status:ok?200:409,json:async()=>response};
  },
 });
 const render=()=>{cursor=0;return queue.default()};
 render();
 effects[1]();
 await setImmediate();
 assert.deepEqual(messages,[],'Reading a pending trip must not invalidate public data');
 const type=value=>visit(render(),node=>node.type==='textarea').props.onChange({target:{value}});
 const button=label=>visit(render(),node=>node.type==='button'&&node.props.children===label);
 const alert=()=>visit(render(),node=>node.props?.role==='alert')?.props.children;
 return {messages,requests,render,type,button,alert,decisions:()=>requests.filter(r=>r.operation==='moderator_decide')};
}
async function runDecision({approve=true,...options}={}){
 const q=await openQueue(options);
 q.type('Independently verified synthetic trip details.');
 q.button(approve?'Approve trip changes':'Return to guide with my note').props.onClick();
 assert.deepEqual(q.messages,[],'Starting the decision must wait for its receipt');
 await setImmediate();
 assert.equal(q.requests.at(-1).operation,'moderator_decide');
 return q.messages;
}

test('verified approvals invalidate the exact public guide even when the approved offering is empty',async()=>{
 for(const offerings of [[{id:'p1'}],[]]){
  assert.deepEqual(await runDecision({offerings}),[['rmg:public-review-ratings:v1','OR:'+sourceId]]);
 }
});

test('rejections, conflicts and unconfirmed approval receipts send no public invalidation',async()=>{
 for(const scenario of [
  {approve:false,response:{proposalId,status:'rejected',publishedVersion:null}},
  {ok:false},
  {response:{...receipt,proposalId:'different'}},
  {response:{...receipt,status:'rejected'}},
  {response:{...receipt,publishedVersion:0}},
 ]){
  assert.deepEqual(await runDecision(scenario),[]);
 }
});

test('trip changes approve in one click with no note',async()=>{
 const q=await openQueue();
 q.button('Approve trip changes').props.onClick();
 await setImmediate();
 assert.deepEqual(q.decisions(),[{operation:'moderator_decide',proposalId,approve:true,reason:''}]);
 assert.deepEqual(q.messages,[['rmg:public-review-ratings:v1','OR:'+sourceId]]);
});

test('a note starter fills the optional note and never decides by itself',async()=>{
 const q=await openQueue();
 q.button('Matches the guide’s website.').props.onClick();
 assert.equal(visit(q.render(),node=>node.type==='textarea').props.value,'Matches the guide’s website.');
 assert.deepEqual(q.decisions(),[]);
});

test('trip changes are returned with one preset click; a typed note is appended',async()=>{
 const rejected={proposalId,status:'rejected',publishedVersion:null};
 let q=await openQueue({response:rejected});
 q.button('Couldn’t verify these trip details').props.onClick();
 await setImmediate();
 assert.deepEqual(q.decisions(),[{operation:'moderator_decide',proposalId,approve:false,reason:'Couldn’t verify these trip details'}]);
 assert.deepEqual(q.messages,[]);
 q=await openQueue({response:rejected});
 q.type('Same trips as last week.');
 q.button('Duplicate submission').props.onClick();
 await setImmediate();
 assert.deepEqual(q.decisions().map(r=>r.reason),['Duplicate submission. Same trips as last week.']);
});

test('returning trip changes with a blank custom note is refused before any request',async()=>{
 const q=await openQueue();
 q.type('   ');
 q.button('Return to guide with my note').props.onClick();
 await setImmediate();
 assert.deepEqual(q.decisions(),[]);
 assert.equal(q.alert(),'Enter a reason before rejecting.');
 assert.equal(q.button('Approve trip changes').props.disabled,false,'approval stays one click away');
});
