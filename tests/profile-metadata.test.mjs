import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import ts from 'typescript';
const require=createRequire(import.meta.url);
function compile(path,imports={}) {
  const code=ts.transpileModule(readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
  const exports={};vm.runInNewContext(code,{exports,process:{env:{}},require:name=>imports[name]??require(name)});return exports;
}
const share=compile('lib/canonical-share.ts');
const stub={__esModule:true,default:()=>null};
const common={
  '@/components/launch/ProfileConfirmationBadge':{__esModule:true,default:()=>null},
  '@/components/launch/FoundingCaptainOffer':{FoundingCaptainClaimDetails:()=>null},
  '@/components/launch/PremiumBooking':{PublicBookingLink:()=>null,PremiumBookingEditor:()=>null},
  '@/lib/guide-premium/profile-controls':{premiumProfileControls:()=>({})},
  '@/lib/guide-premium/flags':{premiumPilotEnabled:()=>false},
  '@/components/launch/GuidePhotos':{GuidePhotos:()=>null,GuidePhotoEditor:()=>null},
  '@/components/launch/CaptainTripsEditor':{CaptainTripsEditor:()=>null},
  '@/components/ReturnToResults':stub,'@/components/SaveGuideButton':{__esModule:true,default:()=>null},'@/components/GuideEnrichmentPanel':stub,'@/lib/backend-launch/wa-review-source.mjs':{washingtonReviewSource:()=>undefined},
  '@/lib/wa-listed-review-version':{washingtonReviewVersion:()=>undefined},'@/components/launch/WashingtonReviewStatus':{WashingtonReviewStatus:()=>null},
  '@/components/GuideTrustPanel':stub,'@/components/CaptainDetails':stub,'@/components/CaptainMedia':stub,
  '@/components/CaptainTripCards':stub,'@/components/GuideAmenitiesLine':stub,'@/lib/guide-enrichment':{listingDetailsFor:()=>undefined},
  '@/components/launch/ProfileSharing':{ProfileSharing:()=>null},'@/components/launch/ClaimProfile':{ClaimProfile:()=>null},'@/components/launch/ClaimCallout':{ClaimCallout:()=>null},'@/components/launch/claim-callout-model':{nationalClaimName:p=>({name:p.name,person:false})},'@/components/launch/AuthCheck':{AuthCheck:()=>null},'@/components/launch/GuideEngagement':{GuideEngagement:()=>null},'@/lib/canonical-share':share,
  'next/navigation':{notFound:()=>{throw Error('not found')}},'next/link':stub,
  '@/lib/washington':{washingtonRecordForOregon:()=>null,washingtonGuides:[{id:'wa-000'}],washingtonGuide:id=>['wa-000','wa-100'].includes(id)?{id,name:'WA Guide',business:null}:null},
  '@/lib/registry':{oregonNameQualifier:()=>undefined,findGuide:slug=>slug==='og-0002254'?{name:'OR Guide',business:'Fishing Co.'}:null,guideSlug:()=>'og-0002254'},
};
const oregon=compile('app/guides/[slug]/page.tsx',common);
const washington=compile('app/washington/[id]/page.tsx',common);

test('both profile routes publish matching canonical social metadata for the actual listing',async()=>{
  const or=await oregon.generateMetadata({params:Promise.resolve({slug:'og-0002254'})});
  const wa=await washington.generateMetadata({params:Promise.resolve({id:'wa-000'})});
  assert.equal(or.openGraph.url,'https://rateyourguide.com/guides/og-0002254');
  assert.equal(or.alternates.canonical,or.openGraph.url);
  assert.equal(or.title,'OR Guide | Oregon fishing guide profile | Rate Your Guide');
  assert.equal(or.description,'View the Oregon fishing guide listing for OR Guide (Fishing Co.) and check for published angler reviews and ratings.');
  assert.equal(wa.openGraph.url,'https://rateyourguide.com/washington/wa-000');
  assert.equal(wa.title,'WA Guide | Washington fishing guide profile | Rate Your Guide');
  assert.equal(wa.description,'View the Washington fishing guide listing for WA Guide and check for published angler reviews and ratings.');
  for(const meta of [or,wa]){
    assert.equal(meta.openGraph.title,meta.title);
    assert.equal(meta.openGraph.description,meta.description);
    assert.equal(meta.twitter.title,meta.title);
    assert.equal(meta.twitter.description,meta.description);
  }
  assert.equal(wa.openGraph.images[0].url,'https://rateyourguide.com/share-card.png?v=2');
  const suppressed=await washington.generateMetadata({params:Promise.resolve({id:'wa-100'})});
  assert.equal(suppressed.robots.index,false);
  assert.equal(suppressed.alternates,undefined);
  await assert.rejects(oregon.generateMetadata({params:Promise.resolve({slug:'bogus'})}),/not found/);
  await assert.rejects(washington.generateMetadata({params:Promise.resolve({id:'wa-999'})}),/not found/);
});

test('social preview image exists as a 1200 by 630 PNG',()=>{
  const png=readFileSync('public/share-card.png');
  assert.equal(png.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
  assert.equal(png.readUInt32BE(16),1200);
  assert.equal(png.readUInt32BE(20),630);
});

test('Oregon titles keep public names and namesake descriptions remain distinct', async () => {
  const records = JSON.parse(readFileSync('lib/oregon-guides.json', 'utf8'));
  const registry = compile('lib/registry.ts', {'./oregon-guides.json': {default: records}});
  const page = compile('app/guides/[slug]/page.tsx', {...common, '@/lib/registry': registry});
  const descriptions = new Set();
  for (const guide of registry.oregonGuides) {
    const slug = registry.guideSlug(guide);
    const meta = await page.generateMetadata({params: Promise.resolve({slug})});
    assert.equal(meta.alternates.canonical, 'https://rateyourguide.com/guides/' + slug);
    assert.ok(meta.title.startsWith(guide.publicName ?? guide.name));
    assert.equal(meta.title, meta.openGraph.title);
    assert.equal(meta.description, meta.twitter.description);
    assert.equal(meta.title, (guide.publicName ?? guide.name) + ' | Oregon fishing guide profile | Rate Your Guide', slug);
    assert.ok(!descriptions.has(meta.description), slug);
    descriptions.add(meta.description);
  }
});
