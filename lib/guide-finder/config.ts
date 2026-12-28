// Every knob is an environment variable read on the server, per request.
// Nothing here is exposed to the browser (no NEXT_PUBLIC_ names are written),
// and no key VALUE is read in this file: it only records whether a key is
// present. Each provider reads its own key at call time.
//
// Three switches, in order of reach:
//   GUIDE_FINDER_ENABLED    panel + route exist at all. Default OFF: nothing renders, the route is 404.
//   GUIDE_FINDER_ASSISTANT  model calls allowed. Default OFF: the panel is deterministic search ("search mode").
//   GUIDE_FINDER_KILL       stops model calls whatever else is set. The panel keeps working in search mode.
// A fourth, GUIDE_FINDER_ESCALATE (default OFF), lets clearly multi-step questions use a larger model (escalation.ts).
// GUIDE_FINDER_FISHERY (default OFF) adds agency fishery knowledge and the operator overlay (fishery-knowledge.ts, operator-facts.ts).
export type ProviderName = 'anthropic' | 'openai' | 'mock';

/** Why the next request will be answered by plain search instead of the model, or undefined when the model may be called. */
export type SearchOnlyReason = 'assistant_off' | 'killed' | 'provider' | 'no_key' | 'no_shared_store';

export interface GuideFinderConfig {
  /** Feature flag. Default OFF. */
  enabled: boolean;
  /** GUIDE_FINDER_ASSISTANT. Default OFF. */
  assistantRequested: boolean;
  /** Kill switch. When set, no model call is made regardless of anything else. */
  killed: boolean;
  /** Set when the model must not be called. */
  searchOnly: SearchOnlyReason | undefined;
  provider: ProviderName;
  model: string;
  /** Hard cap on output tokens per model call (thinking included). */
  maxOutputTokens: number;
  /** Hard cap on rounds in which the model may call tools. Model calls per request <= this + 1. */
  maxToolRounds: number;
  /** Tool calls executed per round; extra calls get an error result. */
  maxToolCallsPerRound: number;
  ipPerMinute: number;
  ipDaily: number;
  globalDaily: number;
  /** Estimated spend after which the assistant falls back to plain search until the UTC day rolls over. */
  dailyBudgetUsd: number;
  /** Estimated spend after which the assistant falls back to plain search until the next UTC month. Enforced from token usage, server side. */
  monthlyBudgetUsd: number;
  /** GUIDE_FINDER_ESCALATE: clearly multi-step questions may use `escalationModel`. Default OFF. */
  escalate: boolean;
  escalationModel: string;
  /** Most escalated questions per UTC day, across all visitors. */
  escalateDaily: number;
  /** Secret mixed into the per-day IP hash. */
  ipSalt: string;
  /** Run the deterministic search before the first model call and attach the rows. */
  preRetrieve: boolean;
  /** Reasoning effort passed to the provider. */
  effort: 'none' | 'low' | 'medium';
  /** Which counter store backs the limits. */
  counterStore: 'supabase' | 'memory';
}

export const DEFAULT_MODEL: Readonly<Record<ProviderName, string>> = {
  anthropic: 'claude-haiku-5-5',
  openai: 'gpt-6-luna',
  mock: 'mock-deterministic',
};

// Ceilings that env vars cannot raise. A typo in Vercel should not be able to remove a cap.
export const CEILING = { maxOutputTokens: 1024, maxToolRounds: 3, maxToolCallsPerRound: 3, ipPerMinute: 60, ipDaily: 200, globalDaily: 20000, dailyBudgetUsd: 25, monthlyBudgetUsd: 500, escalateDaily: 500 } as const;
/** Model used for escalation when GUIDE_FINDER_ESCALATION_MODEL is not set (Anthropic only; checked against the price table). */
export const DEFAULT_ESCALATION_MODEL = 'claude-sonnet-5-5';

const truthy = (value: string | undefined): boolean => /^(1|true|on|yes)$/i.test((value ?? '').trim());
const present = (value: string | undefined): boolean => (value ?? '').trim().length > 0;

function bounded(value: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = Number(value);
  if (value === undefined || value.trim() === '' || !Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
}

export type Env = Readonly<Record<string, string | undefined>>;

/** The only question the page and the route ask before doing anything else. */
export function guideFinderEnabled(env: Env): boolean {
  return truthy(env.GUIDE_FINDER_ENABLED);
}

/** Names only. The Supabase URL may already exist under its public name; the service-role key is server only. */
export function supabaseConfigured(env: Env): boolean {
  return (present(env.SUPABASE_URL) || present(env.NEXT_PUBLIC_SUPABASE_URL)) && (present(env.SUPABASE_SERVICE_ROLE_KEY) || present(env.SUPABASE_SECRET_KEY));
}

export function readConfig(env: Env): GuideFinderConfig {
  const requested = (env.GUIDE_FINDER_PROVIDER ?? 'anthropic').trim().toLowerCase();
  const production = env.NODE_ENV === 'production' || env.VERCEL_ENV === 'production';
  // The mock is for tests and local demos; in production an unknown or mock provider means "no model".
  const provider: ProviderName | undefined =
    requested === 'anthropic' || requested === 'openai' ? requested : requested === 'mock' && !production ? 'mock' : undefined;
  const effort = (env.GUIDE_FINDER_EFFORT ?? 'low').trim().toLowerCase();

  const storeChoice = (env.GUIDE_FINDER_COUNTER_STORE ?? '').trim().toLowerCase();
  const counterStore: 'supabase' | 'memory' =
    storeChoice === 'memory' ? 'memory' : storeChoice === 'supabase' || supabaseConfigured(env) ? 'supabase' : 'memory';
  // On Vercel each function instance has its own memory, so in-memory limits and budget are not real limits there.
  const memoryIsUnsafe = present(env.VERCEL) && counterStore === 'memory' && !truthy(env.GUIDE_FINDER_ALLOW_MEMORY_LIMITS);

  const enabled = guideFinderEnabled(env);
  const assistantRequested = truthy(env.GUIDE_FINDER_ASSISTANT);
  const killed = truthy(env.GUIDE_FINDER_KILL);
  const hasKey = provider === 'anthropic' ? present(env.ANTHROPIC_API_KEY) : provider === 'openai' ? present(env.OPENAI_API_KEY) : provider === 'mock';
  const searchOnly: SearchOnlyReason | undefined =
    killed ? 'killed'
      : !assistantRequested ? 'assistant_off'
        : provider === undefined ? 'provider'
          : !hasKey ? 'no_key'
            : memoryIsUnsafe ? 'no_shared_store'
              : undefined;

  return {
    enabled,
    assistantRequested,
    killed,
    searchOnly,
    provider: provider ?? 'mock',
    model: (env.GUIDE_FINDER_MODEL ?? '').trim() || DEFAULT_MODEL[provider ?? 'mock'],
    maxOutputTokens: Math.floor(bounded(env.GUIDE_FINDER_MAX_OUTPUT_TOKENS, 800, 200, CEILING.maxOutputTokens)),
    maxToolRounds: Math.floor(bounded(env.GUIDE_FINDER_MAX_TOOL_ROUNDS, 2, 0, CEILING.maxToolRounds)),
    maxToolCallsPerRound: Math.floor(bounded(env.GUIDE_FINDER_MAX_TOOL_CALLS, 2, 1, CEILING.maxToolCallsPerRound)),
    ipPerMinute: Math.floor(bounded(env.GUIDE_FINDER_IP_PER_MINUTE, 6, 1, CEILING.ipPerMinute)),
    ipDaily: Math.floor(bounded(env.GUIDE_FINDER_IP_DAILY, 20, 1, CEILING.ipDaily)),
    globalDaily: Math.floor(bounded(env.GUIDE_FINDER_GLOBAL_DAILY, 500, 1, CEILING.globalDaily)),
    dailyBudgetUsd: bounded(env.GUIDE_FINDER_DAILY_BUDGET_USD, 1, 0, CEILING.dailyBudgetUsd),
    monthlyBudgetUsd: bounded(env.GUIDE_FINDER_MONTHLY_BUDGET_USD, 15, 0, CEILING.monthlyBudgetUsd),
    // Escalation only exists on the Anthropic provider and only to a model that is in the price table, so its spend is metered at its own rates.
    escalate: truthy(env.GUIDE_FINDER_ESCALATE) && provider === 'anthropic',
    escalationModel: (env.GUIDE_FINDER_ESCALATION_MODEL ?? '').trim() || DEFAULT_ESCALATION_MODEL,
    escalateDaily: Math.floor(bounded(env.GUIDE_FINDER_ESCALATE_DAILY, 25, 0, CEILING.escalateDaily)),
    ipSalt: env.GUIDE_FINDER_IP_SALT ?? '',
    preRetrieve: env.GUIDE_FINDER_PRERETRIEVE === undefined ? true : truthy(env.GUIDE_FINDER_PRERETRIEVE),
    effort: effort === 'none' || effort === 'medium' ? effort : 'low',
    counterStore,
  };
}

/**
 * Patch 53: the floating "Ask" launcher (components/GuideFinderLauncherMount.tsx) is shown only when a visitor would get
 * the assistant: the flag on and nothing forcing plain search (assistant switched on, a provider key present, not killed,
 * a shared counter store on Vercel). Budget and quota limits are per request and stay with the route, which falls back to
 * plain search. Like every flag here this is read on the server; a statically rendered page reads it at build time.
 */
export function helpBotAvailable(env: Env): boolean {
  return guideFinderEnabled(env) && readConfig(env).searchOnly === undefined;
}

export function homeConciergeAvailable(env: Env): boolean {
  return env.RYG_HOME_CHAT === 'true' && helpBotAvailable(env);
}
