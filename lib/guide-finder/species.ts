// Species and water-type side of retrieval. TypeScript port of
// species-v3/species/finder-query.mjs, plus a `keep` hook so the caller can
// leave a word in the place text ("Salmon River", "Cape Cod").
//
// Nothing here calls a model. A species or water type is recognised only when
// the text contains a term of the controlled vocabulary in the index, and it is
// matched only against the ids a card carries.

export interface VocabularyEntry { id: string; label: string; family?: string; terms: string[] }

export interface SpeciesVocabulary {
  species: VocabularyEntry[];
  ambiguousSpeciesTerms?: Record<string, string[]>;
  waterTypes: VocabularyEntry[];
}

export interface TermHit { kind: 'species' | 'water'; ids: string[]; label: string }
export interface SpeciesLookup { terms: Map<string, TermHit>; maxWords: number }

export interface AskedTerm { asked: string; label: string; ids: string[] }
export interface Asked { species: AskedTerm[]; waterTypes: AskedTerm[] }
export interface Extracted extends Asked {
  rest: string;
  /** Positions (in the words of the text) that a species or water term took. */
  used?: number[];
}

export const NOTHING_ASKED: Asked = { species: [], waterTypes: [] };

/** Build once per index. A family head ("snapper") expands to itself plus its members. */
export function buildSpeciesLookup(index: SpeciesVocabulary): SpeciesLookup {
  const terms = new Map<string, TermHit>();
  const members = new Map<string, string[]>();
  for (const entry of index.species) {
    if (entry.family) members.set(entry.family, [...(members.get(entry.family) ?? [entry.family]), entry.id]);
  }
  for (const entry of index.species) {
    for (const term of entry.terms) terms.set(term, { kind: 'species', ids: members.get(entry.id) ?? [entry.id], label: entry.label });
  }
  // Coast-dependent words ("rockfish", "kingfish") match any of their meanings; the card's own data decides which exists there.
  for (const [term, ids] of Object.entries(index.ambiguousSpeciesTerms ?? {})) {
    terms.set(term, { kind: 'species', ids: ids.flatMap((id) => members.get(id) ?? [id]), label: term });
  }
  for (const entry of index.waterTypes) {
    for (const term of entry.terms) if (!terms.has(term)) terms.set(term, { kind: 'water', ids: [entry.id], label: entry.label });
  }
  let maxWords = 1;
  for (const term of terms.keys()) maxWords = Math.max(maxWords, term.split(' ').length);
  return { terms, maxWords };
}

export interface KeepContext { tokens: readonly string[]; at: number; size: number; phrase: string; hit: TermHit }

/**
 * Pull species and water-type phrases out of already-normalised text, longest
 * phrase first. `rest` is the text without those phrases: the place / name text.
 * `keep` returns true to leave a phrase in `rest` instead of treating it as a term.
 */
export function extractSpeciesTerms(normalized: string, lookup: SpeciesLookup, keep?: (context: KeepContext) => boolean): Extracted {
  const tokens = normalized.split(' ').filter(Boolean);
  const species: AskedTerm[] = [];
  const waterTypes: AskedTerm[] = [];
  const rest: string[] = [];
  const used: number[] = [];
  for (let at = 0; at < tokens.length;) {
    let found: { size: number; phrase: string; hit: TermHit } | undefined;
    for (let size = Math.min(lookup.maxWords, tokens.length - at); size >= 1 && !found; size -= 1) {
      const phrase = tokens.slice(at, at + size).join(' ');
      // A plural of a single word ("tarpons", "walleyes") falls back to its singular.
      const hit = lookup.terms.get(phrase) ?? (size === 1 && phrase.length > 3 && phrase.endsWith('s') ? lookup.terms.get(phrase.slice(0, -1)) : undefined);
      if (hit && !(keep && keep({ tokens, at, size, phrase, hit }))) found = { size, phrase, hit };
    }
    if (!found) {
      rest.push(tokens[at] ?? '');
      at += 1;
      continue;
    }
    const list = found.hit.kind === 'species' ? species : waterTypes;
    const idKey = found.hit.ids.join(',');
    if (!list.some((term) => term.ids.join(',') === idKey)) list.push({ asked: found.phrase, label: found.hit.label, ids: found.hit.ids });
    for (let taken = 0; taken < found.size; taken += 1) used.push(at + taken);
    at += found.size;
  }
  return { species, waterTypes, rest: rest.join(' '), used };
}

export function mergeAsked(...parts: readonly Asked[]): Asked {
  const merged: Asked = { species: [], waterTypes: [] };
  for (const part of parts) {
    for (const kind of ['species', 'waterTypes'] as const) {
      for (const term of part[kind]) {
        if (!merged[kind].some((existing) => existing.ids.join(',') === term.ids.join(','))) merged[kind].push(term);
      }
    }
  }
  return merged;
}

/**
 * Rank bonus for one listing. The weights are larger than any place or name
 * score in search.ts (4 per place word), so among listings that match the
 * place, the ones that list the species always come first.
 */
export const SPECIES_WEIGHT = 100;
export const WATER_WEIGHT = 20;

export function speciesBonus(listing: { species?: readonly string[]; waterTypes?: readonly string[] }, asked: Asked): { bonus: number; speciesHits: number; waterHits: number } {
  if (asked.species.length === 0 && asked.waterTypes.length === 0) return { bonus: 0, speciesHits: 0, waterHits: 0 };
  const listed = new Set(listing.species ?? []);
  const water = new Set(listing.waterTypes ?? []);
  const speciesHits = asked.species.filter((term) => term.ids.some((id) => listed.has(id))).length;
  const waterHits = asked.waterTypes.filter((term) => term.ids.some((id) => water.has(id))).length;
  return { bonus: speciesHits * SPECIES_WEIGHT + waterHits * WATER_WEIGHT, speciesHits, waterHits };
}

/** "Red drum (redfish)" -> "red drum". */
export const plainLabel = (label: string): string => label.replace(/\s*\(.*$/, '').toLowerCase();
export const askedSpeciesNames = (asked: Asked): string => asked.species.map((term) => plainLabel(term.label)).join(' and ');

/** The sentence a result carries when a species was asked for. `matched` of `total` place matches list it. */
export function speciesMessage(asked: Asked, matched: number, total: number): string {
  if (asked.species.length === 0) return '';
  const names = askedSpeciesNames(asked);
  if (matched === 0) {
    return total === 1
      ? ` This listing does not have ${names} listed on its linked page in our data. Many listings carry no species information, so that does not mean the operator does not fish for it.`
      : ` None of these ${total} listings has ${names} listed on its linked page in our data. Many listings carry no species information, so that does not mean nobody there fishes for it.`;
  }
  return ` ${matched} of these ${total} ${matched === 1 ? 'lists' : 'list'} ${names} on ${matched === 1 ? 'its' : 'their'} linked page and ${matched === 1 ? 'is' : 'are'} shown first. Species are not verified by Rate Your Guide.`;
}

/** The same, for a water type asked without a species ("offshore charters in Destin"). */
export function waterMessage(asked: Asked, matched: number, total: number): string {
  if (asked.species.length > 0 || asked.waterTypes.length === 0 || matched === 0) return '';
  const names = asked.waterTypes.map((term) => term.label.toLowerCase()).join(' and ');
  return ` ${matched} of these ${total} ${matched === 1 ? 'lists' : 'list'} ${names} as a water type on ${matched === 1 ? 'its' : 'their'} linked page and ${matched === 1 ? 'is' : 'are'} shown first. Water types are not verified by Rate Your Guide.`;
}
