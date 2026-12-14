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
import type { ScopedSource } from './scoped';
import { NoAnswerError, runAssistant, searchAnswer, speciesShown } from './engine';
import type { ChatTurn, Provider } from './provider';
import { ProviderError } from './provider';
import type { Limiter, SpendReservation } from './rate-limit';
import type { CatalogSearch } from './search';
import type { StreamEvent } from './types';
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
  /** Receives the one-line cost log. */
  log: (line: string) => void;
  now?: () => number;
}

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
    let body: { question?: unknown; history?: unknown; context?: unknown };
    try {
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed !== 'object' || parsed === null) throw new Error('not an object');
      body = parsed as { question?: unknown; history?: unknown; context?: unknown };
    } catch {
      return json(400, { error: 'bad_request' });
    }
    if (typeof body.question !== 'string') return json(400, { error: 'bad_request' });
    const question = cleanText(body.question, MAX_QUESTION_CHARS);
    if (question.length < 2) return json(400, { error: 'empty_question' });
    const history = parseHistory(body.history);
    // Patch 53: optional page context, { path } only. Anything but an object is a malformed request; a path that is not a
    // plain site path is ignored (the question is answered without scope). The state or guide comes from our own records.
    if (body.context !== undefined && (typeof body.context !== 'object' || body.context === null || Array.isArray(body.context))) return json(400, { error: 'bad_request' });
    const pagePath = cleanPagePath((body.context as { path?: unknown } | undefined)?.path);
    const site = deps.site?.() ?? [];

    const ip = clientIp(request.headers);
    const limiter = deps.limiter(config);

    // Limits fail closed for the model: if the counter store is down, nobody gets a model call.
    // Plain search still answers, because it costs nothing to serve.
    let storeDown = false;
    // Burst counters are written only when the assistant could answer: with it off, a request is plain search, costs nothing, and must not grow the shared counter table.
    if (!config.searchOnly) {
      try {
        const burst = await limiter.checkBurst(ip);
        if (!burst.allowed) return json(429, { error: 'rate_limited' }, { 'retry-after': '60' });
      } catch {
        storeDown = true;
      }
    }

    let mode: 'assistant' | 'search' = 'search';
    let outcome: string;
    let notice: string | undefined;
    let reservation: SpendReservation | undefined;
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
        const reserve = worstCaseUsd(model, config);
        const fallback = escalated ? worstCaseUsd(config.model, config) : undefined;
        const decision = await limiter.checkAssistant(ip, reserve, fallback);
        if (decision.allowed) {
          reservation = decision.reservation;
          if (reservation.usd < reserve) {
            model = config.model;
            escalated = false;
          }
          mode = 'assistant';
          outcome = 'answered';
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
        const send = (event: StreamEvent): void => {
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
        // True when a provider call may have been billed without reporting usage (timeout, abort, dropped stream, unexpected error).
        // The reservation is then kept in full instead of refunded, so unmeasured spend can never push the real total past the cap.
        let spendUnknown = false;

        // Patch 53: resolved once, inside the stream, so a slow directory read never delays the response headers.
        let page: PageContext | undefined;
        if (pagePath) {
          try { page = await resolvePageContext(pagePath, deps.catalog, deps.directory); } catch { page = { path: pagePath }; }
        }
        const answerOptions = { ...(deps.operatorFacts ? { operatorFacts:deps.operatorFacts } : {}), ...(page ? { context: page } : {}), ...(site.length > 0 ? { site } : {}), ...(deps.reviews ? { reviews: deps.reviews } : {}), ...(deps.conditions ? { conditions: deps.conditions } : {}) };
        let siteAnswer = false;
        const runSearch = async (): Promise<void> => {
          const answer = await searchAnswer(deps.catalog, deps.directory, question, undefined, deps.scoped, answerOptions);
          cardCount = answer.cards.length;
          siteAnswer = Boolean(answer.facts?.length);
          send({ type: 'text', delta: answer.text });
          if (answer.facts?.length) send({ type: 'site', facts: answer.facts });
          if (answer.quotes?.length || answer.quotesNote) send({ type: 'quotes', quotes: answer.quotes ?? [], ...(answer.quotesNote ? { note: answer.quotesNote } : {}) });
          send({ type: 'cards', cards: answer.cards, total: answer.total, links: answer.links, speciesShown: answer.speciesShown });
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
            send({ type: 'meta', mode: 'assistant' });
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
              send({ type: 'cards', cards: run.cards, total: run.cards.length, links: run.links, speciesShown: speciesShown(run.cards) });
              await sendExtras();
            } catch (error) {
              if (error instanceof NoAnswerError) {
                ({ usage, modelCalls, toolCalls } = error);
                outcome = `fallback_${error.reason}`;
                spendUnknown = error.mayHaveBilled;
              } else if (error instanceof ProviderError) {
                outcome = `fallback_${error.kind}`;
                spendUnknown = error.mayHaveBilled;
              } else {
                outcome = 'fallback_error';
                spendUnknown = true;
              }
              mode = 'search';
              if (outcome !== 'fallback_aborted') {
                send({ type: 'reset', mode: 'search', notice: NOTICE.unavailable });
                await runSearch();
                await sendExtras();
              }
            }
          } else {
            send({ type: 'meta', mode: 'search', ...(notice ? { notice } : {}) });
            await runSearch();
            await sendExtras();
          }
          send({ type: 'done' });
        } catch {
          outcome = 'error';
          send({ type: 'done' });
        } finally {
          // Spend is recorded even when the answer was discarded: the tokens were still billed.
          const measured = modelCalls > 0 ? estimateCost(loggedModel === 'none' ? model : loggedModel, usage).usd : 0;
          if (reservation) {
            try {
              let spent = measured;
              if (spendUnknown && reservation.usd > measured) {
                // Accepted by the provider, then lost: keep the rest of the reservation, but only up to the day's unknown-spend bound.
                const held = await limiter.holdUnknown(reservation, reservation.usd - measured);
                spent = measured + held.granted;
                if (held.boundHit) deps.log(JSON.stringify({ event: 'guide_finder_unknown_spend_bound', day: reservation.day, note: 'assistant closed for the rest of the UTC day' }));
              }
              await limiter.settle(reservation, spent);
            } catch {
              // An uncorrected counter keeps its reservation until the window expires.
            }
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
