import { readConfig } from '../../lib/guide-finder/config';
import type { Env, GuideFinderConfig } from '../../lib/guide-finder/config';
import type { DirectoryAdapter } from '../../lib/guide-finder/directory-adapter';
import { StubDirectoryAdapter } from '../../lib/guide-finder/directory-adapter';
import { createHandler } from '../../lib/guide-finder/handler';
import type { SavedTurn } from '../../lib/guide-finder/handler';
import type { Provider } from '../../lib/guide-finder/provider';
import type { ScopedSource } from '../../lib/guide-finder/scoped';
import type { ReviewSource } from '../../lib/guide-finder/reviews';
import type { MockScript } from '../../lib/guide-finder/provider-mock';
import { MockProvider } from '../../lib/guide-finder/provider-mock';
import { Limiter, MemoryCounterStore } from '../../lib/guide-finder/rate-limit';
import type { CounterStore } from '../../lib/guide-finder/rate-limit';
import type { CatalogSearch } from '../../lib/guide-finder/search';
import { getCatalog } from '../../lib/guide-finder/search';
import type { CitedCard, FinderLink } from '../../lib/guide-finder/types';

/** Flag on, assistant off: deterministic search only. */
export const SEARCH_MODE: Env = { GUIDE_FINDER_ENABLED: 'true', GUIDE_FINDER_IP_SALT: 'test-salt' };
/** Flag on, assistant on, offline mock "model". */
export const ASSISTANT: Env = { ...SEARCH_MODE, GUIDE_FINDER_ASSISTANT: 'true', GUIDE_FINDER_PROVIDER: 'mock' };

export interface Reply {
  status: number;
  mode: string | undefined;
  notice: string | undefined;
  text: string;
  cards: CitedCard[];
  total: number;
  links: FinderLink[];
  speciesShown: boolean;
  searchLink: FinderLink | undefined;
  followups: { label: string; question: string; count: number }[];
  reset: boolean;
  events: Record<string, unknown>[];
  body: string;
}

export interface Harness {
  ask(question: string, options?: { ip?: string; history?: unknown; headers?: Record<string, string>; conversation?: unknown; path?: string }): Promise<Reply>;
  provider: MockProvider;
  /** Times a provider was requested by the handler. */
  providerRequests: () => number;
  logs: string[];
  lastLog: () => Record<string, unknown>;
  config: GuideFinderConfig;
  store: CounterStore;
  setClock(ms: number): void;
  /** The model of every config the handler asked a provider for, in order. */
  models: string[];
}

export interface HarnessOptions {
  store?: CounterStore; provider?: Provider; catalog?: CatalogSearch; directory?: DirectoryAdapter; scoped?: ScopedSource;
  /** Patch 54: published review text. */
  reviews?: ReviewSource;
  /** Chooses the provider from the config the handler passes (so a test can see which model was asked for). */
  providerFor?: (config: GuideFinderConfig) => Provider;
  /** Trip requests: the listings whose owner accepts them, as "J:sourceId". */
  accepting?: () => Promise<ReadonlySet<string>>;
  /** Saved conversations. */
  conversations?: { save(id: string, path: string | undefined, turn: SavedTurn): Promise<void> };
  newId?: () => string;
}

export function harness(env: Env = ASSISTANT, script: MockScript = 'default', options: HarnessOptions = {}): Harness {
  const catalog = options.catalog ?? getCatalog();
  const config = readConfig(env);
  let clock = Date.UTC(2026, 11, 6, 12, 0, 0);
  const now = () => clock;
  const mock = new MockProvider(catalog, script);
  const store = options.store ?? new MemoryCounterStore(now);
  const logs: string[] = [];
  let requests = 0;
  const models: string[] = [];
  const handler = createHandler({
    config: () => config,
    catalog,
    directory: options.directory ?? new StubDirectoryAdapter(),
    ...(options.scoped ? { scoped: options.scoped } : {}),
    ...(options.reviews ? { reviews: options.reviews } : {}),
    limiter: (settings) => new Limiter(store, settings, now),
    provider: (current) => { requests += 1; models.push(current.model); return options.providerFor?.(current) ?? options.provider ?? mock; },
    ...(options.accepting ? { accepting: options.accepting } : {}),
    ...(options.conversations ? { conversations: options.conversations } : {}),
    ...(options.newId ? { newId: options.newId } : {}),
    log: (line) => logs.push(line),
    now,
  });
  return {
    provider: mock,
    providerRequests: () => requests,
    models,
    logs,
    lastLog: () => JSON.parse(logs.at(-1) ?? '{}') as Record<string, unknown>,
    config,
    store,
    setClock(ms: number) { clock = ms; },
    async ask(question, { ip = '203.0.113.7', history, headers = {}, conversation, path } = {}) {
      const response = await handler(new Request('https://rateyourguide.test/api/guide-finder', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': ip, ...headers },
        body: JSON.stringify({ question, ...(history === undefined ? {} : { history }), ...(conversation === undefined ? {} : { conversation }), ...(path ? { context: { path } } : {}) }),
      }));
      return readReply(response);
    },
  };
}

export async function readReply(response: Response): Promise<Reply> {
  const body = await response.text();
  const reply: Reply = { status: response.status, mode: undefined, notice: undefined, text: '', cards: [], total: 0, links: [], speciesShown: false, searchLink: undefined, followups: [], reset: false, events: [], body };
  if (!(response.headers.get('content-type') ?? '').includes('ndjson')) return reply;
  for (const line of body.split('\n')) {
    if (!line.trim()) continue;
    const event = JSON.parse(line) as Record<string, unknown>;
    reply.events.push(event);
    if (event.type === 'meta') { reply.mode = event.mode as string; reply.notice = event.notice as string | undefined; }
    if (event.type === 'text') reply.text += event.delta as string;
    if (event.type === 'reset') { reply.text = ''; reply.cards = []; reply.reset = true; reply.mode = event.mode as string; reply.notice = event.notice as string; }
    if (event.type === 'extras') { reply.searchLink = event.searchLink as FinderLink | undefined; reply.followups = event.followups as Reply['followups']; }
    if (event.type === 'cards') {
      reply.cards = event.cards as CitedCard[];
      reply.total = event.total as number;
      reply.links = event.links as FinderLink[];
      reply.speciesShown = event.speciesShown as boolean;
    }
  }
  return reply;
}

/** Everything a card shows about where it is. */
export const whereText = (card: CitedCard): string => `${card.region.title} ${card.locations.map((location) => location.value).join(' ')}`;
