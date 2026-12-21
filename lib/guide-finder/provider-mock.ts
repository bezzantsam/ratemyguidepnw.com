// Deterministic stand-in "model" for tests and local demos. No key, no network.
// config.ts refuses it in production.
import type { Usage } from './cost';
import { ZERO_USAGE } from './cost';
import type { ModelStep, Provider, ProviderSession, StartRequest, StepOptions } from './provider';
import { ProviderError } from './provider';
import type { CatalogSearch } from './search';
import type { ToolCall, ToolOutcome } from './tools';

export type MockScript =
  /** Answer from the pre-retrieved block; call a search tool only when there is none. */
  | 'default'
  /** Ignore the pre-retrieved block: always plan a search call first (search_directory for Oregon / Washington). */
  | 'tool-first'
  /** Call a tool on every step for as long as tools are allowed. */
  | 'loop'
  /** Emit a URL, a phone number, an email, a price, a species claim and an unknown ref, to exercise the output guard. */
  | 'leak'
  /** Name an operator that was never retrieved and cite refs that do not exist. */
  | 'invent'
  /** Fail like an unreachable provider. */
  | 'error'
  /** Decline like a provider safety refusal. */
  | 'refuse'
  /** Patch 53: ask site_info for the website plans first, then answer, writing a price to exercise the guard. */
  | 'site-tool';

interface RetrievedView { status?: string; message?: string; listings?: { ref?: string; name?: string }[] }

/**
 * A stand-in "model" with no intelligence: it plans with the same
 * deterministic query parser as the plain-search fallback and writes a
 * templated answer from whatever rows came back. It exists so the whole
 * pipeline (tool loop, caps, guard, streaming, limits, logging) can be run and
 * tested without a key. It says nothing about how a real model will behave.
 */
export class MockProvider implements Provider {
  readonly name = 'mock';
  readonly model = 'mock-deterministic';
  /** Number of model calls made across all sessions (for tests). */
  calls = 0;

  constructor(private readonly catalog: CatalogSearch, private readonly script: MockScript = 'default') {}

  start(request: StartRequest): ProviderSession {
    const script = this.script;
    const catalog = this.catalog;
    const count = () => { this.calls += 1; };
    let latest: string | undefined = script === 'tool-first' ? undefined : request.retrieved;
    let step = 0;
    let siteFetched = false;
    const promptChars = request.system.length + JSON.stringify(request.tools).length + request.question.length + (request.retrieved?.length ?? 0);

    const emit = (text: string, onText: (delta: string) => void): void => {
      for (let at = 0; at < text.length; at += 11) onText(text.slice(at, at + 11));
    };
    const usage = (outputChars: number): Usage => ({ ...ZERO_USAGE, inputTokens: Math.ceil((promptChars + (latest?.length ?? 0)) / 4), outputTokens: Math.ceil(outputChars / 4) });
    const plan = (): ToolCall => {
      const args = catalog.parseQuery(request.question);
      const noQuery = !args.state && !args.text;
      if (noQuery) return { id: `mock_call_${step}`, name: 'list_coverage', input: { state: null } };
      if (args.state === 'Oregon' || args.state === 'Washington') {
        return {
          id: `mock_call_${step}`, name: 'search_directory',
          input: { text: args.text ?? null, state: args.state, species: null, water: null, port: null, method: null, area: null, month: null, first_timers: null, more: null, limit: 5 },
        };
      }
      // The same split the deterministic search makes: fish words go to `species`, the rest is the place.
      const named = catalog.extract(args.text ?? '');
      return {
        id: `mock_call_${step}`, name: 'search_listings',
        input: {
          state: args.state ?? null, place: named.rest || null, name: null,
          species: named.species.map((term) => term.asked).join(' ') || null,
          water_type: named.waterTypes.map((term) => term.asked).join(' ') || null,
          source_kind: args.sourceKind ?? null, location_kind: args.locationKind ?? null, limit: 5,
        },
      };
    };
    const answer = (): string => {
      // Patch 53: site facts attached or fetched: point at the box the site shows, as the prompt asks.
      if (request.blocks?.site || siteFetched) return 'Rate Your Guide’s own pages answer this. The details are in the box below.';
      let view: RetrievedView = {};
      try { view = latest ? (JSON.parse(latest) as RetrievedView) : {}; } catch { view = {}; }
      const listings = (view.listings ?? []).filter((row) => row.ref && row.name).slice(0, 5);
      const lead = view.message ?? 'I can only answer from the published listings.';
      if (listings.length === 0) return `${lead} I only know the listings published on this site.`;
      // Trip requests: follow the <trip_request> block the way the prompt asks (point at the form, ask for what is missing).
      let trip: { listings_that_accept_trip_requests?: string[]; trip_details_missing?: string[] } = {};
      try { trip = request.blocks?.trip ? JSON.parse(request.blocks.trip) : {}; } catch { trip = {}; }
      const takes = listings.filter((row) => trip.listings_that_accept_trip_requests?.includes(row.ref ?? ''));
      const tripLine = takes.length > 0
        ? `\nYou can send ${takes[0]!.name} [${takes[0]!.ref}] a trip request with the form on its card.${trip.trip_details_missing?.length ? ` Still needed: ${trip.trip_details_missing.join(', ')}.` : ' The form is filled in and ready to review.'}`
        : '';
      return `${lead}\n${listings.map((row) => `${row.name} [${row.ref}]`).join('\n')}\nInclusion is not an endorsement; check details with the operator through the card's link.${tripLine}`;
    };

    return {
      async next(options: StepOptions): Promise<ModelStep> {
        if (options.signal?.aborted) throw new ProviderError('aborted', 'request aborted');
        count();
        step += 1;
        if (script === 'error') throw new ProviderError('unavailable', 'mock provider failure');
        if (script === 'refuse') return { text: '', toolCalls: [], usage: usage(0), stop: 'refusal' };
        if (script === 'loop' && options.allowTools) {
          return { text: '', toolCalls: [plan()], usage: usage(60), stop: 'tool_use' };
        }
        if (script === 'leak') {
          const text = 'Call Captain Bob at (305) 555-0142 or 305.555.0143, email bob@example.com, see https://evil.example/book or www.evil.example, trips from $450. This operator specializes in tarpon and is verified for red snapper. Try [L99] and Totally Invented Charters [L1].';
          emit(text, options.onText);
          return { text, toolCalls: [], usage: usage(text.length), stop: 'end' };
        }
        if (script === 'invent') {
          const text = 'Try Phantom Reef Outfitters [L42], Made Up Marine [L77] and Nowhere Charters [L1000]. They are all great.';
          emit(text, options.onText);
          return { text, toolCalls: [], usage: usage(text.length), stop: 'end' };
        }
        if (script === 'site-tool' && !siteFetched && options.allowTools) {
          return { text: '', toolCalls: [{ id: `mock_call_${step}`, name: 'site_info', input: { topic: 'websites' } }], usage: usage(40), stop: 'tool_use' };
        }
        if (script === 'site-tool' && siteFetched) {
          const text = 'The Starter plan is $19 a month; the details are in the box below.';
          emit(text, options.onText);
          return { text, toolCalls: [], usage: usage(text.length), stop: 'end' };
        }
        if (latest === undefined && options.allowTools) {
          return { text: '', toolCalls: [plan()], usage: usage(60), stop: 'tool_use' };
        }
        const text = answer();
        emit(text, options.onText);
        return { text, toolCalls: [], usage: usage(text.length), stop: 'end' };
      },
      addToolResults(results: readonly ToolOutcome[]): void {
        const last = results[results.length - 1];
        if (last?.facts) { siteFetched = true; return; }
        if (last && !last.isError) latest = last.content;
      },
    };
  }
}
