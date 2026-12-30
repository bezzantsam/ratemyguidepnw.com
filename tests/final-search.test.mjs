// Node 22, run at the app root. No external services or live answers.
import test from 'node:test';
import assert from 'node:assert/strict';
import {modules,search} from './release-offline.mjs';

const load=modules();
const {scopeGeo,scopedJoin,searchScoped}=load('lib/scoped-search/live');
const {DEFAULT_QUERY,resolveScope}=load('lib/scoped-search/core');
const {buildCaptainFacts}=load('lib/scoped-search/captain');
const {records,pairs}=scopedJoin();
const guide='OG.0001277';
const water='Fly and wade water';
const scope=name=>resolveScope(name,scopeGeo);
const run=(captain,state,filters)=>searchScoped({...DEFAULT_QUERY,scope:scope(state),q:'Kelsey Helfrich',...filters},undefined,captain);
const published=(jurisdiction,sourceId,amenities)=>buildCaptainFacts([{jurisdiction,sourceId,amenities}],records,pairs);

test('a captain’s Oregon answers cannot be combined with Idaho water or added to its species counts',()=>{
  const facts=published('OR',guide,{species:['Steelhead'],heated:true});
  assert.ok(facts);
  assert.match(run(facts,'Oregon',{q:'Kelsey Helfrich heated boat'}).rows.find(r=>r.id===guide)?.captain,/heated boat/);
  for(const state of ['Idaho','Pacific Northwest','All US']){
    assert.ok(!run(facts,state,{water,species:'Steelhead'}).ids.includes(guide),state);
    assert.ok(!run(facts,state,{water,q:'Kelsey Helfrich heated boat'}).ids.includes(guide),state);
    const listing=run(facts,state,{water});
    assert.ok(listing.ids.includes(guide));
    assert.ok(!listing.speciesChoices.some(c=>c.label==='Steelhead'),state);
    assert.equal(listing.speciesChoices.find(c=>c.label==='Rainbow trout').count,1);
  }
});

test('an Idaho answer remains findable on the merged guide only in matching states',()=>{
  const facts=published('US','id-helfrich-river-outfitters',{heated:true,species:['Coho Salmon']});
  assert.ok(facts);
  for(const filter of [{q:'Kelsey Helfrich heated boat'},{species:'Coho salmon'}]){
    const result=run(facts,'Pacific Northwest',filter);
    const row=result.rows.find(r=>r.id===guide);
    assert.equal(row?.state,'Idaho');
    assert.ok(row.captain);
    assert.deepEqual(result.places.map(c=>[c.label,c.count]),[['Idaho',1]]);
    assert.ok(!run(facts,'Oregon',filter).ids.includes(guide));
    assert.ok(run(facts,'Idaho',{water,...filter}).ids.includes(guide));
  }
  assert.equal(run(facts,'Idaho',{water}).speciesChoices.find(c=>c.label==='Coho salmon').count,1);
});

test('an uppercase NEAR ME is not a Maine filter, including after an explicit place',async()=>{
  for(const [q,state] of [['MIAMI TARPON NEAR ME','Florida'],['ALASKA SALMON NEAR ME','Alaska'],
    ['TARPON NEAR ME','All US'],['FISHING GUIDES NEAR ME','All US'],['PORTLAND ME','Maine'],['PORTLAND OR','Oregon']]){
    const {result}=await search(q);
    assert.equal(result.query.scope.name,state,q);
    assert.ok(result.total>0,q);
  }
});

test('every published vessel finds its operator, including punctuation, shared names and species names',()=>{
  const {interpretPhrase,listingsCalled}=load('lib/scoped-search/phrase');
  const boats=load('lib/national-profiles/profiles-index.json').flatMap(p=>p.vessel?
    p.vessel.split(/[,;]|\s+\/\s+/).map(name=>[p.id,name.trim()]):[]);
  assert.ok(boats.length>=251); // release 84 retired listings that named boats; release 63 removed a Hawaii listing that named a boat
  for(const [id,name] of boats){
    assert.ok(listingsCalled(name,records)?.some(r=>r.id===id),name);
    const query=interpretPhrase('"'+name+'"',records,scopeGeo).query;
    assert.ok(searchScoped(query).rows.some(r=>r.id===id),name);
  }
});

test('the boat Live Bait does not restrict a fishing method to Hawaii',async()=>{
  const {result,namesakes}=await search('live bait');
  const vessel='hi-live-bait-sport-fishing';
  assert.ok(result.rows.some(r=>r.state!=='Hawaii'));
  assert.ok(namesakes?.some(r=>r.id===vessel));
  const facts=published('OR',guide,{methods:['live-bait-fishing']});
  assert.ok(facts);
  const {interpretPhrase}=load('lib/scoped-search/phrase');
  const find=q=>searchScoped(interpretPhrase(q,records,scopeGeo,facts).query,undefined,facts);
  assert.ok(find('live bait').ids.includes(guide));
  assert.deepEqual(find('"Live Bait"').ids,[vessel]);
});

test('near me is neutral around places, postal suffixes and compound names',()=>{
  const {interpretPhrase}=load('lib/scoped-search/phrase');
  const read=q=>interpretPhrase(q,records,scopeGeo).query;
  for(const phrase of ['Portland OR','Portland ME','Newport RI','Miami tarpon','Lake Michigan salmon','Alaska salmon','tarpon','']){
    const expected=read(phrase);
    for(const near of ['near me','NEAR ME','nEaR Me']){
      const parts=phrase.split(' ');
      for(let i=0;i<=parts.length;i++){
        const text=[...parts.slice(0,i),near,...parts.slice(i)].join(' ').trim();
        assert.deepEqual(read(text),expected,text);
      }
    }
  }
});

test('dories finds the same guides as dory and Doris remains searchable by name',async()=>{
  const {result}=await search('dories');
  assert.deepEqual(result.ids,(await search('dory')).result.ids);
  assert.deepEqual((await search('Doris')).result.ids,['ct-flylight-charters']);
});

for(const [label,id,field] of [['Trolling','trolling','vessel'],['Jigging','jigging','name']]){
  test('a '+(field==='name'?'business':field)+' named '+label+' cannot hide captains who offer that method',()=>{
    const {nationalRecord,runScopedSearch}=load('lib/scoped-search/core');
    const {interpretPhrase,listingsCalled}=load('lib/scoped-search/phrase');
    const rows=[nationalRecord({id:'boat',name:'Example boat',state:'Hawaii',path:'/hawaii/boat',[field]:label}),
      nationalRecord({id:'other',name:'Example guide',state:'Alaska',path:'/alaska/other'})];
    const captain=buildCaptainFacts([{jurisdiction:'US',sourceId:'other',amenities:{methods:[id]}}],rows);
    assert.ok(captain);
    const find=text=>runScopedSearch(rows,scopeGeo,interpretPhrase(text,rows,scopeGeo,captain).query,{captain}).ids;
    assert.deepEqual(listingsCalled(label,rows).map(r=>r.id),['boat']);
    assert.ok(find(label).includes('other'));
    assert.deepEqual(find('"'+label+'"'),['boat']);
  });
}

test('a merged captain answer keeps its state when Finder displays the Oregon directory profile',async()=>{
  const {scopedSearch}=load('lib/guide-finder/scoped');
  const {SiteDirectoryAdapter}=load('lib/guide-finder/directory-adapter');
  const directory=new SiteDirectoryAdapter({
    guides:async()=>load('lib/directory').directoryEntries,
    isProfilePath:path=>path.startsWith('/guides/'),
    cardLines:()=>[],
  });
  const facts=published('US','id-helfrich-river-outfitters',{heated:true});
  const source={geo:scopeGeo,run:async query=>searchScoped(query,undefined,facts)};
  const {result}=await scopedSearch({scope:'Idaho',text:'Kelsey Helfrich heated boat',water},
    source,{cardByKey:()=>undefined},directory);
  const card=result.rows.find(item=>item.key==='directory/'+guide);
  assert.equal(card?.href,records.find(row=>row.id===guide).href);
  assert.match(card.details.find(line=>line.label==='From the captain').value,/Idaho.*heated boat/);
});
