// Shared counter store on the Supabase project the site already uses.
//
// One table and one SQL function (supabase/review-candidates/50-guide-finder-counters.sql, reviewed and dry-run on a local
// PostgreSQL, not applied to any Supabase project yet). The function is called through PostgREST with
// plain fetch, so no client library is added. It is called with the
// service-role key, on the server only: the function must NOT be executable by
// the anon or authenticated roles, or any visitor could raise or reset the
// counters.
//
// Any failure throws, and the limiter treats a throwing store as "no model
// call" (fail closed), so an outage degrades the panel to plain search.
import type { Env } from './config';
import type { CounterStore } from './rate-limit';

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<Response>;

export interface SupabaseCounterStoreOptions {
  /** Project URL, for example https://<ref>.supabase.co. Read at call time. */
  url: () => string | undefined;
  /** Service-role (secret) key. Read at call time, never logged. */
  serviceKey: () => string | undefined;
  /** Test seam. Defaults to global fetch. */
  fetch?: FetchLike;
  timeoutMs?: number;
}

export const COUNTER_RPC = 'guide_finder_add';

export class SupabaseCounterStore implements CounterStore {
  readonly kind = 'supabase';
  constructor(private readonly options: SupabaseCounterStoreOptions) {}

  static fromEnv(env: () => Env): SupabaseCounterStore {
    return new SupabaseCounterStore({
      url: () => env().SUPABASE_URL || env().NEXT_PUBLIC_SUPABASE_URL,
      serviceKey: () => env().SUPABASE_SERVICE_ROLE_KEY || env().SUPABASE_SECRET_KEY,
    });
  }

  async add(key: string, amount: number, ttlSeconds: number): Promise<number> {
    const url = this.options.url()?.trim().replace(/\/+$/, '');
    const serviceKey = this.options.serviceKey()?.trim();
    if (!url || !serviceKey) throw new Error('guide finder counter store is not configured');
    const doFetch: FetchLike = this.options.fetch ?? ((target, init) => fetch(target, init));
    let response: Response;
    try {
      response = await doFetch(`${url}/rest/v1/rpc/${COUNTER_RPC}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json', apikey: serviceKey, authorization: `Bearer ${serviceKey}` },
        body: JSON.stringify({ p_key: key, p_amount: amount, p_ttl_seconds: Math.max(1, Math.floor(ttlSeconds)) }),
        signal: AbortSignal.timeout(this.options.timeoutMs ?? 1_500),
      });
    } catch {
      throw new Error('guide finder counter store is unreachable');
    }
    if (!response.ok) throw new Error(`guide finder counter store returned ${response.status}`);
    // A scalar-returning function comes back as a bare JSON number (PostgREST may send numeric as a string).
    const parsed: unknown = await response.json().catch(() => undefined);
    const total = typeof parsed === 'number' ? parsed : typeof parsed === 'string' && parsed.trim() !== '' ? Number(parsed) : Number.NaN;
    if (!Number.isFinite(total)) throw new Error('guide finder counter store returned an unexpected body');
    return total;
  }
}
