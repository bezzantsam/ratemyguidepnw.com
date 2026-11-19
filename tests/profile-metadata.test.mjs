import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import ts from 'typescript';
const require=createRequire(import.meta.url);
function compile(path,imports={},env={}) {
  const code=ts.transpileModule(readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
  const exports={};vm.runInNewContext(code,{exports,process:{env},require:name=>imports[name]??require(name)});return exports;
}
const share=compile('lib/canonical-share.ts');
function discoverability(env) {
  return compile('lib/discoverability.ts',{
    './canonical-share':share,
    './directory':{directoryEntries:[{href:'/guides/og-0002254'},{href:'/washington/wa-000'}]},
  },env);
}
const stub={__esModule:true,default:()=>null};
const common={
  '@/components/ReturnToResults':stub,'@/components/GuideEnrichmentPanel':stub,'@/components/CaptainReviews':stub,
  '@/components/GuideTrustPanel':stub,'@/components/CaptainDetails':stub,'@/components/CaptainMedia':stub,
  '@/components/launch/ProfileSharing':{ProfileSharing:()=>null},'@/components/launch/GuideEngagement':{GuideEngagement:()=>null},'@/lib/canonical-share':share,
  '@/lib/discoverability':discoverability({}),
  'next/navigation':{notFound:()=>{throw Error('not found')}},'next/link':stub,
  '@/lib/washington':{washingtonRecordForOregon:()=>null,washingtonGuide:id=>id==='wa-000'?{id,name:'WA Guide',business:null}:null},
  '@/lib/registry':{findGuide:slug=>slug==='og-0002254'?{name:'OR Guide',business:'Fishing Co.'}:null,guideSlug:()=>'og-0002254'},
};
const oregon=compile('app/guides/[slug]/page.tsx',common);
const washington=compile('app/washington/[id]/page.tsx',common);

test('both profile routes publish matching canonical social metadata for the actual listing',async()=>{
  const or=await oregon.generateMetadata({params:Promise.resolve({slug:'og-0002254'})});
  const wa=await washington.generateMetadata({params:Promise.resolve({id:'wa-000'})});
  assert.equal(or.openGraph.url,'https://ratemyguidepnw.vercel.app/guides/og-0002254');
  assert.equal(or.alternates.canonical,or.openGraph.url);
  assert.match(or.openGraph.title,/OR Guide/);
  assert.match(or.openGraph.description,/Fishing Co\./);
  assert.equal(wa.openGraph.url,'https://ratemyguidepnw.vercel.app/washington/wa-000');
  assert.match(wa.openGraph.title,/WA Guide/);
  assert.equal(wa.openGraph.images[0].url,'https://ratemyguidepnw.vercel.app/share-card.png');
  await assert.rejects(oregon.generateMetadata({params:Promise.resolve({slug:'bogus'})}),/not found/);
  await assert.rejects(washington.generateMetadata({params:Promise.resolve({id:'wa-999'})}),/not found/);
});

test('public indexing requires explicit production opt-in and is independent of review gates',()=>{
  for (const [env,enablesIndexing] of [
    [{VERCEL_ENV:'production',RMG_LAUNCH_ENABLED:'true',NEXT_PUBLIC_RMG_LAUNCH_ENABLED:'true'},false],
    [{VERCEL_ENV:'production',RMG_PUBLIC_INDEXING_ENABLED:'true'},true],
    [{VERCEL_ENV:'preview',RMG_PUBLIC_INDEXING_ENABLED:'true'},false],
    [{RMG_PUBLIC_INDEXING_ENABLED:'true'},false],
  ]) {
    const policy=discoverability(env);
    const imports={'@/lib/canonical-share':share,'@/lib/discoverability':policy};
    const robots=compile('app/robots.ts',imports).default();
    const sitemap=compile('app/sitemap.ts',imports).default();
    assert.equal(policy.directoryPageMetadata('/guides').robots.index,enablesIndexing);
    assert.equal(policy.directoryPageMetadata('/guides').robots.follow,enablesIndexing);
    assert.equal(robots.sitemap,enablesIndexing?'https://ratemyguidepnw.vercel.app/sitemap.xml':undefined);
    if (!enablesIndexing) assert.equal(robots.rules.disallow,'/');
    assert.equal(sitemap.length,7);
  }
});

test('social preview image exists as a 1200 by 630 PNG',()=>{
  const png=readFileSync('public/share-card.png');
  assert.equal(png.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
  assert.equal(png.readUInt32BE(16),1200);
  assert.equal(png.readUInt32BE(20),630);
});
