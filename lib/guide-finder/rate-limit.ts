// Per-IP and global limits plus a daily spend ceiling, all fixed-window.
//
// The limiter needs one primitive: atomically add to a key and return the new
// total, with an expiry (CounterStore.add). Two stores implement it:
//
//   SupabaseCounterStore (rate-limit-supabase.ts)  one row per key, one SQL function. Shared by
//                                                  every serverless instance. Use this on Vercel.
//   MemoryCounterStore (below)                     correct for one process only: tests, `next dev`,
//                                                  a single long-lived server.
//
// Every window is fixed and named in the key (minute number or UTC day), so two
// instances always agree on which counter a request belongs to and the expiry
// is only garbage collection.
import { createHash } from 'node:crypto';

export interface CounterStore {
  readonly kind: string;
  /** Atomically add `amount` (may be negative or zero) to `key` and return the new total. The key expires `ttlSeconds` after it is first set. */
  add(key: string, amount: number, ttlSeconds: number): Promise<number>;
}

export class MemoryCounterStore implements CounterStore {
  readonly kind = 'memory';
  private readonly entries = new Map<string, { value: number; expires: number }>();
  constructor(private readonly now: () => number = Date.now) {}

  async add(key: string, amount: number, ttlSeconds: number): Promise<number> {
    const time = this.now();
    if (this.entries.size > 50_000) {
      for (const [stored, entry] of this.entries) if (entry.expires <= time) this.entries.delete(stored);
    }
    const current = this.entries.get(key);
    const entry = current && current.expires > time ? current : { value: 0, expires: time + ttlSeconds * 1000 };
    entry.value += amount;
    this.entries.set(key, entry);
    return entry.value;
  }
}

export interface LimitSettings {
  ipPerMinute: number;
  ipDaily: number;
  globalDaily: number;
  dailyBudgetUsd: number;
  /** Spend ceiling for the UTC month. Absent: no monthly ceiling (tests); readConfig always sets it. */
  monthlyBudgetUsd?: number;
  ipSalt: string;
}

export type LimitDecision =
  | { allowed: true }
  /** burst: reject the request outright. The others: serve plain search instead of the assistant. */
  | { allowed: false; reason: 'burst' | 'ip_daily' | 'global_daily' | 'budget' | 'monthly_budget' };

const DAY = 86_400;

export class Limiter {
  constructor(private readonly store: CounterStore, private readonly settings: LimitSettings, private readonly now: () => number = Date.now) {}

  get storeKind(): string { return this.store.kind; }

  private day(): string { return new Date(this.now()).toISOString().slice(0, 10); }
  private monthKey(): string { return `gf:usdm:${new Date(this.now()).toISOString().slice(0, 7)}`; }

  /**
   * The IP is never stored or logged. Counters are keyed by a salted hash
   * that changes every UTC day, so yesterday's keys cannot be linked to today's.
   */
  private ipKey(ip: string): string {
    return createHash('sha256').update(`${this.settings.ipSalt}|${this.day()}|${ip}`).digest('hex').slice(0, 32);
  }

  /** Burst control. Applies to every request, including plain search. */
  async checkBurst(ip: string): Promise<LimitDecision> {
    const minute = Math.floor(this.now() / 60_000);
    const count = await this.store.add(`gf:m:${this.ipKey(ip)}:${minute}`, 1, 120);
    return count > this.settings.ipPerMinute ? { allowed: false, reason: 'burst' } : { allowed: true };
  }

  /**
   * Daily quotas and budget. Call only when a model call is about to be made.
   *
   * It counts one request against the per-IP and global daily quotas and
   * RESERVES `reserveUsd` (the most this request can cost at the caps) against
   * today's budget, all atomically in the store. A request is allowed only if
   * the budget still holds with its reservation included, so N concurrent
   * instances cannot each see "under budget" and overshoot together. Call
   * settle() afterwards with the same reservation and the measured spend.
   */
  async checkAssistant(ip: string, reserveUsd: number): Promise<LimitDecision> {
    const day = this.day();
    const budgetKey = `gf:usd:${day}`;
    const monthKey = this.monthKey();
    const reserve = Math.max(0, reserveUsd);
    if (this.settings.dailyBudgetUsd <= 0 || (this.settings.monthlyBudgetUsd !== undefined && this.settings.monthlyBudgetUsd <= 0)) return { allowed: false, reason: 'budget' };
    // Per-IP first and on its own: a visitor who is over their quota must not consume the shared counters.
    const perIp = await this.store.add(`gf:d:${this.ipKey(ip)}`, 1, 2 * DAY);
    if (perIp > this.settings.ipDaily) return { allowed: false, reason: 'ip_daily' };
    const [spent, month, global] = await Promise.all([
      this.store.add(budgetKey, reserve, 2 * DAY),
      this.store.add(monthKey, reserve, 40 * DAY),
      this.store.add(`gf:g:${day}`, 1, 2 * DAY),
    ]);
    const reason =
      this.settings.monthlyBudgetUsd !== undefined && month > this.settings.monthlyBudgetUsd ? 'monthly_budget'
        : spent > this.settings.dailyBudgetUsd ? 'budget'
          : global > this.settings.globalDaily ? 'global_daily' : undefined;
    if (!reason) return { allowed: true };
    // Denied: hand both reservations back. If a write fails the totals read slightly high, which is the safe side.
    if (reserve > 0) {
      await this.store.add(budgetKey, -reserve, 2 * DAY).catch(() => undefined);
      await this.store.add(monthKey, -reserve, 40 * DAY).catch(() => undefined);
    }
    return { allowed: false, reason };
  }

  /**
   * Escalation to the larger model: at most `escalateDaily` per UTC day across all visitors. Call before checkAssistant;
   * a denial means "answer with the default model", never "no answer".
   */
  async allowEscalation(maxPerDay: number): Promise<boolean> {
    if (maxPerDay <= 0) return false;
    const count = await this.store.add(`gf:esc:${this.day()}`, 1, 2 * DAY);
    return count <= maxPerDay;
  }

  /** Replace a reservation with what the request actually cost (estimated from token usage). */
  async settle(reservedUsd: number, actualUsd: number): Promise<void> {
    const correction = Math.max(0, actualUsd) - Math.max(0, reservedUsd);
    if (correction !== 0) {
      await this.store.add(`gf:usd:${this.day()}`, correction, 2 * DAY);
      await this.store.add(this.monthKey(), correction, 40 * DAY);
    }
  }

  /** Estimated spend recorded for the current UTC month, reservations in flight included. */
  async spentThisMonth(): Promise<number> {
    return this.store.add(this.monthKey(), 0, 40 * DAY);
  }

  /** Estimated spend recorded for the current UTC day, reservations in flight included. */
  async spentToday(): Promise<number> {
    return this.store.add(`gf:usd:${this.day()}`, 0, 2 * DAY);
  }
}
