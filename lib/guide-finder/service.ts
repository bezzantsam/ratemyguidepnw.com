// Wires the handler to the real environment. Everything the Next files need
// lives here so that app/api/guide-finder/route.ts and app/guide-finder/page.tsx
// stay a few lines each (a route file may only export handlers and route config).
//
// process.env is read on every request, never cached at module load: the flag,
// the kill switch and every cap follow the environment of the running deployment.
import type { Env, GuideFinderConfig } from './config';
import { guideFinderEnabled, readConfig } from './config';
import type { DirectoryAdapter, DirectoryCoverage, DirectoryQuery, GuideDetail } from './directory-adapter';
import { SiteDirectoryAdapter, StubDirectoryAdapter } from './directory-adapter';
import { searchAnswer } from './engine';
import { buildExtras } from './extras';
import type { ScopedSource } from './scoped';
import type { ScopedQuery, ScopedResult } from '../scoped-search/core';
import type { Interpretation } from '../scoped-search/phrase';
import { interpretPhrase } from '../scoped-search/phrase';
import macro from '../national-profiles/macro-regions.json';
import { getOperatorIndex } from './operator-facts';
import { cleanText, clientIp, createHandler, notFound } from './handler';
import type { SavedTurn } from './handler';
import { decorateCards, tripDraft, wantsTrip, type TripContext } from './trip';
import { createAcceptingReader, serviceRpc } from '../trip-requests/handler.mjs';
import type { Provider } from './provider';
import type { PageContext } from './context';
import type { ReviewSource } from './reviews';
import { ASKS_NATIONAL } from './reviews';
import type { ConditionsLookup } from './conditions';
import { conditionsQuestion } from '../conditions/ask';
import { placeStateOf } from '../ask-anything/place-state';
import { AnthropicProvider } from './provider-anthropic';
import { MockProvider } from './provider-mock';
import { OpenAIProvider } from './provider-openai';
import type { CounterStore } from './rate-limit';
import { Limiter, MemoryCounterStore } from './rate-limit';
import { SupabaseCounterStore } from './rate-limit-supabase';
import { siteFacts } from './site-knowledge';
import { fisheryAnswer, fisheryEnabled, getFisheryIndex, matchFishery, type FisheryIndex } from './fishery-knowledge';
import type { SearchResult } from './search';
import { DIRECTORY_STATES, getCatalog } from './search';
import type { Card } from './types';
import type { FinderResult } from './types';
import { MAX_QUESTION_CHARS } from './types';

const liveEnv = (): Env => process.env;
const fisheryFor = (env: Env): FisheryIndex | undefined => (fisheryEnabled(env) ? getFisheryIndex() : undefined);

// One store object per server instance. The Supabase store holds no state of its own;
// the memory store is the fallback for local development and tests.
const memoryStore = new MemoryCounterStore();
const supabaseStore = SupabaseCounterStore.fromEnv(liveEnv);
const storeFor = (config: GuideFinderConfig): CounterStore => (config.counterStore === 'supabase' ? supabaseStore : memoryStore);

/**
 * The Oregon / Washington directory, wired to the site's own search functions on first use.
 * Loaded lazily so that nothing of the directory is evaluated while GUIDE_FINDER_ENABLED is off.
 * If the site modules cannot be loaded the stub answers: people are pointed at /guides.
 */
class LiveDirectory implements DirectoryAdapter {
  readonly states = DIRECTORY_STATES;
  private loaded: Promise<DirectoryAdapter> | undefined;

  private adapter(): Promise<DirectoryAdapter> {
    this.loaded ??= import('./directory-live')
      .then(({ createLiveSite }): DirectoryAdapter => new SiteDirectoryAdapter(createLiveSite(liveEnv)))
      .catch((): DirectoryAdapter => new StubDirectoryAdapter());
    return this.loaded;
  }
  async search(query: DirectoryQuery): Promise<SearchResult> { return (await this.adapter()).search(query); }
  async ask(text: string, state: string | undefined, limit: number): Promise<SearchResult> { return (await this.adapter()).ask(text, state, limit); }
  async guide(key: string): Promise<GuideDetail | undefined> { return (await this.adapter()).guide(key); }
  async cardByKey(key: string): Promise<Card | undefined> { return (await this.adapter()).cardByKey(key); }
  async cardByHref(href: string): Promise<Card | undefined> { const adapter = await this.adapter(); return adapter.cardByHref ? adapter.cardByHref(href) : undefined; }
  async coverage(): Promise<DirectoryCoverage> { return (await this.adapter()).coverage(); }
}

const directory: DirectoryAdapter = new LiveDirectory();

/** Scoped search on the site's own data, loaded on first use (nothing of it is evaluated while the flag is off). */
// Patch 35: both read the published captain facts the way /search does (public batch read, cached on the server; a slow or
// failed read leaves the listings alone), so a Guide Finder answer and its /search link agree.
const CAPTAIN_WAIT_MS = 1500;
const scoped: ScopedSource = {
  geo: { regions: macro.macro_regions, stateRegion: macro.states },
  async run(query: ScopedQuery): Promise<ScopedResult> {
    const [live, published] = await Promise.all([import('../scoped-search/live'), import('../scoped-search/captain-live')]);
    return live.searchScoped(query, undefined, query.q || query.species ? await published.captainFacts(AbortSignal.timeout(CAPTAIN_WAIT_MS)) : undefined);
  },
  async interpret(text: string): Promise<Interpretation> {
    const [live, published] = await Promise.all([import('../scoped-search/live'), import('../scoped-search/captain-live')]);
    return interpretPhrase(text, live.scopedRecords(), live.scopeGeo, await published.captainFacts(AbortSignal.timeout(CAPTAIN_WAIT_MS)));
  },
};

/**
 * Patch 54: published review text (lib/review-search/live.ts), loaded on first use. Throws when reviews cannot be read, so an
 * answer goes on without passages instead of saying that no review mentions something.
 */
const reviews: ReviewSource = {
  async search(query) {
    const live = (await import('../review-search/live')).liveReviewSource(liveEnv());
    if (!live) throw new Error('reviews are not readable in this deployment');
    return live.search(query);
  },
};

/** Patch 56: live conditions for a registry place (lib/conditions: USGS, NOAA, NWS through Next's data cache), loaded on first use. */
const conditions: ConditionsLookup = async (placeKey) => (await import('../conditions')).getConditionsForPlace(placeKey);

export function providerFor(config: GuideFinderConfig): Provider {
  return config.provider === 'anthropic' ? new AnthropicProvider(config.model)
    : config.provider === 'openai' ? new OpenAIProvider(config.model)
      : new MockProvider(getCatalog());
}

/** Trip requests (migration 69): listings whose owner accepts them. Empty while RMG_TRIP_REQUESTS_ENABLED is off. */
const accepting: () => Promise<ReadonlySet<string>> = createAcceptingReader(liveEnv);

/**
 * GUIDE_FINDER_SAVE_CONVERSATIONS. Default OFF. On: each finished exchange is stored (question, answer, listing names;
 * no IP, cookie or account) for 30 days, as the privacy policy says. Needs migration 69 and the service-role key.
 */
export const conversationsSaved = (env: Env): boolean => /^(1|true|on|yes)$/i.test((env.GUIDE_FINDER_SAVE_CONVERSATIONS ?? '').trim());
async function saveConversation(id: string, path: string | undefined, turn: SavedTurn): Promise<void> {
  await serviceRpc(liveEnv(), fetch, 1_500)('rmg_guide_finder_conversation_add_v1', { p_id: id, p_path: path ?? null, p_turn: turn });
}

/** Who accepts trip requests, for a server-rendered answer. Any trouble: nobody. */
async function tripContext(): Promise<TripContext | undefined> {
  try { const set = await accepting(); return set.size > 0 ? { accepting: set } : undefined; } catch { return undefined; }
}
/** The server-rendered answer with what the streamed one carries: each card's reasons, and the trip request offer. */
function withTrip(result: FinderResult, question: string, trip: TripContext | undefined): FinderResult {
  const cards = decorateCards(result.cards, question, [], getCatalog(), trip);
  const refs = cards.filter((card) => card.tripRequest).map((card) => card.ref);
  return { ...result, cards, ...(refs.length > 0 ? { trip: { refs, draft: tripDraft(question, [], getCatalog()), open: wantsTrip(question) } } : {}) };
}

/** POST /api/guide-finder. 404 while GUIDE_FINDER_ENABLED is off, before the index is even loaded. */
export async function routePost(request: Request, env: () => Env = liveEnv): Promise<Response> {
  if (!guideFinderEnabled(env())) return notFound();
  const handler = createHandler({
    config: () => readConfig(env()),
    catalog: getCatalog(),
    operatorFacts: getOperatorIndex(env()),
    fishery: () => fisheryFor(env()),
    directory,
    scoped,
    limiter: (config) => new Limiter(storeFor(config), config),
    provider: providerFor,
    site: () => siteFacts(env()),
    reviews,
    conditions,
    accepting,
    ...(conversationsSaved(env()) ? { conversations: { save: saveConversation } } : {}),
    log: (line) => console.log(line),
  });
  return handler(request);
}

export type SearchPageState =
  /** Flag off: the page must answer 404. */
  | { status: 'off' }
  /** No question yet: show the empty panel. */
  | { status: 'empty' }
  | { status: 'limited' }
  /** `assistant`: the assistant could answer this question, so the page asks it once in the browser (the GET itself never calls a model). */
  | { status: 'ok'; result: FinderResult; assistant: boolean };

/**
 * Data for the server-rendered /guide-finder?q= page, which is where the panel's
 * form goes when JavaScript is unavailable. Deterministic search only: a GET
 * never calls a model, so a crawler or a reload cannot spend anything.
 */
export async function searchPage(query: string | undefined, headers: Pick<Headers, 'get'>, env: () => Env = liveEnv, store?: CounterStore): Promise<SearchPageState> {
  if (!guideFinderEnabled(env())) return { status: 'off' };
  const question = cleanText(query ?? '', MAX_QUESTION_CHARS);
  if (question.length < 2) return { status: 'empty' };
  const config = readConfig(env());
  try {
    const burst = await new Limiter(store ?? storeFor(config), config).checkBurst(clientIp(headers));
    if (!burst.allowed) return { status: 'limited' };
  } catch {
    // Counter store down: plain search costs nothing, so it is still served.
  }
  const trip = await tripContext();
  const fishery = fisheryFor(env());
  const result = withTrip(await searchAnswer(getCatalog(), directory, question, undefined, scoped, { site: siteFacts(env()), reviews, conditions, operatorFacts: getOperatorIndex(env()), ...(fishery ? { fishery } : {}), ...(trip ? { trip } : {}) }), question, trip);
  // Patch 53: a question about the site itself gets no listing search link or listing follow-ups.
  const extras: Awaited<ReturnType<typeof buildExtras>> = result.facts?.length ? { followups: [] } : await buildExtras(question, scoped);
  return { status: 'ok', assistant: config.searchOnly === undefined && !result.operatorMatched, result: { ...result, ...(extras.searchLink ? { searchLink: extras.searchLink } : {}), followups: extras.followups } };
}

export { guideFinderEnabled } from './config';

/** Patch 54: what the ask-anything line on /search renders. */
export type AskState =
  | { status: 'off' }
  | { status: 'limited' }
  /** `assistant`: the assistant could answer, so the page asks it once in the browser (the GET itself never calls a model). */
  /** `placeState` (patch 56): the state of the town or water the question names, which scopes the guide cards under the answer. */
  | { status: 'ok'; result: FinderResult; assistant: boolean; context: PageContext; placeState?: string };

/**
 * Patch 54. A plain-words question typed in the main search line (home page or a state page): the Guide Finder engine's
 * deterministic answer with review passages, scoped to the page. `pageState` is the state the visitor was browsing (the
 * state page's search box sends it); the home page sends none. A question that names its own place or asks for the whole
 * country is answered as asked (engine.ts, reviews.ts). Never calls a model.
 */
export async function askSearch(query: string, pageState: string | undefined, headers: Pick<Headers, 'get'>, env: () => Env = liveEnv, store?: CounterStore): Promise<AskState> {
  if (!guideFinderEnabled(env())) return { status: 'off' };
  const question = cleanText(query, MAX_QUESTION_CHARS);
  if (question.length < 2) return { status: 'off' };
  const config = readConfig(env());
  try {
    const burst = await new Limiter(store ?? storeFor(config), config).checkBurst(clientIp(headers));
    if (!burst.allowed) return { status: 'limited' };
  } catch {
    // Counter store down: plain search costs nothing, so it is still served.
  }
  const catalog = getCatalog();
  const state = pageState ? catalog.resolveState(pageState) : undefined;
  const context: PageContext = state ? { path: `/${state.toLowerCase().replace(/ /g, '-')}`, state } : { path: '/' };
  const named = catalog.parseQuery(question).state;
  const national = ASKS_NATIONAL.test(question);
  // Patch 56: a town or water the question names decides its state ("near Tillamook" -> Oregon, not the region's Oregon and
  // Washington), on the home page and on another state's page alike, unless the question names a state or asks for the whole country.
  let placeState: string | undefined;
  if (!named && !national) {
    try { placeState = placeStateOf(question, (await import('../scoped-search/live')).scopedRecords()); } catch { /* no place state */ }
  }
  // Without a page, a town or water the question names still scopes the review search: its state, or the states of its region.
  let reviewFallbackStates: string[] | undefined;
  if (!state && !placeState) {
    try {
      if (!scoped.interpret) throw new Error("no interpreter");
      const read = await scoped.interpret(question);
      reviewFallbackStates = read.query.scope.kind === 'state' ? [read.query.scope.name]
        : read.query.scope.kind === 'macro' ? Object.entries(macro.states as Record<string, string>).filter(([, region]) => region === read.query.scope.name).map(([name]) => name) : undefined;
    } catch { /* no fallback scope */ }
  }
  const trip = await tripContext();
  const fishery = fisheryFor(env());
  // A question about a named water's fish is answered as asked, whatever state page it was typed on.
  const asksFishery = fishery && fisheryAnswer(question, matchFishery(question, fishery, (text) => catalog.parseQuery(text).state, state), fishery) !== undefined;
  const options = {
    ...(trip ? { trip } : {}),
    site: siteFacts(env()), reviews, conditions, operatorFacts: getOperatorIndex(env()), context, announceNoQuotes: true, ...(fishery ? { fishery } : {}),
    ...(reviewFallbackStates?.length ? { reviewFallbackStates } : {}), ...(placeState ? { placeStates: [placeState] } : {}),
  };
  // On a state page (or for a town's state) a question that names no state and does not ask for the whole country is asked about
  // that state first ("who has a heated boat" on /oregon = "... in Oregon"); a question about a place elsewhere finds nothing
  // there and is then answered as asked. A conditions question (patch 56) names its own water and is answered as asked.
  let result: FinderResult | undefined;
  const here = placeState ?? state;
  if (here && !named && !national && !conditionsQuestion(question) && !asksFishery) {
    const scopedHere = await searchAnswer(catalog, directory, `${question.replace(/[?.!\s]+$/, '')} in ${here}`, undefined, scoped, options);
    if (scopedHere.operatorMatched || scopedHere.cards.length > 0 || scopedHere.quotes?.length) result = { ...scopedHere, question };
  }
  result ??= await searchAnswer(catalog, directory, question, undefined, scoped, options);
  result = withTrip(result, question, trip);
  return { status: 'ok', result, assistant: config.searchOnly === undefined && !result.operatorMatched, context, ...(placeState ? { placeState } : {}) };
}
