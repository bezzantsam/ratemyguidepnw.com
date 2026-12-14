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
  /** Share of the daily budget that failed-after-accepted calls (usage never reported) may hold as unknown spend. Default 0.1. */
  unknownSpendFraction?: number;
}

export type LimitDecision =
  | { allowed: true }
  /** burst: reject the request outright. The others: serve plain search instead of the assistant. */
  | { allowed: false; reason: 'burst' | 'ip_daily' | 'global_daily' | 'budget' | 'monthly_budget' };

export interface SpendReservation {
  readonly day: string;
  readonly usd: number;
}

type AssistantDecision = { allowed: true; reservation: SpendReservation } | Extract<LimitDecision, { allowed: false }>;

const DAY = 86_400;

export class Limiter {
  constructor(private readonly store: CounterStore, private readonly settings: LimitSettings, private readonly now: () => number = Date.now) {}

  get storeKind(): string { return this.store.kind; }

  private day(time = this.now()): string { return new Date(time).toISOString().slice(0, 10); }
  private monthKey(day: string): string { return `gf:usdm:${day.slice(0, 7)}`; }

  /**
   * The IP is never stored or logged. Counters are keyed by a salted hash
   * that changes every UTC day, so yesterday's keys cannot be linked to today's.
   */
  private ipKey(ip: string, day: string): string {
    return createHash('sha256').update(`${this.settings.ipSalt}|${day}|${ip}`).digest('hex').slice(0, 32);
  }

  /** Burst control. Applies to every request, including plain search. */
  async checkBurst(ip: string): Promise<LimitDecision> {
    const time = this.now();
    const minute = Math.floor(time / 60_000);
    const count = await this.store.add(`gf:m:${this.ipKey(ip, this.day(time))}:${minute}`, 1, 120);
    return count > this.settings.ipPerMinute ? { allowed: false, reason: 'burst' } : { allowed: true };
  }

  /** Both possible models belong to the same request and UTC admission window. */
  async checkAssistant(ip: string, reserveUsd: number, fallbackUsd?: number): Promise<AssistantDecision> {
    const day = this.day();
    if (this.settings.dailyBudgetUsd <= 0 || (this.settings.monthlyBudgetUsd !== undefined && this.settings.monthlyBudgetUsd <= 0)) {
      return { allowed: false, reason: 'budget' };
    }
    // Unknown spend (calls the provider accepted and then lost, usage never reported) is bounded; once the bound is reached the assistant closes for the day.
    if ((await this.store.add(`gf:unk:${day}`, 0, 2 * DAY)) >= this.unknownBound()) return { allowed: false, reason: 'budget' };
    const perIp = await this.store.add(`gf:d:${this.ipKey(ip, day)}`, 1, 2 * DAY);
    if (perIp > this.settings.ipDaily) return { allowed: false, reason: 'ip_daily' };
    const global = await this.store.add(`gf:g:${day}`, 1, 2 * DAY);
    if (global > this.settings.globalDaily) return { allowed: false, reason: 'global_daily' };

    const preferred = await this.reserve(day, Math.max(0, reserveUsd));
    if (preferred.allowed || fallbackUsd === undefined || fallbackUsd >= reserveUsd) return preferred;
    return this.reserve(day, Math.max(0, fallbackUsd));
  }

  private async reserve(day: string, usd: number): Promise<AssistantDecision> {
    const dayKey = `gf:usd:${day}`;
    const monthKey = this.monthKey(day);
    const spent = await this.store.add(dayKey, usd, 2 * DAY);
    let month: number;
    try {
      month = await this.store.add(monthKey, usd, 40 * DAY);
    } catch (error) {
      // The daily write succeeded. A missing monthly acknowledgement is ambiguous.
      if (usd > 0) await this.store.add(dayKey, -usd, 2 * DAY);
      throw error;
    }
    const reason = this.settings.monthlyBudgetUsd !== undefined && month > this.settings.monthlyBudgetUsd
      ? 'monthly_budget' : spent > this.settings.dailyBudgetUsd ? 'budget' : undefined;
    if (!reason) return { allowed: true, reservation: { day, usd } };
    if (usd > 0) {
      await Promise.all([this.store.add(dayKey, -usd, 2 * DAY), this.store.add(monthKey, -usd, 40 * DAY)]);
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

  private unknownBound(): number { return this.settings.dailyBudgetUsd * (this.settings.unknownSpendFraction ?? 0.1); }

  /**
   * A request failed after the provider accepted it, without reporting usage. Keep up to `usd` of its reservation as unknown spend,
   * within the day's bound; returns how much was kept and whether the bound cut it short.
   */
  async holdUnknown(reservation: SpendReservation, usd: number): Promise<{ granted: number; boundHit: boolean }> {
    const want = Math.max(0, usd);
    if (want === 0) return { granted: 0, boundHit: false };
    const key = `gf:unk:${reservation.day}`;
    const total = await this.store.add(key, want, 2 * DAY);
    const room = Math.max(0, this.unknownBound() - (total - want));
    const granted = Math.min(want, room);
    if (granted < want) await this.store.add(key, granted - want, 2 * DAY);
    return { granted, boundHit: total >= this.unknownBound() };
  }

  /** Replace a reservation with what the request actually cost (estimated from token usage). */
  async settle(reservation: SpendReservation, actualUsd: number): Promise<void> {
    const correction = Math.max(0, actualUsd) - reservation.usd;
    if (correction !== 0) {
      await Promise.all([
        this.store.add(`gf:usd:${reservation.day}`, correction, 2 * DAY),
        this.store.add(this.monthKey(reservation.day), correction, 40 * DAY),
      ]);
    }
  }

  /** Estimated spend recorded for the current UTC month, reservations in flight included. */
  async spentThisMonth(): Promise<number> {
    return this.store.add(this.monthKey(this.day()), 0, 40 * DAY);
  }

  /** Estimated spend recorded for the current UTC day, reservations in flight included. */
  async spentToday(): Promise<number> {
    return this.store.add(`gf:usd:${this.day()}`, 0, 2 * DAY);
  }
}
