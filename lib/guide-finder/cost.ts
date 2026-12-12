// Price table and the one-line cost log.
//
// Prices are USD per million tokens, copied from the providers' published
// price lists on the date shown. They are not fetched at runtime: re-check
// them (COSTS.md lists the sources) whenever the model env var changes.
export interface Usage {
  /** Input tokens billed at the full input rate (not read from or written to a cache). */
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  /** Output tokens, including any reasoning / thinking tokens the provider bills as output. */
  outputTokens: number;
}

export interface ModelPrice {
  input: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
  source: string;
  retrieved: string;
}

const ANTHROPIC_SOURCE = 'https://platform.claude.com/docs/en/about-claude/pricing';
const OPENAI_SOURCE = 'https://developers.openai.com/api/docs/pricing';
const RETRIEVED = '2026-12-07';

export const PRICES: Readonly<Record<string, ModelPrice>> = {
  // Anthropic, re-checked against the pricing page on 2026-12-07. cacheWrite is the 5-minute write rate (1.25x input), cacheRead the hit rate
  // (0.1x on Haiku 5.5, 0.05x on Sonnet 5.5 and Opus 5.5). Haiku 5.5 rates are for prompts up to 100,000 tokens (ours are under 12,000);
  // a prompt over 100,000 tokens is billed at $0.50 / $2.50 per MTok, which no request here can reach (the history and tool results are capped).
  'claude-haiku-5-5': { input: 0.10, cacheRead: 0.01, cacheWrite: 0.125, output: 0.50, source: ANTHROPIC_SOURCE, retrieved: RETRIEVED },
  'claude-sonnet-5-5': { input: 2.00, cacheRead: 0.10, cacheWrite: 2.50, output: 10.00, source: ANTHROPIC_SOURCE, retrieved: RETRIEVED },
  'claude-opus-5-5': { input: 4.00, cacheRead: 0.20, cacheWrite: 5.00, output: 20.00, source: ANTHROPIC_SOURCE, retrieved: RETRIEVED },
  // OpenAI, standard tier, short context (<= 272K input tokens). cacheWrite is the 30-minute write rate.
  'gpt-6-luna': { input: 0.10, cacheRead: 0.01, cacheWrite: 0.125, output: 0.50, source: OPENAI_SOURCE, retrieved: RETRIEVED },
  'gpt-6.1-terra': { input: 1.00, cacheRead: 0.05, cacheWrite: 1.25, output: 5.00, source: OPENAI_SOURCE, retrieved: RETRIEVED },
  'gpt-6.2-sol': { input: 2.00, cacheRead: 0.10, cacheWrite: 2.50, output: 10.00, source: OPENAI_SOURCE, retrieved: RETRIEVED },
};

export const ZERO_USAGE: Usage = { inputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0 };

export function addUsage(a: Usage, b: Usage): Usage {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
    cacheWriteTokens: a.cacheWriteTokens + b.cacheWriteTokens,
    outputTokens: a.outputTokens + b.outputTokens,
  };
}

export function costUsd(usage: Usage, price: ModelPrice): number {
  return (usage.inputTokens * price.input + usage.cacheReadTokens * price.cacheRead + usage.cacheWriteTokens * price.cacheWrite + usage.outputTokens * price.output) / 1_000_000;
}

/**
 * Estimated cost of a request. A model missing from the table is charged at
 * the most expensive rates in it, so an unpriced model exhausts the daily
 * budget sooner instead of running unmetered.
 */
export function estimateCost(model: string, usage: Usage): { usd: number; priced: boolean } {
  const known = PRICES[model];
  if (known) return { usd: costUsd(usage, known), priced: true };
  const worst = Object.values(PRICES).reduce((a, b) => (b.output > a.output ? b : a));
  return { usd: costUsd(usage, worst), priced: false };
}

/**
 * Upper bound on what one request can cost at the configured caps. The limiter
 * reserves this against the daily budget before the first model call and
 * settles to the measured figure afterwards, so concurrent serverless
 * instances cannot overshoot the budget by more than nothing.
 *
 * Input per model call is reserved at 15,000 tokens, averaged over the three calls. Measured on
 * the OpenAI evaluation (COSTS-UPDATE.md): the prefix is 4,291 tokens (about 4,600 with the rules
 * added since and the capabilities section at its cap), and the largest single request used
 * 15,132 input tokens over its calls. The worst case at the caps (maximum history, two tool rounds
 * of two full results each) was about 28,800 tokens there. Claude Haiku 5.5 and Sonnet 5.5 use the newer
 * tokenizer, which the docs say produces about 30% more tokens for the same text, so the worst case is
 * about 37,400; 45,000 are reserved (a 20% margin). All of it is charged at the cache-write rate, the
 * most expensive input class. The reservation is settled to the measured usage after each request.
 */
export const RESERVE_INPUT_TOKENS_PER_CALL = 15_000;
export function worstCaseUsd(model: string, caps: { maxToolRounds: number; maxOutputTokens: number }): number {
  const calls = caps.maxToolRounds + 1;
  return estimateCost(model, { inputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: calls * RESERVE_INPUT_TOKENS_PER_CALL, outputTokens: calls * caps.maxOutputTokens }).usd;
}

export interface CostLogEntry {
  mode: 'assistant' | 'search';
  outcome: string;
  provider: string;
  model: string;
  modelCalls: number;
  toolCalls: number;
  usage: Usage;
  cards: number;
  ms: number;
  /** The request used the escalation model. */
  escalated?: boolean;
}

/**
 * One JSON line per request. It holds counts and identifiers of our own
 * configuration only: no question text, no answer text, no IP, no listing names.
 */
export function formatCostLog(entry: CostLogEntry): string {
  const cost = entry.mode === 'assistant' ? estimateCost(entry.model, entry.usage) : { usd: 0, priced: true };
  return JSON.stringify({
    evt: 'guide_finder',
    mode: entry.mode,
    outcome: entry.outcome,
    provider: entry.provider,
    model: entry.model,
    model_calls: entry.modelCalls,
    tool_calls: entry.toolCalls,
    tok_in: entry.usage.inputTokens,
    tok_cache_read: entry.usage.cacheReadTokens,
    tok_cache_write: entry.usage.cacheWriteTokens,
    tok_out: entry.usage.outputTokens,
    est_usd: Number(cost.usd.toFixed(6)),
    priced: cost.priced,
    cards: entry.cards,
    ms: entry.ms,
    ...(entry.escalated ? { escalated: true } : {}),
  });
}
