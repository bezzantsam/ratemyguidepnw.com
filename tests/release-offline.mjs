// Resolve fixtures at the app root. Only in-memory requests and explicit settings are used.
import {readFileSync,existsSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {createRequire} from 'node:module';
const dep=createRequire(import.meta.url);
const ts=dep('typescript');
const read=name=>readFileSync(name,'utf8');
export const settings={VERCEL_ENV:'production',GUIDE_FINDER_ENABLED:'true',GUIDE_FINDER_ASSISTANT:'false',GUIDE_FINDER_KILL:'true',RYG_HOME_CHAT:'false',RMG_WEBSITE_CHECKOUT_ENABLED:'false'};
const jsx=(type,props,key)=>({type,props,key});
export const nodes=el=>Array.isArray(el)?el.flatMap(nodes):el?.props?[el,...nodes(el.props.children)]:[];
const compiled=new Map();
export function modules({env=settings,mocks={},window={},fetch=()=>{throw Error('network disabled')}}={}){
 const cache=new Map();
 function load(id,from=''){
   if(Object.hasOwn(mocks,id))return mocks[id];
   if(id==='react/jsx-runtime')return {jsx,jsxs:jsx};
   if(id==='next/headers')return {headers:async()=>new Headers({host:'rateyourguide.com'})};
   if(id==='next/link')return 'a';
   if(id==='next/navigation')return {notFound(){throw Error('404')},redirect(dst){throw Object.assign(Error('redirect'),{dst})}};
   if(id.startsWith('node:')||id==='react')return dep(id);
   const name=id.startsWith('@/')?id.slice(2):join(from,id);
   if(name.startsWith('components/')&&!name.endsWith('.tsx')&&!name.endsWith('.ts'))return new Proxy({},{get:(_,k)=>String(k)});
   const p=['','.ts','.tsx','.mjs','/index.ts'].map(s=>name+s).find(s=>/\.(tsx?|json|mjs)$/.test(s)&&existsSync(s));
   if(!p)throw Error('unresolved '+name);
   if(cache.has(p))return cache.get(p);
   const key=p;
   if(!compiled.has(key)){
    const s=read(p);
    if(p.endsWith('.json'))compiled.set(key,JSON.parse(s));
    else {
     const js=ts.transpileModule(s,{fileName:p.replace(/\.mjs$/,'.js'),compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;
     compiled.set(key,new Function('exports','require','process','window','fetch',js+'\n//# sourceURL='+p));
    }
   }
   if(p.endsWith('.json'))return compiled.get(key);
   const obj={};cache.set(p,obj);
   compiled.get(key)(obj,k=>load(k,dirname(p)),{env},window,fetch);
   return obj;
 }
 return load;
}
export async function search(q){
 const load=modules({mocks:{
  '@/lib/scoped-search/captain-live':{captainFacts:async()=>undefined},
  '@/lib/guide-premium/sponsored-search':{sponsoredNationalCards:async()=>undefined},
  '@/lib/guide-finder/service':{askSearch(){throw Error('unexpected Ask call for '+q)}},
 }});
 const page=load('app/search/page').default;
 let raw={q};
 for(let hop=0;hop<4;hop++){
  try{return (await page({searchParams:Promise.resolve(raw)})).props}
  catch(e){if(!e.dst)throw e;const u=new URL(e.dst,'https://rateyourguide.com');if(u.pathname!='/search')throw e;raw=Object.fromEntries(u.searchParams)}
 }
 throw Error('redirect loop '+q);
}
