// Patch 54: the guide cards under an ask-anything answer on /search. They are the normal /search cards (ScopedRecord), so a
// question shows the same cards a search does: first the guides the answer names (the guides quoted from reviews, then the
// listings the engine matched), then the ordinary search for the place and fish the question names, without the describing
// words (which no listing field holds). Scope: a state the question names, else the state page it came from, else the region
// the question's place is in; the whole country only when the question asks for it.
import type { Scope, ScopedQuery, ScopedRecord, ScopedResult } from '../scoped-search/core';
import { ALL_US, PAGE_SIZE, singleStateName } from '../scoped-search/core';
import { ASKS_NATIONAL, profileHrefOf } from '../guide-finder/reviews';
import type { Card, FinderResult } from '../guide-finder/types';

/** Patch 56: what the page knows beyond the question's own reading. */
export interface AskScopeHints {
  /** The state of the town or water the question names (lib/ask-anything/place-state.ts), as a scope. */
  placeScope?: Scope;
  /** A conditions answer's guide search (the water's state and name): listed as is. */
  guides?: ScopedQuery;
}

/** The plain search shown under the answer: the place and fish of the question, no search words. */
export function askFallbackQuery(read: ScopedQuery, pageScope: Scope, question: string, hints: AskScopeHints = {}): ScopedQuery {
  if (hints.guides) return hints.guides;
  // A state the question names wins; then the state of a town or water it names (patch 56: "Tillamook" -> Oregon, not the Pacific
  // Northwest); a region read from a town otherwise narrows to the state page it was asked on.
  const scope = ASKS_NATIONAL.test(question) ? ALL_US : singleStateName(read.scope) ? read.scope : hints.placeScope && singleStateName(hints.placeScope) ? hints.placeScope
    : pageScope.kind !== 'all' ? pageScope : read.scope;
  return { scope, species: read.species, water: read.water, q: '', page: 1 };
}

/** The profile page of an answer card (a national profile or an Oregon / Washington directory profile). */
const profileOf = (card: Card): string | undefined => profileHrefOf(card);

export function askResults(answer: FinderResult, read: ScopedQuery, pageScope: Scope, question: string, run: (query: ScopedQuery) => ScopedResult, records: readonly ScopedRecord[] = [], hints: AskScopeHints = {}): ScopedResult {
  const fallback = run(askFallbackQuery(read, pageScope, question, hints));
  const index = new Map<string, ScopedRecord>();
  for (const record of records) index.set(record.href, record);
  const named: ScopedRecord[] = [];
  for (const card of answer.cards) {
    const href = profileOf(card);
    const record = href ? index.get(href) ?? fallback.rows.find((row) => row.href === href) : undefined;
    if (record && !named.some((known) => known.id === record.id)) named.push(record);
  }
  if (answer.operatorMatched) {
    return { ...fallback, rows:named, ids:named.map(r=>r.id), total:named.length, pages:1, page:1, places:[], speciesChoices:[], waterChoices:[], recovery:[] };
  }
  const rows = [...named, ...fallback.rows.filter((row) => !named.some((known) => known.id === row.id))].slice(0, PAGE_SIZE);
  const extra = named.filter((record) => !fallback.ids.includes(record.id)).length;
  return { ...fallback, rows, total: fallback.total + extra, ids: [...named.map((record) => record.id), ...fallback.ids.filter((id) => !named.some((known) => known.id === id))] };
}

