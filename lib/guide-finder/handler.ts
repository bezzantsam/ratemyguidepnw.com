// The request handler behind app/api/guide-finder/route.ts.
//
// Web-standard Request in, streaming NDJSON Response out (StreamEvent in
// types.ts, one JSON object per line). All dependencies are injected so the
// same code runs under `node --test` with the MockProvider.
//
// Order of decisions:
//   1. Flag off                       -> 404, nothing else runs.
//   2. Validate                       -> 400 / 403 / 413 / 415.
//   3. Per-IP burst limit             -> 429 (applies to plain search too).
//   4. Model allowed?                 -> no: plain search ("search mode"), no model call, no cost.
//      (assistant off, kill switch, no key, no shared counter store, counter store down,
//       per-IP daily quota, global daily quota, daily budget)
//   5. Assistant                      -> on any failure, discard partial text and answer with plain search.
import type { GuideFinderConfig } from './config';
import type { Usage } from './cost';
import { ZERO_USAGE, estimateCost, formatCostLog, worstCaseUsd } from './cost';
import type { PageContext } from './context';
import { resolvePageContext } from './context';
import { escalationCandidate } from './escalation';
import { cleanPagePath } from './page-context';
import type { SiteFact } from './site-knowledge';
import { buildExtras } from './extras';
import type { DirectoryAdapter } from './directory-adapter';
import type { ReviewSource } from './reviews';
import type { ConditionsLookup } from './conditions';
import type { FisheryIndex } from './fishery-knowledge';
import type { ScopedSource } from './scoped';
import { NoAnswerError, runAssistant, searchAnswer, speciesShown } from './engine';
import type { ChatTurn, Provider } from './provider';
import { ProviderError } from './provider';
import type { Limiter } from './rate-limit';
import type { CatalogSearch } from './search';
import type { CitedCard, StreamEvent } from './types';
import { decorateCards, tripDraft, wantsTrip, type TripContext } from './trip';
import { MAX_QUESTION_CHARS } from './types';

export { MAX_QUESTION_CHARS } from './types';
export const MAX_BODY_BYTES = 8_192;
const MAX_HISTORY_TURNS = 6;
const MAX_HISTORY_TURN_CHARS = 800;
const MAX_HISTORY_CHARS = 3_000;

/** Shown only when the assistant is switched on but could not answer this time. Plain search needs no apology. */
export const NOTICE = {
  limit: 'The assistant has reached its limit for today, so this is a search of the published listings.',
  unavailable: 'The assistant is unavailable right now, so this is a search of the published listings.',
} as const;

import { operatorPlan, type OperatorIndex } from './operator-facts';

export interface HandlerDeps {
  operatorFacts?: OperatorIndex;
  /** Read on every request, so an environment change applies without new code. */
  config: () => GuideFinderConfig;
  catalog: CatalogSearch;
  directory: DirectoryAdapter;
  /** Scoped search (patch 12). Absent: regions and species across states are not searched. */
  scoped?: ScopedSource;
  limiter: (config: GuideFinderConfig) => Limiter;
  /** Called only when a model call is about to be made. */
  provider: (config: GuideFinderConfig) => Provider;
  /** Patch 53: the site facts this deployment publishes (site-knowledge.ts), read per request. Absent: no site answers. */
  site?: () => readonly SiteFact[];
  /** Patch 54: published review text to quote from. Absent: answers carry no review passages. */
  reviews?: ReviewSource;
  /** Patch 56: live conditions (lib/conditions). Absent: no conditions answers and no get_conditions data. */
  conditions?: ConditionsLookup;
  /** GUIDE_FINDER_FISHERY: fish and months by water (fishery-knowledge.ts), read per request. Absent: nothing changes. */
  fishery?: () => FisheryIndex | undefined;
  /**
   * Trip requests (migration 69): the listings whose approved owner accepts them, as "J:sourceId". Absent, empty or
   * failing: no card offers a trip request and the assistant is told nothing about them.
   */
  accepting?: () => Promise<ReadonlySet<string>>;
  /**
   * Saves each finished exchange (question, answer text, card names) under a conversation id, for answer-quality review.
   * No IP, cookie or account is passed. Absent: nothing is saved. A failure never affects the answer.
   */
  conversations?: { save(id: string, path: string | undefined, turn: SavedTurn): Promise<void> };
  /** Test seam for the conversation id. */
  newId?: () => string;
  /** Receives the one-line cost log. */
  log: (line: string) => void;
  now?: () => number;
}

/** One saved exchange. `cards` are "<name> (<key>)" of the listings shown. */
export interface SavedTurn { at: string; question: string; answer: string; mode: 'assistant' | 'search'; outcome: string; cards: string[] }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_SAVED_ANSWER_CHARS = 4_000;

const json = (status: number, body: unknown, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers } });

/** What the route answers while the flag is off: indistinguishable from a path that does not exist. */
export const notFound = (): Response => new Response(null, { status: 404, headers: { 'cache-control': 'no-store' } });

/** Collapse control characters and angle brackets so user text cannot close the data tags it is wrapped in. */
export function cleanText(text: string, max: number): string {
  return text.replace(/[\u0000-\u001f\u007f<>]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

function parseHistory(value: unknown): ChatTurn[] {
  if (!Array.isArray(value)) return [];
  const turns: ChatTurn[] = [];
  for (const item of value.slice(-MAX_HISTORY_TURNS)) {
    if (typeof item !== 'object' || item === null) continue;
    const { role, text } = item as { role?: unknown; text?: unknown };
    if ((role !== 'user' && role !== 'assistant') || typeof text !== 'string') continue;
    const cleaned = cleanText(text, MAX_HISTORY_TURN_CHARS);
    if (cleaned) turns.push({ role, text: cleaned });
  }
  while (turns.length > 0 && turns[0]?.role !== 'user') turns.shift();
  while (turns.reduce((sum, turn) => sum + turn.text.length, 0) > MAX_HISTORY_CHARS) {
    turns.splice(0, 2);
    while (turns.length > 0 && turns[0]?.role !== 'user') turns.shift();
  }
  // The new question is a user turn, so history must end on an assistant turn.
  while (turns.length > 0 && turns[turns.length - 1]?.role !== 'assistant') turns.pop();
  return turns;
}

/** On Vercel the platform sets these headers itself; a client cannot choose the value of the first two. */
export function clientIp(headers: Pick<Headers, 'get'>): string {
  const forwarded = headers.get('x-vercel-forwarded-for') ?? headers.get('x-real-ip') ?? headers.get('x-forwarded-for');
  return forwarded?.split(',')[0]?.trim() || 'unknown';
}

function sameOrigin(request: Request): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return true; // non-browser clients send none; the limits below still apply
  try {
    const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host') ?? new URL(request.url).host;
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export function createHandler(deps: HandlerDeps): (request: Request) => Promise<Response> {
  const now = deps.now ?? Date.now;

  return async function POST(request: Request): Promise<Response> {
    const started = now();
    const config = deps.config();
    if (!config.enabled) return notFound();

    if (!sameOrigin(request)) return json(403, { error: 'forbidden' });
    if (!(request.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')) return json(415, { error: 'unsupported_media_type' });

    let raw: string;
    try {
      raw = await request.text();
    } catch {
      return json(400, { error: 'bad_request' });
    }
    if (new TextEncoder().encode(raw).length > MAX_BODY_BYTES) return json(413, { error: 'too_large' });
    let body: { question?: unknown; history?: unknown; context?: unknown; conversation?: unknown };
    try {
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed !== 'object' || parsed === null) throw new Error('not an object');
      body = parsed as { question?: unknown; history?: unknown; context?: unknown; conversation?: unknown };
    } catch {
      return json(400, { error: 'bad_request' });
    }
    if (typeof body.question !== 'string') return json(400, { error: 'bad_request' });
    const question = cleanText(body.question, MAX_QUESTION_CHARS);
    if (question.length < 2) return json(400, { error: 'empty_question' });
    const history = parseHistory(body.history);
    // The id the panel got with its first answer; anything else starts a new conversation.
    const conversationId = deps.conversations ? (typeof body.conversation === 'string' && UUID.test(body.conversation) ? body.conversation.toLowerCase() : (deps.newId ?? (() => crypto.randomUUID()))()) : undefined;
    // Patch 53: optional page context, { path } only. Anything but an object is a malformed request; a path that is not a
    // plain site path is ignored (the question is answered without scope). The state or guide comes from our own records.
    if (body.context !== undefined && (typeof body.context !== 'object' || body.context === null || Array.isArray(body.context))) return json(400, { error: 'bad_request' });
    const pagePath = cleanPagePath((body.context as { path?: unknown } | undefined)?.path);
    const site = deps.site?.() ?? [];
    const fishery = deps.fishery?.();

    const ip = clientIp(request.headers);
    const limiter = deps.limiter(config);

    // Limits fail closed for the model: if the counter store is down, nobody gets a model call.
    // Plain search still answers, because it costs nothing to serve.
    let storeDown = false;
    try {
      const burst = await limiter.checkBurst(ip);
      if (!burst.allowed) return json(429, { error: 'rate_limited' }, { 'retry-after': '60' });
    } catch {
      storeDown = true;
    }

    let mode: 'assistant' | 'search' = 'search';
    let outcome: string;
    let notice: string | undefined;
    let reserved = 0;
    // The model that will answer. Normally config.model; a clearly multi-step question may use the escalation model
    // (flag, per-day quota and its own, higher reservation all apply), and quota exhaustion means "default model", not "no answer".
    let model = config.model;
    let escalated = false;
    if (config.searchOnly) {
      outcome = `search_${config.searchOnly}`;
    } else if (deps.operatorFacts && history.length === 0 && operatorPlan(question,undefined,deps.operatorFacts).specialty) {
      outcome = 'search_operator_facts';
    } else if (storeDown) {
      outcome = 'search_limiter_down';
      notice = NOTICE.unavailable;
    } else {
      try {
        const candidate = escalationCandidate(config, question);
        if (candidate) {
          try {
            if (await limiter.allowEscalation(config.escalateDaily)) { model = candidate; escalated = true; }
          } catch { /* counter store trouble: stay on the default model */ }
        }
        let reserve = worstCaseUsd(model, config);
        let decision = await limiter.checkAssistant(ip, reserve);
        // The larger model's reservation can be refused by the budget when the default model's would fit: try the default model once.
        if (!decision.allowed && escalated && (decision.reason === 'budget' || decision.reason === 'monthly_budget')) {
          model = config.model;
          escalated = false;
          reserve = worstCaseUsd(model, config);
          decision = await limiter.checkAssistant(ip, reserve);
        }
        if (decision.allowed) {
          mode = 'assistant';
          outcome = 'answered';
          reserved = reserve;
        } else {
          outcome = `search_${decision.reason}`;
          notice = NOTICE.limit;
        }
      } catch {
        outcome = 'search_limiter_down';
        notice = NOTICE.unavailable;
      }
    }

    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        let open = true;
        // The answer as the visitor ends up seeing it (a reset discards what came before), for the saved conversation.
        let answerText = '';
        let shownCards: CitedCard[] = [];
        const send = (event: StreamEvent): void => {
          if (event.type === 'text') answerText += event.delta;
          else if (event.type === 'reset') answerText = '';
          else if (event.type === 'cards') shownCards = event.cards;
          if (!open) return;
          try {
            controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
          } catch {
            open = false; // the client went away
          }
        };
        let usage: Usage = ZERO_USAGE;
        let modelCalls = 0;
        let toolCalls = 0;
        let cardCount = 0;
        let providerName = 'none';
        let loggedModel = 'none';

        // Patch 53: resolved once, inside the stream, so a slow directory read never delays the response headers.
        let page: PageContext | undefined;
        if (pagePath) {
          try { page = await resolvePageContext(pagePath, deps.catalog, deps.directory); } catch { page = { path: pagePath }; }
        }
        // Which listings take trip requests. Read once per request; any trouble means "none".
        let trip: TripContext | undefined;
        if (deps.accepting) {
          try { const accepting = await deps.accepting(); if (accepting.size > 0) trip = { accepting }; } catch { trip = undefined; }
        }
        // Cards leave with their "why this listing" lines and, where the owner opted in, the trip request ids.
        const sendCards = (cards: CitedCard[], total: number, links: Extract<StreamEvent, { type: 'cards' }>['links'], shown: boolean): void => {
          const decorated = decorateCards(cards, question, history, deps.catalog, trip);
          send({ type: 'cards', cards: decorated, total, links, speciesShown: shown });
          const refs = decorated.filter((card) => card.tripRequest).map((card) => card.ref);
          if (refs.length > 0) send({ type: 'trip', refs, draft: tripDraft(question, history, deps.catalog), open: wantsTrip(question, history) });
        };
        const answerOptions = {
          ...(trip ? { trip } : {}), ...(deps.operatorFacts ? { operatorFacts:deps.operatorFacts } : {}), ...(page ? { context: page } : {}), ...(site.length > 0 ? { site } : {}), ...(deps.reviews ? { reviews: deps.reviews } : {}), ...(deps.conditions ? { conditions: deps.conditions } : {}), ...(fishery ? { fishery } : {}) };
        let siteAnswer = false;
        const runSearch = async (): Promise<void> => {
          const answer = await searchAnswer(deps.catalog, deps.directory, question, undefined, deps.scoped, answerOptions);
          cardCount = answer.cards.length;
          siteAnswer = Boolean(answer.facts?.length);
          send({ type: 'text', delta: answer.text });
          if (answer.facts?.length) send({ type: 'site', facts: answer.facts });
          if (answer.quotes?.length || answer.quotesNote) send({ type: 'quotes', quotes: answer.quotes ?? [], ...(answer.quotesNote ? { note: answer.quotesNote } : {}) });
          sendCards(answer.cards, answer.total, answer.links, answer.speciesShown);
        };
        // The /search view of the same question and checked follow-up chips: built by the site from the scoped search, after the cards, in both modes.
        const sendExtras = async (): Promise<void> => {
          // A question about the site gets no listing search link or listing follow-ups.
          if (siteAnswer) { send({ type: 'extras', followups: [] }); return; }
          const extras = await buildExtras(question, deps.scoped);
          send({ type: 'extras', ...(extras.searchLink ? { searchLink: extras.searchLink } : {}), followups: extras.followups });
        };

        try {
          if (mode === 'assistant') {
            send({ type: 'meta', mode: 'assistant', ...(conversationId ? { conversation: conversationId } : {}) });
            try {
              const provider = deps.provider(escalated ? { ...config, model } : config);
              providerName = provider.name;
              loggedModel = provider.model;
              const run = await runAssistant({
                provider, catalog: deps.catalog, directory: deps.directory, ...(deps.scoped ? { scoped: deps.scoped } : {}), ...answerOptions, config, question, history,
                onText: (delta) => send({ type: 'text', delta }),
                signal: request.signal,
              });
              ({ usage, modelCalls, toolCalls } = run);
              cardCount = run.cards.length;
              siteAnswer = run.facts.length > 0 && run.cards.length === 0;
              if (run.facts.length > 0) send({ type: 'site', facts: run.facts });
              if (run.quotes.length > 0) send({ type: 'quotes', quotes: run.quotes });
              sendCards(run.cards, run.cards.length, run.links, speciesShown(run.cards));
              await sendExtras();
            } catch (error) {
              if (error instanceof NoAnswerError) {
                ({ usage, modelCalls, toolCalls } = error);
                outcome = `fallback_${error.reason}`;
              } else if (error instanceof ProviderError) {
                outcome = `fallback_${error.kind}`;
              } else {
                outcome = 'fallback_error';
              }
              mode = 'search';
              if (outcome !== 'fallback_aborted') {
                send({ type: 'reset', mode: 'search', notice: NOTICE.unavailable });
                await runSearch();
                await sendExtras();
              }
            }
          } else {
            send({ type: 'meta', mode: 'search', ...(notice ? { notice } : {}), ...(conversationId ? { conversation: conversationId } : {}) });
            try {
              await runSearch();
              await sendExtras();
            } catch {
              outcome = 'error';
              send({ type: 'reset', mode: 'search', notice: 'Guide search is unavailable right now.' });
              send({ type: 'text', delta: 'Please try again, or browse guides by state.' });
            }
          }
          send({ type: 'done' });
        } catch {
          outcome = 'error';
          send({ type: 'done' });
        } finally {
          // Spend is recorded even when the answer was discarded: the tokens were still billed.
          const spent = modelCalls > 0 ? estimateCost(loggedModel === 'none' ? model : loggedModel, usage).usd : 0;
          if (reserved > 0) {
            try {
              await limiter.settle(reserved, spent);
            } catch {
              // The reservation stays in the day's total, which over-counts: the safe side.
            }
          }
          if (deps.conversations && conversationId && outcome !== 'fallback_aborted') {
            const turn: SavedTurn = { at: new Date(now()).toISOString(), question, answer: answerText.slice(0, MAX_SAVED_ANSWER_CHARS), mode: modelCalls > 0 && mode === 'assistant' ? 'assistant' : 'search', outcome, cards: shownCards.slice(0, 8).map((card) => `${card.name} (${card.key})`.slice(0, 200)) };
            // Bounded, and never allowed to disturb the reply the visitor already has.
            try { await Promise.race([deps.conversations.save(conversationId, pagePath, turn), new Promise((resolve) => setTimeout(resolve, 1_500))]); } catch { /* not saved */ }
          }
          deps.log(formatCostLog({ mode: modelCalls > 0 ? 'assistant' : 'search', outcome, provider: providerName, model: loggedModel, modelCalls, toolCalls, usage, cards: cardCount, ms: now() - started, escalated: escalated && modelCalls > 0 }));
          if (open) controller.close();
        }
      },
    });

    return new Response(stream, {
      status: 200,
      headers: { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
    });
  };
}
