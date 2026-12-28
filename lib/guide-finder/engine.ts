// The two ways a question is answered.
//
//   searchAnswer()  deterministic search only ("search mode"). No model, no cost.
//   runAssistant()  retrieval first, model second, inside a bounded tool loop:
//     1. Run the deterministic search on the angler's words and attach the rows.
//     2. Let the model answer, or refine with tools, for at most maxToolRounds rounds.
//        The last permitted model call is made with tools switched off.
//     3. Stream the prose through the output guard and resolve cited refs to cards.
//
// In both, every card is built from a retrieved row: an index row of the national catalog or a row
// the Oregon / Washington directory search returned. The model can only point at rows retrieved
// in this request, by ref. Both modes search both sources (plainSearch below).
import type { GuideFinderConfig } from './config';
import type { Usage } from './cost';
import { ZERO_USAGE, addUsage } from './cost';
import type { DirectoryAdapter } from './directory-adapter';
import type { SpeciesClaimGuard } from './guard';
import { StreamGuard, buildClaimGuard } from './guard';
import { capabilitiesFor } from './capabilities';
import type { PageContext } from './context';
import { pageListing, renderPageContext, scopedQuestion } from './context';
import type { SiteFact } from './site-knowledge';
import { matchSiteFacts, renderSiteFacts, siteAnswerText, siteFactCard, siteRules } from './site-knowledge';
import type { ScopedSource } from './scoped';
import { captainSearch, scopeFromQuestion, scopedSearch } from './scoped';
import { BOOKING_LEAD, BOOKING_LEAD_NO_MATCH, CANNOT_ACT, bookingLeadTripRequest, asksForAction, nameCandidates, sameName, withoutAction } from './names';
import { composeSystemPrompt } from './prompt';
import type { ChatTurn, Provider } from './provider';
import type { CatalogSearch, SearchResult } from './search';
import { DIRECTORY_HREF, DIRECTORY_STATES, MAX_LIMIT, STATES_HREF, normalize } from './search';
import type { ToolOutcome } from './tools';
import { CardRegistry, TOOL_DEFS, executeTool, renderForModel } from './tools';
import type { Card, CitedCard, FinderLink, FinderResult, ReviewQuote, SiteFactCard } from './types';
import type { ReviewAnswer, ReviewSource } from './reviews';
import { ASKS_NATIONAL, MAX_QUOTES, REVIEW_RULES, askLine, attachRefs, findReviewQuotes, profileHrefOf, quotesLead, quotesNote, renderQuotesForModel } from './reviews';
import { lookupOperatorFacts, operatorCards, operatorLinks, OPERATOR_RULES, type OperatorIndex } from './operator-facts';
import { PILOT_OPERATOR_RULES, withPilotOperatorFacts, withPilotEvidence } from './pilot-operator-facts';
import { conversationSearch } from './conversation';
import { TRIP_RULES, acceptsTripRequests, renderTripBlock, tripDraft, withoutTripDetails, type TripContext } from './trip';
import type { ConditionsLookup } from './conditions';
import { CONDITIONS_RULES, conditionsAnswer } from './conditions';
import type { PlaceConditions } from '../conditions';
import { conditionsSources } from '../conditions/ask';
import { FISHERY_RULES, fisheryAnswer, fisheryLinks, matchFishery, renderFishery, type FisheryIndex } from './fishery-knowledge';

export type { CitedCard } from './types';

/** Cards under an assistant answer. */
export const MAX_CARDS = 5;
/** Cards under a plain search result. */
export const SEARCH_CARDS = MAX_LIMIT;

export interface AssistantRun {
  text: string;
  cards: CitedCard[];
  links: FinderLink[];
  /** Patch 53: site facts to show under the answer (matched on the question or returned by site_info). */
  facts: SiteFactCard[];
  /** Patch 54: exact review passages about the guides the answer cites (built by the site, never by the model). */
  quotes: ReviewQuote[];
  usage: Usage;
  modelCalls: number;
  toolCalls: number;
}

/** The model produced nothing usable (refusal, empty output). The caller falls back to plain search. */
export class NoAnswerError extends Error {
  constructor(readonly reason: string, readonly usage: Usage, readonly modelCalls: number, readonly toolCalls: number) {
    super(`no answer: ${reason}`);
    this.name = 'NoAnswerError';
  }
}

export interface AssistantOptions {
  operatorFacts?: OperatorIndex;
  provider: Provider;
  catalog: CatalogSearch;
  directory: DirectoryAdapter;
  /** Scoped search (regions and species across states). Absent: the assistant works as before. */
  scoped?: ScopedSource;
  config: Pick<GuideFinderConfig, 'maxOutputTokens' | 'maxToolRounds' | 'maxToolCallsPerRound' | 'preRetrieve' | 'effort'>;
  question: string;
  history: readonly ChatTurn[];
  onText: (delta: string) => void;
  signal?: AbortSignal;
  /** Patch 53: the page the question was asked on (context.ts). */
  context?: PageContext;
  /** Patch 53: the site facts this deployment publishes (site-knowledge.ts). Absent: no site answers, no site rules in the prompt. */
  site?: readonly SiteFact[];
  /** Patch 54: published review text (reviews.ts). Absent: no review passages, no review rules in the prompt. */
  reviews?: ReviewSource;
  /** Patch 56: live conditions (get_conditions). Absent: no conditions tool result, no conditions rules in the prompt. */
  conditions?: ConditionsLookup;
  /** Trip requests (migration 69). Absent: no trip rules in the prompt and no <trip_request> block. */
  trip?: TripContext;
  /** GUIDE_FINDER_FISHERY: fish and months by water, from agency pages (fishery-knowledge.ts). Absent: answers and prompt as before. */
  fishery?: FisheryIndex;
}

/** Patch 53: what the help bot adds to a search-mode answer. */
export interface AnswerOptions {
  operatorFacts?: OperatorIndex;
  context?: PageContext;
  site?: readonly SiteFact[];
  /** Patch 54: published review text to quote from. */
  reviews?: ReviewSource;
  /** Patch 54: say so when no published review mentions the question's words (the ask-anything line on /search). */
  announceNoQuotes?: boolean;
  /** Patch 54: states to search reviews in when the question and the page give no scope (the region of a named town or water). */
  reviewFallbackStates?: string[];
  /** Patch 56: the state of the town or water the question names (lib/ask-anything/place-state.ts); scopes the review search. */
  placeStates?: string[];
  /** Patch 56: live conditions for a registry place (lib/conditions). Absent: a conditions question is searched like any other. */
  conditions?: ConditionsLookup;
  /** Trip requests (migration 69): a booking request that matches a guide who takes them is pointed at the form on its card. */
  trip?: TripContext;
  /** GUIDE_FINDER_FISHERY: fish and months by water, from agency pages (fishery-knowledge.ts). Absent: answers and prompt as before. */
  fishery?: FisheryIndex;
}

/**
 * Rank rows from the two sources into one list. Exact matches come before partial ones (a national
 * match on only part of the words, or a directory match that had to drop the place). Within a tier
 * the sources alternate, starting with the one that has fewer matches (the more specific answer;
 * the directory on a tie), so neither source can crowd the other out of the first cards.
 */
export function mergeResults(national: SearchResult, directory: SearchResult, limit: number): SearchResult {
  const nationalOk = national.status === 'ok' && national.rows.length > 0;
  const directoryOk = directory.status === 'ok' && directory.rows.length > 0;
  const bySource = { market: nationalOk ? national.total : 0, directory: directoryOk ? directory.total : 0 };
  if (!nationalOk && !directoryOk) {
    return {
      status: 'no_match',
      message: `${national.message} ${directory.message}`,
      total: 0,
      rows: [],
      bySource,
      ...(directory.alternatives ? { alternatives: directory.alternatives } : {}),
      links: directory.links ?? [],
    };
  }
  if (!directoryOk) return { ...national, bySource };
  if (!nationalOk) return { ...directory, bySource };
  const tier = (result: SearchResult): number => (result.loose || result.relaxed ? 1 : 0);
  const directoryFirst = tier(directory) !== tier(national) ? tier(directory) < tier(national) : directory.total <= national.total;
  const [first, second] = directoryFirst ? [directory, national] : [national, directory];
  const rows: Card[] = [];
  if (tier(first) === tier(second)) {
    for (let at = 0; rows.length < limit && (at < first.rows.length || at < second.rows.length); at += 1) {
      for (const card of [first.rows[at], second.rows[at]]) if (card && rows.length < limit) rows.push(card);
    }
  } else {
    rows.push(...[...first.rows, ...second.rows].slice(0, limit));
  }
  return {
    status: 'ok',
    message: `${first.message} ${second.message}`,
    total: national.total + directory.total,
    rows,
    bySource,
    ...(national.loose && directory.relaxed ? { loose: true } : {}),
    ...(national.species ? { species: national.species } : {}),
    ...(directory.applied ? { applied: directory.applied } : {}),
    links: directory.links ?? [],
  };
}

/**
 * Deterministic search for free text over both sources.
 *   Oregon or Washington named      the directory only
 *   another state named             the national catalog only
 *   nothing searchable              published coverage of both
 *   otherwise                       both, merged by mergeResults
 */
export interface PlainSearchOptions {
  /** Ask where the angler wants to fish instead of searching when the question names no place and no operator. Default true. */
  clarify?: boolean;
  /** A question that names a macro region ("steelhead in the Pacific Northwest") is answered by scoped search. */
  scoped?: ScopedSource;
}

export async function plainSearch(catalog: CatalogSearch, directory: DirectoryAdapter, question: string, limit = MAX_CARDS, options: PlainSearchOptions = {}): Promise<SearchResult> {
  const args = catalog.parseQuery(question);
  // An operator named in the sentence is looked up by name first, in both sources. When one is
  // listed, its rows are the whole answer: no other row is shown beside it.
  const named = await namedOperators(catalog, directory, question, args.state, limit);
  if (named) return asksForAction(question) ? { ...named, message: `${named.message} ${CANNOT_ACT}` } : named;
  if (options.scoped) {
    const scoped = scopeFromQuestion(question, options.scoped.geo);
    if (scoped) {
      try {
        const found = await scopedSearch({ ...scoped, limit }, options.scoped, catalog, directory);
        if (found.result.status === 'ok') return found.result;
      } catch { /* the scoped source could not be read: the ordinary search below answers */ }
    }
    // Patch 35: what guides published about themselves ("heated boat", "dory", "out of Milwaukie") answers first when it meets the question.
    try {
      const told = await captainSearch(question, options.scoped, catalog, directory, limit);
      if (told && (told.status === 'ok' || options.clarify !== false)) return told;
    } catch { /* captain answers could not be read: the ordinary search below answers */ }
  }
  if (options.clarify !== false) {
    const ask = needsPlace(catalog, question, args);
    if (ask) return ask;
  }
  return searchBoth(catalog, directory, question, args, limit);
}

const WANTS_A_GUIDE = /\b(?:guides?|charters?|captains?|outfitters?|trips?|fishing)\b/i;

/**
 * A request for a guide that names no state, no place and no operator ("find me a guide",
 * "smallmouth bass guide"): one clarifying question instead of rows from all over the country.
 * Questions about coverage ("what do you cover?") are not requests for a guide and are answered as before.
 */
export function needsPlace(catalog: CatalogSearch, question: string, args: ReturnType<CatalogSearch['parseQuery']>): SearchResult | undefined {
  if (args.state || !WANTS_A_GUIDE.test(question) || /\b(?:cover(?:ed|age|s)?|states?|where do you|which (?:states|places|areas))\b/i.test(question)) return undefined;
  const asked = catalog.extract(args.text ?? '');
  // parseQuery has already removed the filler words. Any word left after the fish is a place or a name: search.
  if (asked.rest.trim() !== '') return undefined;
  if (catalog.outsidePlace(question)) return undefined;
  const fish = asked.species.map((term) => term.label.toLowerCase()).join(' or ');
  return {
    status: 'needs_place',
    message: fish
      ? `Where would you like to fish for ${fish}? Name a state, a town or a water body and Guide Finder will look for listings there.`
      : 'Where would you like to fish, and for what? Name a state, a town or a water body and Guide Finder will look for listings there.',
    total: 0,
    rows: [],
  };
}

/**
 * Looks up each operator name found in the question (names.ts) in the state pages and in the
 * directory. A row counts only when its own name, business or vessel IS that name (sameName):
 * "D&H Sport Fishing" never matches "S&H Fishing", and "Star Fishing" never matches
 * "All Star Fishing Charters". Returns undefined when no named operator is listed.
 */
export async function namedOperators(catalog: CatalogSearch, directory: DirectoryAdapter, question: string, state: string | undefined, limit: number): Promise<SearchResult | undefined> {
  const rows: Card[] = [];
  const listed: string[] = [];
  const place = catalog.placeNamed(question);
  const inPlace = (card: Card) => !place || normalize([card.region.title, ...card.locations.map(line => line.value), ...(card.details ?? []).map(line => line.value)].join(' ')).includes(normalize(place));
  let link: FinderLink | undefined;
  for (const candidate of nameCandidates(question)) {
    if (candidate.source !== 'quoted' && (catalog.knowsPlace(candidate.text) || catalog.outsidePlace(candidate.text) !== undefined)) continue;
    const matched: Card[] = [];
    const accept = (cards: readonly Card[]): void => {
      for (const card of cards) {
        if (rows.some((row) => row.key === card.key) || matched.some((row) => row.key === card.key)) continue;
        if (sameName(candidate.text, [card.name, card.business, card.vessel])) matched.push(card);
      }
    };
    if (!state || !DIRECTORY_STATES.includes(state)) accept(catalog.listingsNamed(candidate.text, state));
    if (!state || DIRECTORY_STATES.includes(state)) {
      const local = await directory.search({ text: normalize(candidate.text), ...(state ? { state } : {}), limit: MAX_LIMIT });
      if (local.status === 'ok') { accept(local.rows); if (matched.some((card) => card.origin === 'directory') && !link) link = local.links?.[0]; }
    }
    // Place disambiguates shared names; a unique named listing remains addressable even when it publishes no location detail.
    if (matched.length > 1 && place) {
      const local = matched.filter(inPlace);
      if (local.length) matched.splice(0, matched.length, ...local);
    }
    if (matched.length === 0) continue;
    rows.push(...matched.slice(0, Math.max(0, limit - rows.length)));
    listed.push(candidate.text);
  }
  if (rows.length === 0) return undefined;
  const sources = [...new Set(rows.map((card) => card.originLabel))].join(' and the ');
  return {
    status: 'ok',
    message: `Listed under the name asked for (${listed.map((name) => `"${name}"`).join(', ')}): ${rows.length} ${rows.length === 1 ? 'listing' : 'listings'}, from the ${sources}.`,
    total: rows.length,
    rows,
    named: listed,
    bySource: { market: rows.filter((card) => card.origin === 'market').length, directory: rows.filter((card) => card.origin === 'directory').length },
    ...(link && rows.every((card) => card.origin === 'directory') ? { links: [link] } : {}),
  };
}

async function searchBoth(catalog: CatalogSearch, directory: DirectoryAdapter, question: string, args: ReturnType<CatalogSearch['parseQuery']>, limit: number): Promise<SearchResult> {
  const national = catalog.plainSearch(question, limit);
  // A place outside the listings (another country, a city with no listing): no rows from either source.
  if (national.outside) return national;
  if (args.state && DIRECTORY_STATES.includes(args.state)) return directory.ask(args.text ?? '', args.state, limit);
  if (args.state) return national;
  if (!args.text) {
    const coverage = await directory.coverage();
    if (!coverage.available) return national;
    return { ...national, message: `${national.message} The Oregon and Washington guide search has ${coverage.profiles.toLocaleString('en-US')} guide profiles (${coverage.byState.map((entry) => `${entry.state} ${entry.profiles.toLocaleString('en-US')}`).join(', ')}).` };
  }
  const local = await directory.ask(args.text, undefined, limit);
  // The directory could not be read: the national answer stands, and says where the directory is.
  if (local.status === 'directory_only') return national.status === 'ok' ? national : { ...national, message: `${national.message} ${local.message}`, links: local.links ?? [] };
  // The directory dropped the place to find anything ("the species without the place"). Beside state-page
  // rows that do match the place, those rows would be Oregon and Washington guides for another state's water.
  if (local.relaxed && national.status === 'ok') return { ...national, bySource: { market: national.total, directory: 0 } };
  return mergeResults(national, local, limit);
}

/** Internal links worth offering under a set of cards: the state page and, when they share one, the region; for directory rows, the same search on /guides. */
export function linksFor(cards: readonly Card[], result?: SearchResult): FinderLink[] {
  const lead = result?.scopedLink ? [result.scopedLink] : [];
  return [...lead, ...baseLinksFor(cards, result)].filter((link, at, all) => all.findIndex((other) => other.href === link.href) === at);
}

function baseLinksFor(cards: readonly Card[], result?: SearchResult): FinderLink[] {
  const links: FinderLink[] = [];
  if (result?.status === 'directory_only') return [{ href: DIRECTORY_HREF, label: 'Oregon and Washington guide search' }];
  if (result?.outside) {
    return [...result.outside.nearest.map((entry) => ({ href: entry.href, label: `Nearest covered: ${entry.state} (not ${result.outside!.place})` })), { href: STATES_HREF, label: 'Browse all states' }];
  }
  if (result && (result.status === 'no_coverage' || result.status === 'invalid')) return [{ href: STATES_HREF, label: 'Browse all states' }];
  // Built by the site's own URL function from the validated search, never from model output.
  const directoryLinks = result?.links ?? (cards.some((card) => card.origin === 'directory') ? [{ href: DIRECTORY_HREF, label: 'Oregon and Washington guide search' }] : []);
  const market = cards.filter((card) => card.origin === 'market');
  const first = market[0];
  if (first && market.every((card) => card.region.href === first.region.href)) {
    links.push({ href: first.region.href, label: `${first.region.title} on the ${first.state} page` });
  }
  if (result?.state && result.state.href !== DIRECTORY_HREF) {
    links.push({ href: result.state.href, label: `All ${result.state.cards.toLocaleString('en-US')} ${result.state.name} listings` });
  } else if (first && market.every((card) => card.stateHref === first.stateHref)) {
    links.push({ href: first.stateHref, label: `All ${first.state} listings` });
  }
  links.push(...directoryLinks);
  if (links.length === 0 || (result?.status === 'no_match' && !links.some((link) => link.href === STATES_HREF))) links.push({ href: STATES_HREF, label: 'Browse all states' });
  return links;
}

const hasSpeciesLines = (cards: readonly Card[]): boolean => cards.some((card) => Boolean(card.species?.length || card.waterTypes?.length));

/** Patch 53: the question with the page's state added when the visitor left the place open ("guides here", "a walleye guide"). */
function withPageScope(catalog: CatalogSearch, question: string, context: PageContext | undefined): string {
  return scopedQuestion(question, context, catalog, (text) => needsPlace(catalog, text, catalog.parseQuery(text)) !== undefined);
}

/** Patch 56: the state the ask-anything line speaks of when no review was searched: the question's own, its town's, else the page's. */
function askScope(catalog: CatalogSearch, question: string, options: AnswerOptions): string[] | undefined {
  const named = catalog.parseQuery(question).state;
  return named ? [named] : options.placeStates?.length ? options.placeStates : options.context?.state ? [options.context.state] : undefined;
}

/** "Search mode": the whole answer, with no model involved. */
export async function searchAnswer(catalog: CatalogSearch, directory: DirectoryAdapter, asked: string, notice?: string, scoped?: ScopedSource, options: AnswerOptions = {}): Promise<FinderResult> {
  // Patch 53: a question about the site itself is answered with the site's own wording, not a listing search.
  const facts = options.site ? matchSiteFacts(asked, options.site) : [];
  if (facts.length > 0) {
    return { question: asked, mode: 'search', text: siteAnswerText(facts), cards: [], total: 0, links: [], speciesShown: false, facts: facts.map(siteFactCard), ...(notice ? { notice } : {}) };
  }
  // Patch 53: "this guide" on a profile page is that page's listing.
  const listing = pageListing(asked, options.context);
  const profile = listing && profileHrefOf(listing);
  const profileEvidence = options.operatorFacts && profile
    ? lookupOperatorFacts(asked, options.context?.state, profile, options.operatorFacts)
    : undefined;
  if (listing && !profileEvidence?.plan.specialty) {
    const cards: CitedCard[] = [{ ...withPilotEvidence(listing), ref: 'L1' }];
    return { question: asked, mode: 'search', text: `This is the listing on the page you are reading. Its card shows everything it publishes.`, cards, total: 1, links: linksFor(cards), speciesShown: hasSpeciesLines(cards), ...(notice ? { notice } : {}) };
  }
  // Patch 56: "how's the Wilson running", "tides at Garibaldi today": the agencies' own numbers for that water, then its guides.
  if (options.conditions) {
    const answer = await conditionsAnswer(asked, options.conditions, catalog, directory, scoped);
    if (answer) {
      const cards = answer.cards.slice(0, SEARCH_CARDS).map((card, position): CitedCard => ({ ...withPilotEvidence(card), ref: `L${position + 1}` }));
      const links = [...answer.sources, ...(answer.guidesLink ? [answer.guidesLink] : []), ...linksFor(cards)].filter((link, at, all) => all.findIndex((other) => other.href === link.href) === at);
      return {
        question: asked, mode: 'search', text: answer.text, cards, total: answer.total, links, speciesShown: hasSpeciesLines(cards),
        ...(answer.conditions ? { conditions: answer.conditions } : {}), ...(answer.guidesQuery ? { guidesQuery: answer.guidesQuery } : {}), ...(notice ? { notice } : {}),
      };
    }
  }
  // Fish and months at a water, from agency pages; then the listings that name that water themselves.
  if (options.fishery) {
    const match = matchFishery(asked, options.fishery, (text) => catalog.parseQuery(text).state, options.context?.state);
    const text = fisheryAnswer(asked, match, options.fishery);
    if (match && text) {
      const water = match.via === 'water' && match.waters.length === 1 ? match.waters[0]!.n : undefined;
      const named = water && scoped ? await scopedSearch({ scope: match.state!, text: water, limit: MAX_LIMIT }, scoped, catalog, directory).catch(() => undefined) : undefined;
      const cards = (named?.result.rows ?? []).slice(0, SEARCH_CARDS).map((card, position): CitedCard => ({ ...withPilotEvidence(card), ref: `L${position + 1}` }));
      const links = [...fisheryLinks(match, options.fishery), ...(cards.length > 0 && named?.result.scopedLink ? [named.result.scopedLink] : []), ...linksFor(cards)]
        .filter((link, at, all) => all.findIndex((other) => other.href === link.href) === at);
      return {
        question: asked, mode: 'search', text: cards.length > 0 ? `${text}\nListings that name ${water} in their own details:` : text,
        cards, total: cards.length > 0 ? named!.result.total : 0, links, speciesShown: hasSpeciesLines(cards), fisheryMatched: true, ...(notice ? { notice } : {}),
      };
    }
  }
  const scope = ASKS_NATIONAL.test(asked) ? undefined : askScope(catalog, asked, options);
  const operator = profileEvidence ?? (options.operatorFacts && lookupOperatorFacts(asked, scope?.length === 1 ? scope[0] : undefined,undefined,options.operatorFacts));
  let named: SearchResult | undefined;
  if (operator?.plan.specialty) {
    if (!profileEvidence && nameCandidates(asked).length > 0) {
      named = await namedOperators(catalog, directory, asked, scope?.length === 1 ? scope[0] : undefined, SEARCH_CARDS);
    }
    const namedPaths = named && new Set(named.rows.map(profileHrefOf));
    const matches = operator.hits.filter(({guide}) =>
      (!scope?.length || scope.includes(guide.state)) && (!namedPaths || namedPaths.has(guide.path)));
    const review = options.reviews && matches.length ? await findReviewQuotes({ reviews:options.reviews,catalog,directory,question:asked,context:options.context,placeStates:scope }) : undefined;
    const choices = await operatorCards(matches,catalog,directory,review?.quotes);
    if (choices.length) {
      const cards = choices.map(({card},i)=>({...withPilotEvidence(card),ref:'L'+(i+1)}));
      const quotes = (review?.quotes ?? []).flatMap(quote=>{
        const item=cards.find(card=>profileHrefOf(card)===quote.profileHref);
        return item ? [{...quote,ref:item.ref}] : [];
      });
      const seasonal = operator.plan.groups.some(group => group.some(key => key.startsWith('month:')));
      const text = 'These listings advertise the details below, per the guide’s website.'
        + (seasonal ? ' Month evidence describes the advertised season.' : '');
      return { question:asked,mode:'search',text,
        cards,total:cards.length,links:operatorLinks(cards),speciesShown:hasSpeciesLines(cards),operatorMatched:true,
        ...(quotes.length ? { quotes } : {}), ...(notice ? { notice } : {}) };
    }
    if (!named) {
      return {question:asked,mode:'search',text:'I found no operator website in the current evidence set that confirms those details for this search.',cards:[],total:0,links:[],speciesShown:false,operatorMatched:true,...(notice?{notice}:{})};
    }
  }
  const question = withPageScope(catalog, asked, options.context);
  let result = named ?? await plainSearch(catalog, directory, question, SEARCH_CARDS, scoped ? { scoped } : {});
  // Patch 18: a request to book, contact or price a trip cannot be done here. Say so first, in one plain sentence, then show the guides
  // that match what is left of the question (the booking words are not search words), each with its link to its own site.
  const action = asksForAction(question);
  if (action && result.rows.length === 0) {
    const rest = withoutAction(question);
    if (rest.length >= 2 && rest !== question) {
      const again = await plainSearch(catalog, directory, rest, SEARCH_CARDS, scoped ? { scoped } : {});
      if (again.rows.length > 0) result = again;
    }
  }
  // Trip details in the question (dates, group size, experience) are for the guide, not search words. When they kept the
  // search from matching the place asked for, search again without them.
  if (!named && result.status !== 'needs_place' && (result.rows.length === 0 || result.loose)) {
    const rest = withoutTripDetails(action ? withoutAction(question) : question);
    if (rest.length >= 2 && rest !== question) {
      const again = await plainSearch(catalog, directory, rest, SEARCH_CARDS, scoped ? { scoped } : {});
      if (again.rows.length > 0 && !again.loose) result = again;
    }
  }
  // Patch 54: what published angler reviews say about the question, in their own words. The quoted guides' cards come first.
  let review: ReviewAnswer | undefined;
  if (options.reviews && !result.named && result.status !== 'needs_place') {
    review = await findReviewQuotes({ reviews: options.reviews, catalog, directory, question, ...(options.context ? { context: options.context } : {}), rows: result.rows, ...(options.reviewFallbackStates ? { fallbackStates: options.reviewFallbackStates } : {}), ...(options.placeStates?.length ? { placeStates: options.placeStates } : {}) });
  }
  const rows: Card[] = [];
  for (const card of [...(review?.cards ?? []).filter(() => (review?.quotes.length ?? 0) > 0), ...result.rows]) if (!rows.some((known) => known.key === card.key)) rows.push(card);
  const cards = rows.slice(0, SEARCH_CARDS).map((card, position): CitedCard => ({ ...withPilotEvidence(card), ref: `L${position + 1}` }));
  const quotes = (review?.quotes ?? []).map((quote): ReviewQuote => {
    const card = cards.find((candidate) => profileHrefOf(candidate) === quote.profileHref);
    return card ? { ...quote, ref: card.ref } : quote;
  });
  const extra = rows.filter((card) => !result.rows.some((known) => known.key === card.key)).length;
  const takesRequests = action ? cards.find((card) => acceptsTripRequests(card, options.trip)) : undefined;
  const bookingLead = cards.length === 0 ? BOOKING_LEAD_NO_MATCH : takesRequests ? bookingLeadTripRequest(takesRequests.name) : BOOKING_LEAD;
  const message = action ? `${bookingLead} ${result.message.replace(CANNOT_ACT, '').trim()}`.trim() : result.message;
  const note = quotesNote(review);
  // Patch 56: the ask-anything line on /search says it in one plain line; the directory's search wording is left out.
  const line = options.announceNoQuotes ? askLine(review, result.loose ? 0 : result.rows.length, askScope(catalog, question, options)) : undefined;
  const lead = !line && review && quotes.length > 0 ? quotesLead(review) : '';
  return {
    question: asked,
    mode: 'search',
    text: [note, line && action ? bookingLead : '', line?.text ?? lead, line ? '' : message].filter(Boolean).join(' '),
    ...(line?.browse ? { browse: line.browse } : {}),
    cards,
    total: result.total + extra,
    links: linksFor(cards, result),
    speciesShown: hasSpeciesLines(cards),
    ...(notice ? { notice } : {}),
    ...(quotes.length > 0 ? { quotes } : {}),
    ...(note ? { quotesNote: note } : {}),
  };
}

const claimGuards = new WeakMap<CatalogSearch, SpeciesClaimGuard | undefined>();
function claimGuardFor(catalog: CatalogSearch): SpeciesClaimGuard | undefined {
  if (!claimGuards.has(catalog)) claimGuards.set(catalog, buildClaimGuard(catalog.vocabularyTerms));
  return claimGuards.get(catalog);
}

/** The assistant's pre-retrieval. Trip details in the message are not search words: when they kept the search from matching, search without them. */
async function searchPastTripDetails(catalog: CatalogSearch, directory: DirectoryAdapter, question: string, options: Parameters<typeof plainSearch>[4]): Promise<SearchResult> {
  const first = await plainSearch(catalog, directory, question, MAX_CARDS, options);
  if (first.status === 'needs_place' || first.named || (first.rows.length > 0 && !first.loose)) return first;
  const rest = withoutTripDetails(question);
  if (rest.length < 2 || rest === question) return first;
  const again = await plainSearch(catalog, directory, rest, MAX_CARDS, options);
  return again.rows.length > 0 && !again.loose ? again : first;
}

export async function runAssistant(options: AssistantOptions): Promise<AssistantRun> {
  const { provider, catalog, directory, config } = options;
  const registry = new CardRegistry();
  const conversation = conversationSearch(options.question, options.history, catalog);
  const context = {
    ...(options.operatorFacts ? { operatorFacts: options.operatorFacts } : {}),
    catalog, directory, registry, ...(options.scoped ? { scoped: options.scoped } : {}), ...(options.site ? { site: options.site } : {}),
    ...(options.reviews ? { reviews: options.reviews } : {}), ...(options.context?.state ? { pageState: options.context.state } : {}),
    ...(options.conditions ? { conditions: options.conditions } : {}),
  };
  // Patch 54: every review passage retrieved in this request (pre-retrieval and search_reviews), by review id.
  const shownQuotes = new Map<string, ReviewQuote>();
  // Patch 56: the conditions get_conditions returned in this request; their agency pages are linked under the answer.
  const shownConditions = new Map<string, PlaceConditions>();
  // Patch 53: a question about the site gets the site's own wording attached (and shown), and no listing search.
  const siteMatched = options.site ? matchSiteFacts(options.question, options.site) : [];
  const shownFacts = new Map<string, SiteFact>(siteMatched.map((fact) => [fact.id, fact]));
  // Patch 53: on a profile page the page's listing is always addressable, as L1, so "this guide" can be cited.
  const pageRef = options.context?.card ? registry.add(options.context.card) : undefined;
  const listing = pageListing(options.question, options.context);
  // The deep link of the last scoped search that had results: built by the site from the validated query, never by the model.
  let deepLink: FinderLink | undefined;

  // Follow-ups ("and in May?") are matched with the place carried over from the angler's earlier turns.
  const stateOf = (text: string): string | undefined => catalog.parseQuery(text).state;
  const fishery = options.fishery && siteMatched.length === 0
    ? matchFishery(options.question, options.fishery, stateOf, options.context?.state) ?? matchFishery(conversation.question, options.fishery, stateOf, options.context?.state)
    : undefined;

  // The first message of a conversation with no place in it gets the clarifying question, with no model call.
  // In a follow-up the earlier turns may hold the place, so the model answers.
  const found = !config.preRetrieve || siteMatched.length > 0 ? undefined
    : listing ? { status: 'ok' as const, message: 'The listing on the page the visitor is reading.', total: 1, rows: [listing] }
      : await searchPastTripDetails(catalog, directory, withPageScope(catalog, conversation.question, options.context), { clarify: options.history.length === 0 && !fishery, ...(options.scoped ? { scoped: options.scoped } : {}) });
  if (found?.scopedLink) deepLink = found.scopedLink;
  if (found?.status === 'needs_place') {
    options.onText(found.message);
    return { text: found.message, cards: [], links: linksFor([], found), facts: [], quotes: [], usage: ZERO_USAGE, modelCalls: 0, toolCalls: 0 };
  }
  const retrieved = found ? renderForModel(found, registry) : undefined;
  // Patch 54: the review passages for the same words and scope, attached after the listing rows (their guides get refs too).
  let reviewBlock: string | undefined;
  if (found && options.reviews && !found.named && !listing) {
    const review = await findReviewQuotes({ reviews: options.reviews, catalog, directory, question: withPageScope(catalog, conversation.question, options.context), ...(options.context ? { context: options.context } : {}), rows: found.rows });
    if (review) {
      const quotes = attachRefs(review, (card) => registry.add(card));
      for (const quote of quotes) shownQuotes.set(quote.reviewId, quote);
      reviewBlock = renderQuotesForModel(review, quotes);
    }
  }

  // At most MAX_CARDS distinct refs survive the guard; later ones are removed from the prose.
  const allowed: string[] = [];
  const isKnownRef = (ref: string): boolean => {
    if (!registry.get(ref)) return false;
    if (allowed.includes(ref)) return true;
    if (allowed.length >= MAX_CARDS) return false;
    allowed.push(ref);
    return true;
  };
  // Explicitly named listings remain visible. On follow-ups, candidates carried from
  // earlier turns appear only when the answer cites or names them.
  if (found?.named) {
    const currentNames = nameCandidates(options.question);
    const explicitlyNamed = found.rows.filter(card => !options.history.length ||
      currentNames.some(candidate => sameName(candidate.text, [card.name, card.business, card.vessel])));
    for (const card of explicitlyNamed.slice(0, MAX_CARDS)) isKnownRef(registry.add(card));
  }
  if (listing && pageRef) isKnownRef(pageRef);
  const guard = new StreamGuard(isKnownRef, options.onText, claimGuardFor(catalog));
  // Retrieved rows whose owner takes trip requests: named to the model so it can point at the form on their cards.
  const tripRefs = options.trip ? registry.refs().filter((ref) => { const card = registry.get(ref); return card ? acceptsTripRequests(card, options.trip) : false; }) : [];

  const session = provider.start({
    // Frozen prompt + the generated capabilities section: identical bytes on every request of a deployment, so it is served from the prompt cache.
    system: composeSystemPrompt(await capabilitiesFor(catalog, directory, options.scoped), [OPERATOR_RULES, PILOT_OPERATOR_RULES, options.site ? siteRules(options.site) : '', options.reviews ? REVIEW_RULES : '', options.conditions ? CONDITIONS_RULES : '', options.fishery ? FISHERY_RULES : '', options.trip ? TRIP_RULES : ''].filter(Boolean).join('\n\n') || undefined),
    tools: TOOL_DEFS,
    history: options.history,
    question: options.question,
    ...(retrieved ? { retrieved: JSON.stringify({ ...JSON.parse(withPilotOperatorFacts(retrieved, registry)), angler_preferences: conversation.preferences }) } : {}),
    ...(options.context || siteMatched.length > 0 || reviewBlock || tripRefs.length > 0 || fishery ? {
      blocks: {
        ...(tripRefs.length > 0 ? { trip: renderTripBlock(tripRefs, tripDraft(options.question, options.history, catalog)) } : {}),
        ...(options.context ? { page: renderPageContext(options.context, pageRef) } : {}),
        ...(siteMatched.length > 0 ? { site: renderSiteFacts(siteMatched) } : {}),
        ...(reviewBlock ? { reviews: reviewBlock } : {}),
        ...(fishery ? { fishery: renderFishery(fishery, options.fishery!) } : {}),
      },
    } : {}),
    maxOutputTokens: config.maxOutputTokens,
    effort: config.effort,
  });

  let usage: Usage = ZERO_USAGE;
  let modelCalls = 0;
  let toolCalls = 0;
  let refused = false;

  // Rounds 0..maxToolRounds-1 may call tools; the call at index maxToolRounds may not.
  for (let round = 0; round <= config.maxToolRounds; round += 1) {
    const allowTools = round < config.maxToolRounds;
    const step = await session.next({ allowTools, onText: (delta) => guard.push(delta), ...(options.signal ? { signal: options.signal } : {}) });
    modelCalls += 1;
    usage = addUsage(usage, step.usage);
    if (step.stop === 'refusal') { refused = true; break; }
    if (!allowTools || step.toolCalls.length === 0) break;

    const outcomes: ToolOutcome[] = [];
    for (const [position, call] of step.toolCalls.entries()) {
      // Every call gets a result (the APIs require it); calls past the cap get an error instead of running.
      if (position >= config.maxToolCallsPerRound) {
        outcomes.push({ callId: call.id, content: JSON.stringify({ error: 'tool call limit reached for this turn; answer from the results you have' }), isError: true });
        continue;
      }
      const outcome = await executeTool(call, context);
      if (outcome.result?.scopedLink) deepLink = outcome.result.scopedLink;
      for (const fact of outcome.facts ?? []) shownFacts.set(fact.id, fact);
      for (const quote of outcome.quotes ?? []) if (!shownQuotes.has(quote.reviewId)) shownQuotes.set(quote.reviewId, quote);
      if (outcome.conditions) shownConditions.set(outcome.conditions.place.key, outcome.conditions);
      outcomes.push(outcome.isError ? outcome : { ...outcome, content: withPilotOperatorFacts(outcome.content, registry) });
      toolCalls += 1;
    }
    session.addToolResults(outcomes);
  }

  const text = guard.end().trim();
  if (refused || !text) throw new NoAnswerError(refused ? 'refusal' : 'empty', usage, modelCalls, toolCalls);

  // Repair: a retrieved operator named in the prose without a ref still gets its card.
  if (allowed.length < MAX_CARDS) {
    const prose = ` ${normalize(text)} `;
    for (const ref of registry.refs()) {
      if (allowed.length >= MAX_CARDS) break;
      const card = registry.get(ref);
      if (card && !allowed.includes(ref) && prose.includes(` ${normalize(card.name)} `)) allowed.push(ref);
    }
  }
  const cards = allowed.flatMap((ref): CitedCard[] => {
    const card = registry.get(ref);
    return card ? [{ ...withPilotEvidence(card), ref }] : [];
  });
  const links = [...cards.flatMap(card => card.operatorEvidence ? [{ href: card.operatorEvidence.url, label: card.name + ' · Operator website · checked ' + card.operatorEvidence.checked }] : []), ...operatorLinks(cards), ...[...shownConditions.values()].flatMap(conditionsSources), ...(fishery ? fisheryLinks(fishery, options.fishery!) : []), ...(deepLink ? [deepLink] : []), ...(cards.length > 0 ? linksFor(cards) : [])].filter((link, at, all) => all.findIndex((other) => other.href === link.href) === at);
  // Patch 54: passages are shown only for guides the answer cites, in the order the cards are shown.
  const quotes = [...shownQuotes.values()].filter((quote) => quote.ref && allowed.includes(quote.ref))
    .sort((a, b) => allowed.indexOf(a.ref!) - allowed.indexOf(b.ref!)).slice(0, MAX_QUOTES);
  return { text, cards, links, facts: [...shownFacts.values()].slice(0, MAX_SHOWN_FACTS).map(siteFactCard), quotes, usage, modelCalls, toolCalls };
}

/** Site facts under one assistant answer: the matched ones and any the model asked for. */
export const MAX_SHOWN_FACTS = 3;

export const speciesShown = hasSpeciesLines;
