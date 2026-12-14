import test from 'node:test';
import assert from 'node:assert/strict';
import { asksVerification, lookupOperatorFacts, NOT_VERIFIED, operatorCards, operatorLinks, operatorPlan, profileWebsiteFacts, type OperatorIndex } from '../../lib/guide-finder/operator-facts';
import { CardRegistry, executeTool } from '../../lib/guide-finder/tools';
import { getCatalog, type CatalogSearch } from '../../lib/guide-finder/search';
import { StubDirectoryAdapter } from '../../lib/guide-finder/directory-adapter';
import { searchAnswer } from '../../lib/guide-finder/engine';
import type { Card } from '../../lib/guide-finder/types';
const urls=['https://charter.example/trips','https://river.example/boat'];
const guide=(id:string,state:string,place:string,e:Record<string,number[]>)=>({id,name:id,state,place,path:'/oregon/'+id,summary:'Jet boat trips.',e});
const jet='boat_type:jet_boat',kids='amenity:family_friendly',fly='trip_type:fly_only';
const data:OperatorIndex={urls,guide:[guide('first','Oregon','Portland',{[jet]:[0,5],[kids]:[1,10]}),guide('second','Oregon','Salem',{[jet]:[0,5]}),guide('third','Washington','Portland',{[jet]:[1,5],[fly]:[1,5]})],index:{[jet]:[0,1,2],[kids]:[0],[fly]:[2]},words:{'jet boat':[jet],kids:[kids],'fly only':[fly],wheelchair:['amenity:wheelchair_accessible']},placeNames:['Portland','Salem'],names:{first:['first']}};

test('national profile enrichment reads exact profile paths and preserves per-fact sources and dates', () => {
  const fixture = {
    ...data,
    guide: [
      guide('first', 'Oregon', 'Portland', { [jet]: [0, 719163], [kids]: [1, 719164] }),
      guide('second', 'Oregon', 'Salem', { [jet]: [0, 719165] }),
    ],
  };
  assert.deepEqual(profileWebsiteFacts('/oregon/first', fixture), [
    { key: jet, label: 'jet boat', url: urls[0], checked: '1970-01-01' },
    { key: kids, label: 'family friendly', url: urls[1], checked: '1970-01-02' },
  ]);
  assert.deepEqual(profileWebsiteFacts('/washington/first', fixture), []);
  assert.deepEqual(profileWebsiteFacts('/oregon/second', fixture).map(fact => fact.key), [jet]);
});

test('site fact retrieval intersects facets, place and state, keeps independent evidence for each reason',async()=>{
  const found=lookupOperatorFacts('jet boat for kids near Portland, OR',undefined,undefined,data);
  assert.deepEqual(found.hits.map(h=>h.guide.id),['first']);
  assert.deepEqual(found.hits[0]!.facts.map(f=>f.url),urls);
  assert.equal(lookupOperatorFacts('jet boat near Omaha',undefined,undefined,data).hits.length,0);
  assert.equal(lookupOperatorFacts('wheelchair and jet boat',undefined,undefined,data).hits.length,0);
  assert.equal(lookupOperatorFacts('first fly only',undefined,undefined,data).hits.length,0);
  assert.equal(operatorPlan('good with kids',undefined,data).specialty,false);
  const fish = 'species:steelhead';
  const water = 'water:OR:rogue-river';
  const websiteQuestion = { ...data, words: { steelhead: [fish], 'rogue river': [water] } };
  assert.equal(operatorPlan('Who advertises steelhead on the Rogue River?', undefined, websiteQuestion).specialty, true);
  assert.equal(operatorPlan('Steelhead on the Rogue River', undefined, websiteQuestion).specialty, false);
  assert.equal(lookupOperatorFacts('',undefined,'/oregon/second',data).hits[0]?.guide.id,'second');
  const base={name:'Example',key:'oregon/first',origin:'market',href:'/oregon#first',state:'Oregon',stateHref:'/oregon',region:{title:'Oregon',href:'/oregon'},locations:[],sources:[]} as unknown as Card;
  const catalog={cardByKey:()=>base} as unknown as CatalogSearch;
  const cards=await operatorCards(found.hits,catalog,new StubDirectoryAdapter());
  assert.equal(cards[0]?.card.details?.[0]?.label,'Per the guide’s website');
  assert.deepEqual(operatorLinks(cards.map(c=>c.card)).map(l=>l.href),urls);
});

test('rockfish searches use the regional species label and retain its evidence link', () => {
  const rockfish = 'species:rockfish-cabezon';
  const striped = 'species:striped-bass';
  const virginiaPath = '/virginia/tidewater';
  const fixture = {
    ...data,
    guide: [
      guide('coastal', 'Alaska', 'Sitka', { [rockfish]: [0, 1] }),
      { ...guide('tidewater', 'Virginia', 'Hampton', { [striped]: [1, 1] }), path: virginiaPath },
      guide('inland', 'Virginia', 'Lynchburg', { [rockfish]: [0, 1] }),
    ],
    words: { rockfish: [rockfish], 'striped bass': [striped] },
    scopedWords: { Virginia: { rockfish: [striped] } },
    index: { [rockfish]: [0, 2], [striped]: [1] },
  };
  const coastal = lookupOperatorFacts('rockfish in Alaska', undefined, undefined, fixture).hits;
  const tidewater = lookupOperatorFacts('rockfish in Virginia', undefined, undefined, fixture).hits;
  assert.deepEqual(coastal.map(hit => [hit.guide.id, hit.facts[0]?.url]), [['coastal', urls[0]]]);
  assert.deepEqual(tidewater.map(hit => [hit.guide.id, hit.facts[0]?.url]), [['tidewater', urls[1]]]);
  assert.deepEqual(lookupOperatorFacts('rockfish', undefined, virginiaPath, fixture).hits.map(hit => hit.guide.id), ['tidewater']);
  assert.deepEqual(operatorPlan('striped bass in Alaska', undefined, fixture).groups, [[striped]]);
});

test('sea bass and jack aliases preserve regional meaning without rewriting explicit species', () => {
  const blackBass = 'species:black-sea-bass', whiteBass = 'species:white-seabass';
  const jack = 'species:jack-crevalle', trevally = 'species:trevally';
  const fixture = {
    ...data,
    words: { 'sea bass': [blackBass], jack: [jack], 'black sea bass': [blackBass], 'jack crevalle': [jack] },
    scopedWords: { California: { 'sea bass': [whiteBass] }, Hawaii: { jack: [trevally] } },
  };
  assert.deepEqual(operatorPlan('sea bass in New York', undefined, fixture).groups, [[blackBass]]);
  assert.deepEqual(operatorPlan('sea bass in California', undefined, fixture).groups, [[whiteBass]]);
  assert.deepEqual(operatorPlan('black sea bass in California', undefined, fixture).groups, [[blackBass]]);
  assert.deepEqual(operatorPlan('jack in Hawaii', undefined, fixture).groups, [[trevally]]);
  assert.deepEqual(operatorPlan('jack in Florida', undefined, fixture).groups, [[jack]]);
  assert.deepEqual(operatorPlan('jack crevalle in Hawaii', undefined, fixture).groups, [[jack]]);
});

test('normal guide_facts tool looks up a retrieved national profile and preserves clickable evidence in the registered card',async()=>{
  const corpus=require('../../lib/guide-finder/operator-index.json') as OperatorIndex;
  const catalog=getCatalog(), directory=new StubDirectoryAdapter(), registry=new CardRegistry();
  const guide=corpus.guide.find(g=>!g.path.startsWith('/guides/')&&!g.path.startsWith('/washington/')&&g.e['boat_type:jet_boat']&&catalog.cardByKey(g.path.slice(1)));
  assert.ok(guide,'frozen release data contains a published national jet boat');
  const ref=registry.add(catalog.cardByKey(guide.path.slice(1))!);
  const result=await executeTool({id:'1',name:'guide_facts',input:{query:'jet boat',ref}},{catalog,directory,registry});
  assert.equal(result.isError,false);
  const body=JSON.parse(result.content);
  assert.equal(body.records[0].ref,ref);
  assert.equal(body.records[0].facts[0].evidence_url,corpus.urls[guide.e['boat_type:jet_boat']![0]!]);
  assert.ok(registry.get(ref)?.sources.some(s=>s.label.startsWith('Per the guide’s website')));
  const answer=await searchAnswer(catalog,directory,'jet boat in '+guide.state,undefined,undefined,{operatorFacts:corpus});
  assert.equal(answer.operatorMatched,true);
  assert.ok(answer.cards.length && answer.links.some(link=>link.label.includes('Per the guide’s website')));
  const unknown=await executeTool({id:'2',name:'guide_facts',input:{query:'jet boat',ref:'L999'}},{catalog,directory,registry});
  assert.equal(unknown.isError,true);
});

test('explicit national scope, named guides, and unknown towns preserve the visitor’s request', async () => {
  assert.deepEqual(lookupOperatorFacts('details about first', undefined, undefined, data).hits.map(h => h.guide.id), ['first']);
  assert.equal(lookupOperatorFacts('jet boat in Omaha', undefined, undefined, data).hits.length, 0);
  assert.equal(lookupOperatorFacts('jet boat in every state', 'Alaska', undefined, data).hits.length, 3);
  const catalog = { ...getCatalog(), parseQuery: () => ({}), cardByKey: (key: string) => ({
    key, name: key, origin: 'market', state: 'Oregon', href: '/' + key, sources: []
  }) } as unknown as CatalogSearch;
  const answer = await searchAnswer(catalog, new StubDirectoryAdapter(), 'jet boats nationwide', undefined, undefined, {
    operatorFacts: { ...data, words: { ...data.words, 'jet boats': [jet] } },
    context: { path: '/alaska', state: 'Alaska' }
  });
  assert.equal(answer.cards.length, 3);
});

test('a named catalog operator remains visible when its name triggers an unconfirmed website facet', async () => {
  const catalog = getCatalog();
  const question = 'Around The Bend Fly Fishing in New York';
  const operatorFacts: OperatorIndex = { ...data, words: { ...data.words, 'fly fishing': [fly] } };
  assert.equal(operatorPlan(question, undefined, operatorFacts).specialty, true);
  const answer = await searchAnswer(catalog, new StubDirectoryAdapter(), question, undefined, undefined, { operatorFacts });
  assert.deepEqual(answer.cards.map(card => card.key), ['new-york/ny-around-the-bend-fly-fishing']);
  assert.match(answer.text, /Listed under the name asked for/);
  assert.doesNotMatch(answer.text, /advertise the details/);
});

test('guide_facts quotes only its returned guides and fits a 5 KB UTF-8 budget without breaking a source URL', async () => {
  const catalog = { cardByKey: (key: string) => ({ key, name: key, state: 'Oregon', origin: 'market',
    href: '/' + key, sources: [] }) } as unknown as CatalogSearch;
  const review = (id: string) => ({ reviewId: id, guideName: id, profileHref: '/oregon/' + id,
    reviewHref: '/oregon/' + id + '#review-1', rating: 5, body: 'The kids enjoyed the jet boat.' });
  const reviews = { search: async () => [review('another'), review('first')] };
  const context = { catalog, directory: new StubDirectoryAdapter(), registry: new CardRegistry(), reviews, operatorFacts: data };
  const call = { id: 'bounded', name: 'guide_facts', input: { query: 'kids and jet boat', ref: null } };
  const got = await executeTool(call, context);
  const answer = JSON.parse(got.content);
  assert.equal(answer.review_quotes.length, 1);
  assert.equal(answer.records[0].ref, answer.review_quotes[0].ref);
  assert.equal(answer.review_quotes[0].text, review('first').body);
  assert.equal(got.quotes?.[0]?.profileHref, '/oregon/first');
  const expensive = { ...data, urls: [urls[0] + '/' + 'aa'.repeat(2600), urls[1]!] };
  const result = await executeTool(call, { ...context, operatorFacts: expensive, registry: new CardRegistry() });
  assert.ok(Buffer.byteLength(result.content) <= 5000);
  assert.deepEqual(JSON.parse(result.content).records[0].facts.map((f: {evidence_url: string}) => f.evidence_url), [urls[1]]);
});

test('state names, kid-friendly shorthand, directory ports and town departures keep distinct meanings', () => {
  const port = 'port:WA:westport';
  const fixture: OperatorIndex = {
    ...data,
    guide: [guide('local', 'Washington', 'Westport', { [jet]: [0,1] }),
            guide('visitor', 'Washington', '', { [jet]: [0,1], [port]: [1,1] }),
            guide('elsewhere', 'Washington', 'Seattle', { [jet]: [0,1] })],
    words: { ...data.words, 'kids ok': [kids], washington: ['port:WA:washington'], westport: [port] },
    placeNames: ['Westport', 'Seattle'], index: { [jet]: [0,1,2], [port]: [1] }
  };
  const ids = (q: string) => lookupOperatorFacts(q, undefined, undefined, fixture).hits.map(x => x.guide.id).sort();
  assert.deepEqual(ids('jet boat in Washington'), ['elsewhere','local','visitor']);
  assert.deepEqual(ids('jet boat near Westport, WA'), ['local','visitor']);
  assert.deepEqual(ids('jet boat departing from Westport, WA'), ['visitor']);
  assert.deepEqual(ids('jet boat departing from Seattle, WA'), []);
  assert.deepEqual(ids('jet boat near Wrongtown, WA'), []);
  assert.equal(operatorPlan('kids OK', 'Oregon', fixture).state, 'Oregon');
});

test('explicit equipment alternatives share a filter group and preserve required amenities', () => {
  const drift = 'boat_type:drift_boat';
  const fixture: OperatorIndex = {
    ...data,
    guide: [guide('first', 'Oregon', 'Portland', { [jet]: [0,1], [kids]: [0,1] }),
            guide('second', 'Oregon', 'Salem', { [drift]: [1,1] }),
            guide('third', 'Oregon', 'Portland', { [drift]: [1,1], [kids]: [1,1] })],
    index: { [jet]: [0], [drift]: [1, 2], [kids]: [0, 2] },
    words: { ...data.words, 'drift boat': [drift] },
  };
  const ids = (q: string) => lookupOperatorFacts(q, undefined, undefined, fixture).hits.map(x => x.guide.id).sort();
  assert.deepEqual(ids('jet boat or drift boat for kids in Oregon'), ['first', 'third']);
  assert.deepEqual(ids('a jet boat or a drift boat for kids in Oregon'), ['first', 'third']);
  assert.deepEqual(ids('a jet boat and a drift boat for kids in Oregon'), []);
  assert.deepEqual(ids('jet boat and drift boat for kids in Oregon'), []);
});

test('May filters recognize calendar context and describe the advertised season', async () => {
  const may = 'month:5';
  const fixture: OperatorIndex = {
    ...data,
    guide: [guide('first', 'Oregon', 'Portland', { [jet]: [0, 1], [may]: [0, 1] }),
            guide('second', 'Oregon', 'Salem', { [jet]: [1, 1] })],
    index: { [jet]: [0, 1], [may]: [0] },
    words: { ...data.words, may: [may] },
  };
  const ids = (q: string) => lookupOperatorFacts(q, undefined, undefined, fixture).hits.map(x => x.guide.id).sort();
  assert.deepEqual(ids('jet boat in late May'), ['first']);
  assert.deepEqual(ids('jet boat May 15'), ['first']);
  assert.deepEqual(ids('which guides may have a jet boat'), ['first', 'second']);
  const catalog = { parseQuery: () => ({}), cardByKey: (key: string) => ({
    key, name: key, origin: 'market', state: 'Oregon', href: '/' + key, sources: []
  }) } as unknown as CatalogSearch;
  const answer = await searchAnswer(catalog, new StubDirectoryAdapter(), 'jet boat May 15',
    undefined, undefined, { operatorFacts: fixture });
  assert.equal(answer.cards.length, 1);
  assert.match(answer.text, /Month evidence describes the advertised season\./);
});

test('operator questions on a guide profile cite only that profile’s evidence', async () => {
  const cardForKey = (key: string) => ({ key, name: key, state: 'Oregon', origin: 'market', href: '/' + key,
    stateHref: '/oregon', region: { title: 'Oregon', href: '/oregon' }, sources: [] }) as unknown as Card;
  const catalog = { parseQuery: () => ({}), cardByKey: cardForKey } as unknown as CatalogSearch;
  const context = { path: '/oregon/second', state: 'Oregon', card: cardForKey('oregon/second') };
  const ask = (query: string) => searchAnswer(catalog, new StubDirectoryAdapter(), query, undefined, undefined, { operatorFacts: data, context });
  const jetAnswer = await ask('Does this guide have a jet boat?');
  assert.equal(jetAnswer.operatorMatched, true);
  assert.deepEqual(jetAnswer.cards.map(card => card.key), ['oregon/second']);
  assert.deepEqual(jetAnswer.links.map(link => link.href), [urls[0]]);
  const missing = await ask('Is this guide good for kids?');
  assert.equal(missing.operatorMatched, true);
  assert.deepEqual(missing.cards, []);
  const website = await ask('What does this guide advertise on their own website?');
  assert.equal(website.operatorMatched, true);
  assert.deepEqual(website.cards.map(card => card.key), ['oregon/second']);
});

test('direct species questions cite only the named operator and the requested fish', async () => {
  const salmon = 'species:chinook-salmon', bass = 'species:striped-bass';
  const fixture: OperatorIndex = {
    ...data,
    names: { 'jack hayes': ['first'], 'salmon bay charters': ['first', 'second'], 'dana woods': ['second'] },
    guide: [
      guide('first', 'Oregon', 'Portland', { [bass]: [1, 719164] }),
      guide('second', 'Oregon', 'Salem', { [salmon]: [0, 719163] }),
    ],
    words: { 'salmon': [salmon], 'striped bass': [bass], 'jack': ['species:jack-crevalle'] },
    index: { [bass]: [0], [salmon]: [1] },
  };
  const find = (q: string, state?: string, profile?: string) => lookupOperatorFacts(q, state, profile, fixture);
  const question = 'Does Jack Hayes of Salmon Bay Charters fish for striped bass?';
  const result = find(question);
  assert.equal(result.plan.specialty, true);
  assert.deepEqual(result.hits.map(h => [h.guide.id, h.facts.map(f => f.url)]), [['first', [urls[1]]]]);
  assert.equal(find(question, 'Florida').hits.length, 0);
  assert.equal(find(question, undefined, '/oregon/second').hits.length, 0);
  assert.equal(find('Does Jack Hayes target salmon?').plan.specialty, false);
  assert.equal(find('Does Jack Hayes target salmon?').hits.length, 0);
  // A shared business name lists every listing that has it, and each carries only its own evidence: the salmon claim of one is never shown on the other.
  const shared = find('Does Salmon Bay Charters run salmon trips?');
  assert.deepEqual(shared.hits.map(h => [h.guide.id, h.facts.map(f => f.key)]), [['second', [salmon]], ['first', []]]);
  assert.equal(find('Does Jack Hayes of Unknown Charters target striped bass?').hits.length, 0);
  assert.equal(find('Does this guide target salmon?', 'Oregon', '/oregon/first').hits.length, 0);
  assert.equal(find('Does this guide target salmon?', 'Oregon', '/oregon/second').hits[0]?.guide.id, 'second');
  assert.equal(find('Book Jack Hayes for striped bass').plan.specialty, false);
  assert.equal(find('Does Jack Hayes offer striped bass in July?').plan.specialty, false);
  assert.equal(find('Does Jack Hayes offer striped bass?').plan.specialty, true);
});

test('a local species alias uses the operator state and only indexed words', () => {
  const fixture: OperatorIndex = {
    ...data,
    guide: [guide('first', 'Oregon', 'Portland', { 'species:chinook': [0, 719164] })],
    words: { king: ['species:king-mackerel'] },
    scopedWords: { Oregon: { king: ['species:chinook'] } },
    index: { 'species:chinook': [0] },
  };
  const result = lookupOperatorFacts('Does First target king?', undefined, undefined, fixture);
  assert.deepEqual(result.hits[0]?.facts.map(f => f.key), ['species:chinook']);
  assert.equal(operatorPlan('Does First target constructor?', 'Oregon', fixture).specialty, false);
  assert.equal(operatorPlan('Constructor', 'Oregon', fixture).named, undefined);
});

// ---------- named-operator questions: shared business names and "has Rate Your Guide verified ..." ----------

const halibut = 'species:halibut', flounder = 'species:flounder', kokanee = 'species:kokanee';
const wa = (id: string, e: Record<string, number[]>) => ({ id, name: id, state: 'Oregon', place: 'Westport', path: '/oregon/' + id, summary: '', e });
const named: OperatorIndex = {
  urls,
  guide: [wa('amy', { [flounder]: [0, 5] }), wa('bob', { [halibut]: [1, 6] }), wa('cat', { [kokanee]: [0, 7] }), wa('dee', {})],
  index: { [flounder]: [0], [halibut]: [1], [kokanee]: [2] },
  words: { halibut: [halibut], kokanee: [kokanee], flounder: [flounder] },
  placeNames: ['Westport'],
  names: { 'all star fishing charters': ['amy', 'bob'], 'torrey banes': ['cat'], 'torrey s sportfishing adventures': ['cat'], 'amodeo fishing': ['dee'], 'mike amodeo': ['dee'] },
};
const namedCatalog = { parseQuery: () => ({}), listingsNamed: () => [], placeNamed: () => undefined, knowsPlace: () => false, outsidePlace: () => undefined,
  cardByKey: (key: string) => ({ key, name: key, origin: 'market', state: 'Oregon', href: '/' + key, region: { title: 'Oregon', href: '/oregon' }, locations: [], sources: [] }) } as unknown as CatalogSearch;

test('a business name shared by several listings returns every one of them, not a search that ignores the name', async () => {
  const plan = operatorPlan('Does All Star Fishing Charters target halibut?', undefined, named);
  assert.deepEqual([...plan.ambiguous ?? []].sort(), ['amy', 'bob']);
  assert.equal(plan.specialty, true);
  const found = lookupOperatorFacts('Does All Star Fishing Charters target halibut?', undefined, undefined, named);
  // The one that lists halibut first, then the other; neither is picked for the visitor, and a listing without the species carries no evidence.
  assert.deepEqual(found.hits.map(hit => hit.guide.id), ['bob', 'amy']);
  assert.deepEqual(found.hits.map(hit => hit.facts.length), [1, 0]);
  const answer = await searchAnswer(namedCatalog, new StubDirectoryAdapter(), 'Does All Star Fishing Charters target halibut?', undefined, undefined, { operatorFacts: named });
  assert.equal(answer.cards.length, 2);
  assert.match(answer.text, /2 listings share that business name/);
  assert.ok(!answer.cards[1]?.details?.some(line => line.label === 'Per the guide’s website'), 'no evidence is shown for a listing that has none');
  // A name that is unique is never treated as shared.
  assert.equal(operatorPlan('Does Torrey Banes target kokanee?', undefined, named).ambiguous, undefined);
});

test('"has Rate Your Guide verified ..." is read as the same species question and answered with an honest not-verified lead', async () => {
  for (const question of [
    'Has Rate Your Guide verified that Torrey Banes of Torrey’s Sportfishing Adventures fishes for kokanee?',
    'Is it verified that Torrey Banes targets kokanee?',
    'Did Rate Your Guide verify that Torrey Banes fishes for kokanee?',
  ]) {
    assert.equal(asksVerification(question), true, question);
    assert.deepEqual(lookupOperatorFacts(question, undefined, undefined, named).hits.map(hit => hit.guide.id), ['cat'], question);
    const answer = await searchAnswer(namedCatalog, new StubDirectoryAdapter(), question, undefined, undefined, { operatorFacts: named });
    assert.ok(answer.text.startsWith(NOT_VERIFIED), question);
    assert.match(answer.text, /per the guide’s website/);
  }
  assert.match(NOT_VERIFIED, /has not verified this/);
  assert.match(NOT_VERIFIED, /unless the guide has claimed the listing/);
  // An ordinary species question is not a verification question, and its answer does not open with the notice.
  assert.equal(asksVerification('Does Torrey Banes fish for kokanee?'), false);
  const plain = await searchAnswer(namedCatalog, new StubDirectoryAdapter(), 'Does Torrey Banes fish for kokanee?', undefined, undefined, { operatorFacts: named });
  assert.ok(!plain.text.includes('has not verified'));
  // Listings are not verified by the site: the same notice leads when nothing at all is found for a verification question.
  const none = await searchAnswer(getCatalog(), new StubDirectoryAdapter(), 'Has Rate Your Guide verified that Mike Amodeo of Amodeo Fishing fishes for halibut?', undefined, undefined, { operatorFacts: named });
  assert.ok(none.text.startsWith(NOT_VERIFIED));
});

test('only a question about whether the site verified a named operator’s claim gets the not-verified lead', async () => {
  for (const question of [
    'Is it true that the Rogue has steelhead in December?',
    'Did you check that the tides at Garibaldi are low today?',
    'Does the site verify guide licenses?',
    'Has Rate Your Guide verified any guides on the Rogue?',
    'Is it true that Torrey Banes fishes for kokanee?',
  ]) {
    const answer = await searchAnswer(getCatalog(), new StubDirectoryAdapter(), question, undefined, undefined, { operatorFacts: named });
    assert.ok(!answer.text.includes('has not verified'), `${question} -> ${answer.text.slice(0, 80)}`);
    assert.ok(!operatorPlan(question, undefined, named).verification, question);
  }
  const positive = await searchAnswer(namedCatalog, new StubDirectoryAdapter(), 'Has Rate Your Guide verified that Torrey Banes fishes for kokanee?', undefined, undefined, { operatorFacts: named });
  assert.ok(positive.text.startsWith(NOT_VERIFIED));
});

test('the shared-name sentence matches how many of the listings carry evidence', async () => {
  const two: OperatorIndex = { ...named, guide: [wa('amy', { [halibut]: [0] }), wa('bob', { [halibut]: [1] }), wa('cat', { [kokanee]: [0, 7] }), wa('dee', {})] };
  const both = await searchAnswer(namedCatalog, new StubDirectoryAdapter(), 'Does All Star Fishing Charters target halibut?', undefined, undefined, { operatorFacts: two });
  assert.match(both.text, /These listings advertise the details below/);
  const one = await searchAnswer(namedCatalog, new StubDirectoryAdapter(), 'Does All Star Fishing Charters target halibut?', undefined, undefined, { operatorFacts: named });
  assert.match(one.text, /Only one of them advertises the details below, per its own website\./);
  assert.doesNotMatch(one.text, /These listings advertise/);
  const none = await searchAnswer(namedCatalog, new StubDirectoryAdapter(), 'Does All Star Fishing Charters target kokanee?', undefined, undefined, { operatorFacts: named });
  assert.doesNotMatch(none.text, /advertise/);
  assert.match(none.text, /None of their own websites/);
});

test('a named operator without website evidence for the species stays on the ordinary lookup (not a fabricated confirmation)', () => {
  const found = lookupOperatorFacts('Does Mike Amodeo of Amodeo Fishing fish for halibut?', undefined, undefined, named);
  assert.equal(operatorPlan('Does Mike Amodeo of Amodeo Fishing fish for halibut?', undefined, named).specialty, false);
  assert.deepEqual(found.hits, []);
});
