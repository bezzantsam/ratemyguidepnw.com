import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const tick = () => new Promise(resolve => setImmediate(resolve));
const nodes = tree => Array.isArray(tree) ? tree.flatMap(nodes) : tree?.props ? [tree, ...nodes(tree.props.children)] : [];

// Drive the production click handler, reader and effects. No browser, server or real requests.
function mount(name, globals, attach = () => {}) {
  const cells = [];
  let cursor, effects;
  const react = {
    useId: () => 'test', useCallback: fn => fn, lazy: () => null,
    useState(value) {
      const i = cursor++;
      if (!(i in cells)) cells[i] = value;
      return [cells[i], next => { cells[i] = typeof next === 'function' ? next(cells[i]) : next; }];
    },
    useRef: value => react.useState({current:value})[0],
    useEffect(fn, deps) {
      const i = cursor++;
      if (!cells[i] || deps.some((d, j) => d !== cells[i][j])) effects.push(fn);
      cells[i] = deps;
    },
  };
  const jsx = (type, props) => ({type, props});
  const imports = {
    react, 'react/jsx-runtime':{jsx,jsxs:jsx}, 'next/navigation':{usePathname:()=>'/about'},
    '../lib/guide-finder/page-context':{helpHiddenOn:()=>false},
    './GuideFinder':{renderAnswer:text=>text, resultSummary:turn=>turn.error ?? turn.answer},
    ['./'+name+'.module.css']:{default:{log:'log',answer:'answer'}},
  };
  const fileName = 'components/'+name+'.tsx';
  const {outputText} = ts.transpileModule(readFileSync(fileName,'utf8'),{fileName,compilerOptions:{
    target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,
  }});
  const exports = {};
  vm.runInNewContext(outputText,{exports, require:key=>imports[key]??{}, AbortController, TextDecoder, ...globals});
  return () => {
    cursor = 0;
    effects = [];
    const elements = nodes(exports.default({path:'/about', onClose(){}}));
    attach(elements);
    effects.forEach(fn=>fn());
    return elements;
  };
}

const text = {type:'text',delta:'No guides match.'};
const cards = {type:'cards',cards:[],total:0,links:[],speciesShown:false};
const done = {type:'done'};
const reset = {type:'reset',mode:'search',notice:'Searching again.'};
const lines = events => events.map(event=>JSON.stringify(event)).join('\n');

function panel() {
  let writer;
  const encoder = new TextEncoder();
  const log = {scrollTop:0, scrollHeight:9000, getBoundingClientRect:()=>({top:20}),
    lastElementChild:{getBoundingClientRect:()=>({top:320-log.scrollTop})}};
  const render = mount('GuideFinderHelpPanel', {
    document:{documentElement:{style:{}}}, window:{matchMedia:()=>({matches:false})},
    fetch:async()=>new Response(new ReadableStream({start(controller){writer=controller;}})),
  }, elements => { elements.find(e=>e.props.className==='log').props.ref.current=log; });
  render().find(e=>e.type==='button'&&e.props.children==='How do I rate a guide?').props.onClick();
  return {render,log,
    async chunk(data) { writer.enqueue(encoder.encode(data)); await tick(); },
    async finish(events) {
      writer.enqueue(encoder.encode(lines(events)));
      writer.close();
      await tick();
      return render();
    },
  };
}

test('done alone, truncated, broken and reset streams give retry feedback and clear partial results', async()=>{
  for(const events of [
    [done], [text,done], [cards,done], [text,cards], [text,cards,reset,text,done],
    [text,cards,reset,cards,done], [text,{...cards,cards:[{key:'partial'}],total:1}],
    [{...text,delta:'  '},cards,done], [text,cards,done,text],
    [text,cards,{type:'quotes',quotes:null},done], [text,{type:'site'},cards,done],
    [text,cards,{type:'extras',followups:{}},done], [text,{...cards,links:null},done],
  ]){
    const elements = await panel().finish(events);
    assert.match(elements.find(e=>e.props.role==='alert')?.props.children,/Try again/,JSON.stringify(events));
    assert.ok(!elements.some(e=>e.type==='ol'));
    assert.equal(elements.find(e=>e.props.type==='submit').props.disabled,false);
  }
  const broken = panel();
  await broken.chunk('not JSON\n');
  assert.ok(broken.render().some(e=>e.props.role==='alert'));
});

test('a complete fallback with an explicit empty list remains a successful response', async()=>{
  const elements = await panel().finish([{type:'text',delta:'Discard me'},reset,text,cards,done]);
  assert.ok(!elements.some(e=>e.props.role==='alert'));
  assert.equal(elements.find(e=>e.props.className==='answer').props.children[0],text.delta);
});

test('a new question aligns once and streamed text does not pull the reader down', async()=>{
  const h=panel();
  h.render();
  assert.equal(h.log.scrollTop,300);
  h.log.scrollTop=42;
  await h.chunk(lines([{type:'text',delta:'Long answer '.repeat(200)}])+'\n');
  h.render();
  assert.equal(h.log.scrollTop,42);
  const elements=await h.finish([cards,done]);
  assert.ok(!elements.some(e=>e.props.role==='alert'));
  assert.equal(h.log.scrollTop,42);
  assert.match(readFileSync('components/GuideFinderHelpPanel.module.css','utf8'),/\.turn:last-child\s*\{\s*min-block-size: 100%/);
});

test('the launcher yields to the footer only on overlap and returns when clear',()=>{
  let top=690, frame, scroll;
  const footer={getBoundingClientRect:()=>({top,bottom:top+400,left:0,right:390})};
  const render=mount('GuideFinderLauncher',{
    document:{querySelectorAll:selector=>selector.split(',').includes('body > footer')?[footer]:[]},
    requestAnimationFrame:fn=>{frame=fn;return 1;},
    addEventListener:(type,fn)=>{if(type==='scroll')scroll=fn;},
  },elements=>{
    elements.find(e=>e.type==='button').props.ref.current={
      getBoundingClientRect:()=>({width:56,top:680,bottom:736,left:318,right:374}),
    };
  });
  const covered=()=>render().find(e=>e.type==='button').props['data-covered'];
  render();frame();
  assert.equal(covered(),'');
  top=750;scroll();frame();
  assert.equal(covered(),undefined);
});
