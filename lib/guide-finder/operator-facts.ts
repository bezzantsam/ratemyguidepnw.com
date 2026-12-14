import geography from '../national-profiles/macro-regions.json';
import { resolveScope } from '../scoped-search/core';
import { asksForAction } from './names';
import type { Card, FinderLink, ReviewQuote } from './types';
import type { DirectoryAdapter } from './directory-adapter';
import type { CatalogSearch } from './search';
import { ASKS_NATIONAL, cardForProfile, profileHrefOf } from './reviews';

export interface FactGuide { id: string; name: string; state: string; path: string; place: string; summary: string; e: Partial<Record<string, number[]>> }
export interface OperatorIndex {
  guide: FactGuide[];
  urls: string[];
  index: Record<string, number[]>;
  words: Record<string, string[]>;
  scopedWords?: Record<string, Record<string, string[]>>;
  placeNames: string[];
  names?: Record<string, string[]>;
}
// Data is validated by the offline index builder. Keep TypeScript from inferring one enormous union of guide objects.
export function getOperatorIndex(): OperatorIndex {
  // The server module loader caches this large asset after its first real question.
  return require('./operator-index.json') as OperatorIndex;
}
const words = (text: string) => text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const phrase = (hay: string, needle: string) => (' ' + hay + ' ').includes(' ' + needle + ' ');
const months = 'January February March April May June July August September October November December'.split(' ');
const scopeGeo = {regions: geography.macro_regions, stateRegion: geography.states};
const states = Object.keys(geography.states).sort((a,b) => b.length-a.length);

interface Vocabulary {
  aliases: Map<string, string[]>;
  places: Set<string>;
  names: Record<string, string[]>;
  idIndex: Map<string, number>;
  paths: Map<string, number>;
  maxNameLength: number;
}
const vocabularies = new WeakMap<OperatorIndex,Vocabulary>();
function vocabulary(data:OperatorIndex):Vocabulary {
  const cached=vocabularies.get(data);
  if (cached) return cached;
  const aliases=new Map<string,string[]>();
  for (const [alias, keys] of Object.entries(data.words)) {
    const normalized=words(alias);
    aliases.set(normalized,[...new Set([...(aliases.get(normalized) ?? []),...keys])]);
  }
  const names=data.names ?? {};
  const maxNameLength=Object.keys(names).reduce((length,name)=>Math.max(length,name.split(' ').length),1);
  const idIndex = new Map(data.guide.map((guide, index) => [guide.id, index]));
  const paths = new Map(data.guide.map((guide, index) => [guide.path, index]));
  const result = { aliases, places: new Set(data.placeNames.map(words)), names, maxNameLength, idIndex, paths };
  vocabularies.set(data,result);
  return result;
}

export interface Plan {
  groups: string[][]; state?: string; town?: string; townFacts?: string[]; departure: boolean; specialty: boolean; unknownPlace?:boolean; named?:Set<string>;
  /** Two or more listings share the business name that was asked about: they are all returned, none is picked for the visitor. */
  ambiguous?: Set<string>;
  /** The question asks whether Rate Your Guide itself verified the claim. */
  verification?: boolean;
}

// "Has Rate Your Guide verified that X fishes for Y?", "Is it verified that X targets Y?": the claim is X's, the question about it is not.
const VERIFYING = /^(?:(?:has|have|did|does|do|had) (?:rate your guide|ryg|the site|this site|you) (?:verif(?:y|ied|ies)|confirm(?:s|ed)?|check(?:s|ed)?)(?: that| if| whether)? |(?:is|are|was|were) (?:it|this|that) (?:verified|confirmed|checked)(?: that| if| whether)? )/;
/** True when a question opens as "has Rate Your Guide verified ...". Whether it is about a named operator is decided by the plan (Plan.verification), never by this alone. */
export function asksVerification(question: string): boolean { return VERIFYING.test(words(question)); }
const stripVerification = (normalized: string): string => normalized.replace(VERIFYING, '');
/** Said first, in the deterministic answer, whenever the visitor asked whether the site verified a claim. */
export const NOT_VERIFIED = 'Rate Your Guide has not verified this. It does not verify what a listing or a guide’s website says unless the guide has claimed the listing.';

// Search terms only match entries present in the generated JSON dictionaries.
function entry(table: Record<string, string[]> | undefined, key: string): string[] | undefined {
  return table && Object.hasOwn(table, key) ? table[key] : undefined;
}

/** More shared-name listings than this are not a disambiguation list, they are a search. */
const MAX_SHARED = 5;

// Treat each side of "person of business" as an identity constraint. A fish in
// the operator's name is not evidence that it offers the trip being requested.
function directSpeciesPlan(q: string, state: string | undefined, data: OperatorIndex, vocab: Vocabulary, profile?: string): Plan | undefined {
  const verification = asksVerification(q);
  const core = verification ? stripVerification(q) : q;
  const verbs = '(?:fish for|fishes for|targets?|guide for|guides for|offers?|runs?|do|does)';
  const tail = '(.+?)(?: fishing)?(?: trips?| charters?)?$';
  // A plain question starts with does/do; a verification question has had its "has Rate Your Guide verified that" taken off.
  const match = core.match(new RegExp(`^${verification ? '' : '(?:does|do) '}(.+?) ${verbs} ${tail}`));
  if (!match) return;
  const subject = match[1]!, species = match[2]!;
  const onProfile = profile && /^(?:this|the) (?:guide|charter|captain|operator)$/.test(subject);
  const ids = (name: string) => entry(vocab.names, name) ?? [];
  let index: number | undefined;
  let named: Set<string> | undefined;
  let shared: Set<string> | undefined;
  if (onProfile) {
    index = vocab.paths.get(profile);
  } else {
    let candidates = ids(subject);
    if (!candidates.length) {
      const split = subject.indexOf(' of ');
      if (split < 1) return;
      const people = ids(subject.slice(0, split));
      const business = ids(subject.slice(split + 4));
      if (!people.length && !business.length) return;
      candidates = people.filter(id => business.includes(id));
    }
    // A shared business name must never borrow one captain's claims for another.
    named = new Set(candidates.length === 1 ? candidates : []);
    if (candidates.length === 1) index = vocab.idIndex.get(candidates[0]!);
    else if (candidates.length > 1 && candidates.length <= MAX_SHARED) shared = new Set(candidates);
  }
  const guide = index === undefined ? undefined : data.guide[index];
  const region = guide?.state ?? state;
  const aliases = entry(region ? data.scopedWords?.[region] : undefined, species) ?? vocab.aliases.get(species);
  const keys = aliases?.filter(key => key.startsWith('species:'));
  if (!keys?.length) return;
  // Preserve ordinary directory lookup when the site has no applicable evidence.
  const supported = !!guide && (!state || state === guide.state) && keys.some(key => guide.e[key]);
  // Several listings share the name: show every one of them (the visitor says which), instead of a search that ignores the name.
  if (shared) {
    const inState = state ? [...shared].filter(id => data.guide[vocab.idIndex.get(id) ?? -1]?.state === state) : [...shared];
    if (inState.length > 1) return { groups: [keys], state, departure: false, specialty: true, named, ambiguous: new Set(inState), ...(verification ? { verification } : {}) };
  }
  return { groups: [keys], state, departure: false, specialty: !!onProfile || supported, named, ...(verification ? { verification } : {}) };
}

export function operatorPlan(question: string, pageState?:string, data=getOperatorIndex(), profile?: string):Plan {
  const q=words(question), tokens=q.split(' '), groups:string[][]=[];
  const vocabularyForQuery=vocabulary(data);
  const direct = directSpeciesPlan(q, pageState, data, vocabularyForQuery, profile);
  if (direct) return direct;
  const table=vocabularyForQuery.aliases;
  const suffix = question.trim().match(/(?:^|[ ,])([A-Z]{2})(?:[?.!,]|$)/)?.[1];
  const kidsOK = /\b(?:kids|children|families|wheelchairs?) (?:are )?ok\b/.test(q);
  const postal = (suffix === 'OK' && kidsOK) ? undefined : suffix;
  const stateName = states.find(s => phrase(q, words(s)));
  const explicitState = stateName ?? (postal ? resolveScope(postal, scopeGeo)?.name : undefined);
  const nationwide = ASKS_NATIONAL.test(question);
  const state = explicitState ?? (nationwide ? undefined : pageState);
  const profileIndex = profile ? vocabularyForQuery.paths.get(profile) : undefined;
  const aliasState = state ?? (profileIndex === undefined ? undefined : data.guide[profileIndex]?.state);
  const scopedAliases = aliasState ? data.scopedWords?.[aliasState] : undefined;
  const nearby = q.match(/\b(?:near|around|out of) (.+)$/)?.[1] ?? q.match(/\b(?:in|from) (.+)$/)?.[1];
  const location = nearby?.split(' ') ?? [];
  const isPlaceFacet = (key: string) => key.startsWith('water:') || key.startsWith('port:');
  const locationStart = tokens.length - location.length;
  let town: string | undefined;
  let townFacts: string[] = [];
  let locationKnown = false;
  for (let size = location.length; size > 0; size--) {
    const name = location.slice(0, size).join(' ');
    const keys = (table.get(name) ?? []).filter(isPlaceFacet);
    if (states.some(st => words(st) === name) || (postal && name === words(postal))) {
      locationKnown = true;
      break;
    }
    if (vocabularyForQuery.places.has(name) || keys.length) {
      locationKnown = true;
      // A town can be a published locality or an advertised port. A named water
      // without a town stays a required, cited website fact in the query groups.
      if (vocabularyForQuery.places.has(name) && !keys.some(k => k.startsWith('water:'))) {
        town = name;
        townFacts = keys;
      }
      break;
    }
  }
  const departure = /\b(?:depart(?:s|ing|ure)?|launch(?:es|ing)?|out of|leav(?:e|es|ing) from)\b/.test(q);
  let previousFacetEnd = -1;
  for (let i = 0; i < tokens.length; i++) {
    for (let count = Math.min(6, tokens.length-i); count; count--) {
      const alias = tokens.slice(i, i+count).join(' ');
      if (alias === 'may') {
        const before = tokens[i - 1] ?? '';
        const after = tokens[i + 1] ?? '';
        const calendar = /^(?:in|during|through|until|from|for|early|mid|late)$/.test(before)
          || /^(?:[1-9]|[12]\d|3[01])(?:st|nd|rd|th)?$/.test(after);
        if (before === 'cape' || !calendar) continue;
      }
      const found = entry(scopedAliases, alias) ?? table.get(alias);
      if (!found) continue;
      const isState = stateName && alias === words(stateName);
      const isTown = town && i === locationStart && alias === town;
      if (!isState && !isTown) {
        const connector = previousFacetEnd < 0 ? '' : tokens.slice(previousFacetEnd, i).join(' ');
        if (/^or(?: a| an| the)?$/.test(connector)) {
          groups[groups.length - 1] = [...new Set([...groups[groups.length - 1]!, ...found])];
        } else {
          groups.push(found);
        }
        previousFacetEnd = i + count;
      }
      i += count-1;
      break;
    }
  }
  const capacity = q.match(/\b(?:for|accommodat(?:e|es)|take|hold|seats?) (\d{1,2}) (?:anglers|people|guests|passengers)\b/);
  if (capacity) groups.push(Array.from({length: Math.max(0,100-Number(capacity[1]))}, (_,i) => 'max_anglers:'+(Number(capacity[1])+i)));
  const startsWithFacet = location.some((_, i) => table.has(location.slice(0, i + 1).join(' ')));
  const unknownPlace = !!nearby && !nationwide && !locationKnown &&
    (/\b(?:near|around|out of) /.test(q) || (!startsWithFacet && !/^(?:a |an |the |my |our |their |your |early |late |mid |spring|summer|fall|winter)/.test(nearby)));
  const namedIds=new Set<string>();
  for (let start=0;start<tokens.length;start++) {
    for (let size=Math.min(vocabularyForQuery.maxNameLength,tokens.length-start);size>0;size--) {
      const name=tokens.slice(start,start+size).join(' ');
      const ids = name.length >= 5 && entry(vocabularyForQuery.names, name);
      if (ids) {
        for (const id of ids) namedIds.add(id);
        start+=size-1;
        break;
      }
    }
  }
  const named=namedIds.size ? namedIds : undefined;
  const specialty=groups.some(keys=>keys.some(k=>/^(?:boat_type|amenity|trip_type|month|max_anglers):/.test(k)));
  const factual=!asksForAction(question) && !/\b(?:reviews?|patient|good with|great with|best with|do not|don't|without|not suitable)\b/i.test(question);
  const asksWebsite = /\b(?:advertis(?:es?|ed|ing)|(?:own|operator|guide s|their) (?:website|site)|per the guide)\b/.test(q);
  const needsEvidence = specialty || (asksWebsite && (groups.length > 0 || !!named || !!profile));
  return { groups, state, town, townFacts, departure, specialty: needsEvidence && factual, unknownPlace, named, ...(named && asksVerification(question) ? { verification: true } : {}) };
}

function label(key:string):string {
  const [field,...tail]=key.split(':'), value=tail[tail.length-1]!;
  if (field==='month') return months[Number(value)-1]!;
  if (field==='max_anglers')return 'up to '+value+' anglers';
  return value.replace(/[-_]/g,' ');
}
export interface Hit { guide: FactGuide; facts:{key:string; label:string; url:string}[]; day:number }

const profileFacets = ['max_anglers', 'trip_type', 'boat_type', 'amenity', 'month', 'water'];
const unixEpochOrdinal = 719163;

export function profileWebsiteFacts(path: string, data = getOperatorIndex()) {
  const index = vocabulary(data).paths.get(path);
  if (index === undefined) return [];
  const { e: evidence } = data.guide[index]!;
  return profileFacets.flatMap(field => Object.entries(evidence)
    .filter(([key]) => key.startsWith(field + ':')))
    .slice(0, 8)
    .flatMap(([key, receipt]) => {
      const [source, day] = receipt ?? [];
      if (source === undefined || day === undefined || !data.urls[source]) return [];
      const checked = new Date((day - unixEpochOrdinal) * 86_400_000).toISOString().slice(0, 10);
      return [{ key, label: label(key), url: data.urls[source], checked }];
    });
}

export function lookupOperatorFacts(question:string,pageState?:string,profile?:string,data=getOperatorIndex()):{plan:Plan;hits:Hit[]} {
  const plan=operatorPlan(question,pageState,data,profile);
  if (plan.unknownPlace || (!profile && !plan.groups.length && !plan.named)) return { plan, hits: [] };
  const lookup = vocabulary(data);
  if (plan.ambiguous) {
    // Every listing that shares the name, each with only the evidence it really has for the species asked about (often none).
    const shared: Hit[] = [...plan.ambiguous].flatMap(id => {
      const guide = data.guide[lookup.idIndex.get(id) ?? -1];
      if (!guide) return [];
      const keys = plan.groups.flatMap(group => group.filter(key => guide.e[key]));
      return [{ guide, facts: keys.map(key => ({ key, label: label(key), url: data.urls[guide.e[key]![0]!]! })), day: keys.length ? Math.max(...keys.map(key => guide.e[key]![1]!)) : 0 }];
    });
    shared.sort((a, b) => b.facts.length - a.facts.length || a.guide.id.localeCompare(b.guide.id));
    return { plan, hits: shared };
  }
  const lists = plan.groups.map(group => new Set(group.flatMap(key => data.index[key] ?? [])))
    .sort((a, b) => a.size - b.size);
  let pool: Iterable<number>;
  if (profile) {
    const index = lookup.paths.get(profile);
    pool = index === undefined ? [] : [index];
  } else if (plan.named) {
    pool = [...plan.named].flatMap(id => lookup.idIndex.get(id) ?? []);
  } else {
    pool = lists[0]!;
  }
  const hits:Hit[]=[];
  for (const i of pool) {
    const guide=data.guide[i]!;
    const localEvidence = (plan.townFacts ?? []).filter(key => guide.e[key]);
    const townMatches = !plan.town || localEvidence.length > 0 || (!plan.departure && words(guide.place) === plan.town);
    if ((plan.named && !plan.named.has(guide.id)) || (plan.state && guide.state !== plan.state) ||
      !townMatches || lists.some(ids => !ids.has(i))) continue;
    const matched = plan.groups.flatMap(group => group.filter(key => guide.e[key]));
    const keys = plan.groups.length ? [...new Set([...matched, ...localEvidence])] : Object.keys(guide.e).slice(0,8);
    const facts=keys.map(key=>({key,label:label(key),url:data.urls[guide.e[key]![0]!]!}));
    if (facts.length) hits.push({guide,facts,day:Math.max(...keys.map(k=>guide.e[k]![1]!))});
  }
  hits.sort((a,b)=>b.facts.length-a.facts.length||b.day-a.day||a.guide.id.localeCompare(b.guide.id));
  return {plan,hits};
}

export const OPERATOR_RULES = 'For operator equipment, trip, month, access, or family questions call guide_facts. Attribute each matched claim as “per the guide’s website” with the guide reference. Source links are attached by the server. Only quote an exact published angler passage returned in review_quotes or search_reviews. Never infer a missing fact, a price, availability, or a review from the website. If asked whether Rate Your Guide verified a claim, say it has not: the site does not verify what a listing or a guide’s website says unless the guide has claimed the listing.';
export const EVIDENCE_LABEL = 'Per the guide’s website';
export async function operatorCards(hits:Hit[],catalog:CatalogSearch,directory:DirectoryAdapter,quotes:ReviewQuote[]=[]) {
  const ids=new Set(quotes.map(q=>q.profileHref));
  const ranked=[...hits].sort((a,b)=>Number(ids.has(b.guide.path))-Number(ids.has(a.guide.path))||b.facts.length-a.facts.length||b.day-a.day||a.guide.id.localeCompare(b.guide.id));
  const choices=await Promise.all(ranked.slice(0,24).map(async hit=>{
    const card=await cardForProfile(hit.guide.path,catalog,directory);
    if (!card) return;
    const shown=hit.facts.slice(0,8);
    if (!shown.length) return { card, hit };
    const sources = [...new Set(shown.map(f=>f.url))].map(url=>({kind:'official' as const,url,label:EVIDENCE_LABEL+' · '+shown.filter(f=>f.url===url).map(f=>f.label).join(', ')}));
    return { card:{...card,details:[{label:EVIDENCE_LABEL,value:shown.map(f=>f.label).join(' · ')},...(card.details??[])],sources:[...sources,...card.sources.filter(s=>!sources.some(f=>f.url===s.url))]}, hit };
  }));
  return choices.filter((x):x is NonNullable<typeof x>=>Boolean(x)).sort((a,b)=>
    b.hit.facts.length-a.hit.facts.length || Number(ids.has(b.hit.guide.path))-Number(ids.has(a.hit.guide.path))
    || Number(b.card.rating?.average??0)-Number(a.card.rating?.average??0) || b.hit.day-a.hit.day || a.hit.guide.id.localeCompare(b.hit.guide.id)).slice(0,5);
}
export function operatorLinks(cards:readonly Card[]):FinderLink[] {
  return cards.flatMap(c=>c.sources.filter(s=>s.label.startsWith(EVIDENCE_LABEL)).map(s=>({href:s.url,label:c.name+' · '+s.label})));
}
export function factsForProfile(card:Card):string|undefined { return profileHrefOf(card); }
