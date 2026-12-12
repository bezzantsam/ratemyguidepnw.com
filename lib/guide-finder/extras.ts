// What the site adds under every answer, built by the site and never by a model:
//   * searchLink  the same question as a /search view ("See all 25 steelhead guides in the Pacific Northwest"),
//                 read with the phrase parser /search itself uses (lib/scoped-search/phrase.ts) and offered only
//                 when that search has results;
//   * followups   questions worth asking next. Each is checked before it is offered: the scoped search it would run must have
//                 results, so no chip leads to an empty answer (species, regions and states with 0 results are never offered).
// Both come from the scoped search over the same records as the page, so a link here and the page agree.
import type { ScopedQuery, ScopedResult } from '../scoped-search/core';
import { deepLink, resolveScope, scopedUrl } from '../scoped-search/core';
import type { ScopedSource } from './scoped';
import type { FinderLink } from './types';

export interface Followup {
  /** Chip text: "Chinook salmon (14)". */
  label: string;
  /** The question the chip asks. Plain words the phrase parser reads back to the search it was checked against. */
  question: string;
  /** Guides in the checked search. */
  count: number;
}

export interface Extras { searchLink?: FinderLink; followups: Followup[] }

export const MAX_FOLLOWUPS = 4;
const NO_COVERAGE_NOTE = /^There are no guides in /;
// The phrase parser fixed a spelling ("Marvin" read as "marlin"): a guess about an operator's name must not become a link or a chip.
const SPELLING_GUESS = /^We read /;

const isEmptyQuery = (query: ScopedQuery): boolean => query.scope.kind === 'all' && !query.q && !query.species && !query.water;
const sameSearch = (a: ScopedQuery, b: ScopedQuery): boolean => scopedUrl({ ...a, page: 1 }) === scopedUrl({ ...b, page: 1 });
const fishName = (species: string): string => species.replace(/ \(.*\)$/, '');

/** The words of a follow-up question for a search: "steelhead guides in Oregon near tillamook". */
function questionFor(query: Pick<ScopedQuery, 'scope' | 'species' | 'q'>): string {
  const fish = query.species ? `${fishName(query.species).toLowerCase()} ` : '';
  const where = query.scope.kind === 'all' ? '' : ` in ${query.scope.name}`;
  const near = query.q ? ` near ${query.q}` : '';
  return `${fish}guides${where}${near}`;
}

/** The search link and the checked follow-ups for a question. Never throws: a failure means "no extras". */
export async function buildExtras(question: string, scoped: ScopedSource | undefined): Promise<Extras> {
  const none: Extras = { followups: [] };
  if (!scoped?.interpret) return none;
  try {
    const interpreted = await scoped.interpret(question);
    // A place the listings do not cover at all (another country) has nothing to link to: the answer says so and offers nearest states.
    if (interpreted.note && (NO_COVERAGE_NOTE.test(interpreted.note) || SPELLING_GUESS.test(interpreted.note))) return none;
    const query = interpreted.query;
    if (isEmptyQuery(query)) return none;
    const found = await scoped.run(query);
    if (found.total === 0) return none;
    return { searchLink: deepLink(found.query, found.total), followups: await followupsFor(found, scoped) };
  } catch {
    return none;
  }
}

async function followupsFor(found: ScopedResult, scoped: ScopedSource): Promise<Followup[]> {
  const current = found.query;
  const candidates: Pick<ScopedQuery, 'scope' | 'species' | 'q'>[] = [];
  // Other species that have results here (never the one already chosen, never one with 0).
  for (const choice of found.speciesChoices.filter((entry) => entry.label !== current.species && entry.count > 0).slice(0, 3)) {
    candidates.push({ scope: current.scope, species: choice.label, q: current.q });
  }
  // A step wider: the region of a state, then the whole US.
  if (current.scope.kind === 'state') {
    const region = scoped.geo.stateRegion[current.scope.name];
    const macro = region ? resolveScope(region, scoped.geo) : undefined;
    if (macro) candidates.push({ scope: macro, species: current.species, q: '' });
  } else if (current.scope.kind === 'macro') {
    // A step narrower: the states of the region that have results.
    for (const place of found.places.filter((entry) => entry.count > 0).slice(0, 2)) {
      const state = resolveScope(place.label, scoped.geo);
      if (state) candidates.push({ scope: state, species: current.species, q: '' });
    }
  }
  const out: Followup[] = [];
  const seen = new Set<string>([scopedUrl({ ...current, page: 1 })]);
  for (const candidate of candidates) {
    if (out.length >= MAX_FOLLOWUPS) break;
    const asked = questionFor(candidate);
    // Read the question back exactly as the page would, and keep it only if that search has results.
    const back = await scoped.interpret?.(asked);
    if (!back || isEmptyQuery(back.query) || sameSearch(back.query, current)) continue;
    const key = scopedUrl({ ...back.query, page: 1 });
    if (seen.has(key)) continue;
    const checked = await scoped.run(back.query);
    if (checked.total === 0) continue;
    seen.add(key);
    const noun = back.query.species ? fishName(back.query.species) : back.query.scope.kind === 'all' ? 'All guides' : back.query.scope.name;
    const label = back.query.species && back.query.scope.kind !== 'all' && back.query.scope.name !== current.scope.name ? `${noun} in ${back.query.scope.name}` : noun;
    out.push({ label: `${label} (${checked.total.toLocaleString('en-US')})`, question: asked, count: checked.total });
  }
  return out;
}

