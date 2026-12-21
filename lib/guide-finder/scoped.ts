// Guide Finder's side of scoped search (patch 12). The search itself is lib/scoped-search/core.ts,
// the code /search runs: same scope, same filters, same order, same ids. This file only
//   * validates the model's arguments against that model (a scope, a species that exists in that scope, a water type),
//   * turns the matched ids into cards (the state-page cards of the catalog, the directory's own cards), and
//   * builds the deep link ("See all 37 steelhead guides in the Pacific Northwest") from the validated query.
// The model never sees a URL and never writes one. It is only ever offered scopes, species and water
// types that have results in the scope it asked about.
import type { ScopeGeo, ScopedQuery, ScopedRecord, ScopedResult } from '../scoped-search/core';
import { deepLink, findSpeciesInText, resolveScope, resolveSpecies, resolveWater, scopeLabel, speciesPhrase } from '../scoped-search/core';
import type { Interpretation } from '../scoped-search/phrase';
import type { DirectoryAdapter } from './directory-adapter';
import type { CatalogSearch, SearchResult } from './search';
import { MAX_LIMIT, normalize } from './search';
import type { Card, FinderLink } from './types';

/** What Guide Finder needs from scoped search. The live one wraps lib/scoped-search/live.ts; tests pass the same core over fixture records. */
export interface ScopedSource {
  readonly geo: ScopeGeo;
  run(query: ScopedQuery): Promise<ScopedResult>;
  /** Reads an angler's words as /search does (lib/scoped-search/phrase.ts). Optional: without it no /search link or follow-up chips are offered. */
  interpret?(text: string): Promise<Interpretation>;
}

/** The key the cards of both sources already use: "directory/<id>" or "<state slug>/<profile id>". */
export function scopedCardKey(record: Pick<ScopedRecord, 'id' | 'source' | 'href'>): string {
  return record.source === 'directory' ? `directory/${record.id}` : `${record.href.split('/')[1] ?? ''}/${record.id}`;
}
/** The record id behind a card key; inverse of scopedCardKey. */
export const recordIdOfKey = (key: string): string => key.slice(key.lastIndexOf('/') + 1);

export interface ScopedArgs { scope?: string; species?: string; water?: string; text?: string; limit?: number }

const asked = (query: ScopedQuery): Record<string, string> => ({
  scope: query.scope.name,
  ...(query.species ? { species: query.species } : {}),
  ...(query.water ? { 'water type': query.water } : {}),
  ...(query.q ? { text: query.q } : {}),
});

/** "Steelhead (25), Cutthroat trout (20)": only choices that have results, so the model cannot offer an empty one. */
const names = (choices: readonly { label: string; count: number }[], max: number): string[] => choices.filter((choice) => choice.count > 0).slice(0, max).map((choice) => `${choice.label} (${choice.count})`);

/** The card line for published captain facts, in the words the /search card uses. */
export const CAPTAIN_LINE_LABEL = 'From the captain';

/**
 * Cards for the first `limit` matches, in the order /search lists them. A match with no card is skipped, not invented.
 * Patch 35: a match the captain's published answers met carries them as a "From the captain" line.
 */
async function cardsFor(result: ScopedResult, limit: number, catalog: CatalogSearch, directory: DirectoryAdapter): Promise<Card[]> {
  const cards: Card[] = [];
  for (const id of result.ids.slice(0, limit)) {
    const row = result.rows.find((record) => record.id === id);
    if (!row) continue;
    const key = scopedCardKey(row);
    const card = row.source === 'directory' ? await directory.cardByKey(key) : catalog.cardByKey(key);
    if (card) cards.push(row.captain ? { ...card, details: [{ label: CAPTAIN_LINE_LABEL, value: row.captain, unverified: true as const }, ...(card.details ?? [])] } : card);
  }
  return cards;
}

/**
 * Patch 35: a question that asks for something guides publish about themselves ("heated boat", "auto-inflating life jackets",
 * "dory on the Siletz", "out of Milwaukie") is answered from those answers first: the question is read the way /search reads it
 * (captain facts included), and when a guide's published answers meet it, those guides lead, each with its "From the captain"
 * line. Only where the question names a place: with none, Guide Finder asks where, and says where captains have said so.
 * Undefined when no captain answer meets the question; the ordinary search then answers as before.
 */
export async function captainSearch(question: string, source: ScopedSource, catalog: CatalogSearch, directory: DirectoryAdapter, limit: number): Promise<SearchResult | undefined> {
  if (!source.interpret) return undefined;
  const read = await source.interpret(question);
  // A fish alone is the ordinary search's question; this one is about what a guide said of their own boat, gear, water or port.
  if (!read.captainPhrases?.length) return undefined;
  const found = await source.run(read.query);
  const told = found.rows.filter((record) => record.captain);
  if (told.length === 0) return undefined;
  if (read.placeNamed === false) {
    const states = new Map<string, number>();
    for (const record of told) states.set(record.state, (states.get(record.state) ?? 0) + 1);
    const where = [...states].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([state, count]) => `${state} (${count})`).join(', ');
    return {
      status: 'needs_place',
      message: `Where would you like to fish? Guides whose captains say so are listed in ${where}. Name a state, a town or a water body and Guide Finder will look there.`,
      total: 0,
      rows: [],
    };
  }
  const rows = await cardsFor(found, Math.max(1, Math.min(MAX_LIMIT, limit)), catalog, directory);
  if (rows.length === 0) return undefined;
  const link: FinderLink = deepLink(found.query, found.total);
  return {
    status: 'ok',
    message: `${found.total.toLocaleString('en-US')} ${found.total === 1 ? 'guide matches' : 'guides match'} in ${scopeLabel(found.query.scope)}. Guides whose captain's own published answers say so come first, marked “${CAPTAIN_LINE_LABEL}” (described by the captain who claimed the listing, not checked by Rate Your Guide).${read.note ? ` ${read.note}` : ''}`,
    total: found.total,
    rows,
    applied: asked(found.query),
    scopedLink: link,
    scopedNarrow: { species: names(found.speciesChoices, 10), water: names(found.waterChoices, 8), places: names(found.places, 12) },
  };
}

export interface ScopedOutcome { result: SearchResult; error?: string; query?: ScopedQuery; found?: ScopedResult }

/** Runs one scoped search for the model or for the pre-retrieval step. Arguments are validated; nothing is guessed. */
export async function scopedSearch(args: ScopedArgs, source: ScopedSource, catalog: CatalogSearch, directory: DirectoryAdapter): Promise<ScopedOutcome> {
  const invalid = (message: string): ScopedOutcome => ({ result: { status: 'invalid', message, total: 0, rows: [] }, error: message });
  const scope = resolveScope(args.scope, source.geo);
  if (!scope) return invalid(`scope must be All US, one of the macro regions (${source.geo.regions.join(', ')}) or a US state.`);
  const speciesText = args.species?.trim() ?? '';
  const species = speciesText ? resolveSpecies(speciesText) : undefined;
  const waterText = args.water?.trim() ?? '';
  const water = waterText ? resolveWater(waterText) : undefined;
  if (waterText && !water) return invalid('water must be one of: Offshore, Nearshore, Inshore and flats, Bay, River or stream, Fly and wade water, Lake, Reservoir.');
  const base: ScopedQuery = { scope, q: (args.text ?? '').trim().slice(0, 80), species: species ?? '', water: water ?? '', page: 1 };
  if (speciesText && !species) {
    // Offer only what exists in the scope the angler asked about.
    const here = await source.run({ ...base, species: '', water: '' });
    return invalid(`"${speciesText.slice(0, 40)}" is not a species choice. Choices with listings in ${here.scopeLabel}: ${names(here.speciesChoices, 12).join(', ') || 'none'}.`);
  }
  const found = await source.run(base);
  const limit = Math.max(1, Math.min(MAX_LIMIT, Math.floor(args.limit ?? 5)));
  const rows = await cardsFor(found, limit, catalog, directory);
  const link: FinderLink | undefined = found.total > 0 ? deepLink(found.query, found.total) : undefined;
  const result: SearchResult = {
    status: found.total > 0 ? 'ok' : 'no_match',
    message: found.total > 0
      ? `${found.total.toLocaleString('en-US')} ${found.total === 1 ? 'guide' : 'guides'} in ${found.scopeLabel}${base.species ? ` list ${speciesPhrase(base.species)}` : ''} (state-page listings and Oregon and Washington directory profiles together).`
      : `No guides in ${found.scopeLabel} match${found.recovery.length ? `; ${found.recovery.map((option) => `${option.total.toLocaleString('en-US')} with ${option.label}`).join(', ')}` : ''}.`,
    total: found.total,
    rows,
    applied: asked(found.query),
    ...(link ? { scopedLink: link } : {}),
    ...(found.recovery.length ? { alternatives: found.recovery.map((option) => ({ label: option.label, matches: option.total })) } : {}),
    scopedNarrow: {
      species: names(found.speciesChoices, 10),
      water: names(found.waterChoices, 8),
      places: names(found.places, 12),
    },
  };
  return { result, query: found.query, found };
}

/** A macro region named in a question (not a single state: those already have their own searches), with the species it names. */
export function scopeFromQuestion(question: string, geo: ScopeGeo): ScopedArgs | undefined {
  const text = ` ${normalize(question)} `;
  const alias: Record<string, string> = { pnw: 'Pacific Northwest', 'pacific north west': 'Pacific Northwest', midwest: 'Great Lakes & Midwest', 'great lakes': 'Great Lakes & Midwest', 'mid atlantic': 'Mid-Atlantic', 'new england': 'New England' };
  const region = geo.regions.find((name) => !['California', 'Alaska', 'Hawaii'].includes(name) && text.includes(` ${normalize(name)} `))
    ?? Object.entries(alias).find(([key]) => text.includes(` ${key} `))?.[1];
  if (!region) return undefined;
  const species = findSpeciesInText(question);
  return { scope: region, ...(species ? { species } : {}) };
}
