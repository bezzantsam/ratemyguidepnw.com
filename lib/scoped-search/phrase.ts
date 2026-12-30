// A phrase in an angler's words ("steelhead near Tillamook", "walleye Lake Erie", "family trip Seattle")
// -> a scoped query (patch 14). Pure and deterministic: no model, no network, no new dependency.
//
// It uses the same pieces Guide Finder's retrieval uses, so /search and /guide-finder read a phrase alike:
//   * species   speciesMatchInText (core.ts, what findSpeciesInText and the search_scope tool resolve against)
//   * place     a state, a macro region (resolveScope) or, for a town or water, the states of the records that mention it
//   * outside   OUTSIDE_PLACES (lib/guide-finder/places.ts): other countries and large cities with no listing
//   * captain   patch 35: with published captain facts, their phrases ("heated boat", "good with kids", "Siletz", a captain's
//               own home port) stay in the search words, and a word a captain uses is never "corrected"
// Nothing is guessed silently: a phrase that needed a correction, a dropped word or a fallback is NOT clean,
// and the page then shows results with a note in plain words instead of redirecting.
import type { CaptainFacts, Scope, ScopeGeo, ScopedQuery, ScopedRecord } from './core';
import { ALL_US, SPECIES_GROUPS, matchingRecords, normalize, resolveScope, hasMatchingRecord, speciesMatchInText, statesOfRecord } from './core';
import { fishingOptions } from '../captain-fishing/catalog.mjs';
import { OUTSIDE_PLACES, PARTY_WORDS, partOfPlaceName, type KnownPlaces } from '../guide-finder/places';

export interface Interpretation {
  /** The best search for the phrase. Page 1. */
  query: ScopedQuery;
  /** True when the phrase resolved without a correction, a dropped word or a fallback: redirect to scopedUrl(query). */
  clean: boolean;
  /** Plain words for the visitor when the result is not clean. */
  note?: string;
  /**
   * Patch 35: false when the phrase names no place at all, not even a town, water or name: only things a captain says
   * ("heated boat", "good with kids"). Guide Finder then asks where, instead of answering for the whole country.
   */
  placeNamed?: boolean;
  /** Patch 35: the phrases of the final search words that a captain's published answer can meet ("heated boat", "siletz"). */
  captainPhrases?: string[];
}

const STOP = new Set(('near nearby around in at by for on of from or the a an and to with some any my me i we us you find finding looking look want need best good top great ' +
  'guide guides guided charter charters captain captains capt outfitter outfitters trip trips fishing fish fished available please ' +
  'where who whos is are can could should how do does there get book hire').split(' '));
/** Words about the kind of trip. There is no filter for them yet, so they are left out and the page says so. */
const INTENT = new Set('family families kid kids child children beginner beginners novice friendly cheap affordable luxury private group groups half full day overnight multiday'.split(' '));
const REGION_ALIAS: Readonly<Record<string, string>> = {
  pnw: 'Pacific Northwest', 'pacific north west': 'Pacific Northwest', 'northwest': 'Pacific Northwest', midwest: 'Great Lakes & Midwest', 'great lakes': 'Great Lakes & Midwest',
  'mid atlantic': 'Mid-Atlantic', 'gulf coast': 'Gulf Coast', 'gulf of mexico': 'Gulf Coast', 'new england': 'New England', 'southeast': 'Southeast Atlantic', 'mountain west': 'Mountain West',
};

interface Vocabulary {
  counts: Map<string, number>;
  names: Map<string, ScopedRecord[]>;
}
const vocabularies = new WeakMap<readonly ScopedRecord[], Vocabulary>();
function vocabularyOf(records: readonly ScopedRecord[]): Vocabulary {
  let found = vocabularies.get(records);
  if (!found) {
    const counts = new Map<string, number>();
    const names = new Map<string, ScopedRecord[]>();
    for (const record of records) {
      for (const word of new Set(record.hay.split(' '))) if (word.length > 1) counts.set(word, (counts.get(word) ?? 0) + 1);
      for (const label of [record.name, record.service, ...(record.aliases ?? [])]) {
        if (!label) continue;
        const name = normalize(label);
        // A directory profile may keep the corporate suffix after a state card is merged.
        for (const key of new Set([name, name.replace(/ (?:llc|inc|ltd|corp)$/, '')])) {
          const entries = names.get(key);
          if (!entries) names.set(key, [record]);
          else if (!entries.includes(record)) entries.push(record);
        }
      }
    }
    found = { counts, names };
    vocabularies.set(records, found);
  }
  return found;
}

/** What the listings say about a state's name inside a place name, for partOfPlaceName. */
function knownPlacesOf(records: readonly ScopedRecord[]): KnownPlaces {
  const having = (phrase: string): ScopedRecord[] => records.filter((record) => ` ${record.hay} `.includes(` ${phrase} `));
  return {
    has: (phrase) => having(phrase).length > 0,
    // "Walker Lake Nevada": "walker lake" is a water of its own; "on lake" is not.
    named: (phrase) => !STOP.has(phrase.split(' ')[0]!) && having(phrase).length > 0,
    shared: (phrase, state) => {
      const matches = having(phrase);
      return matches.some((record) => statesOfRecord(record).includes(state)) && matches.some((record) => !statesOfRecord(record).includes(state));
    },
  };
}

/** Edit distance with swaps of neighbouring letters, capped: returns max+1 when it is larger than max. */
function distance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      let best = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) best = Math.min(best, d[i - 2]![j - 2]! + 1);
      d[i]![j] = best;
    }
  }
  return d[a.length]![b.length]!;
}

const aliasWords = (geo: ScopeGeo): string[] => [...Object.keys(REGION_ALIAS), ...Object.keys(geo.stateRegion).map(normalize), ...geo.regions.map(normalize)];

/** Whether a single word is already something the search understands (a species, a place word, a stop or intent word). */
function known(word: string, vocabulary: Vocabulary, geo: ScopeGeo, captain?: CaptainFacts): boolean {
  if (STOP.has(word) || INTENT.has(word) || vocabulary.counts.has(word) || captain?.vocabulary.has(word) || /^\d+$/.test(word)) return true;
  if (speciesMatchInText(word) || speciesMatchInText(word.replace(/ies$/, 'y').replace(/(?<!s)s$/, ''))) return true;
  if (aliasWords(geo).some((name) => name.split(' ').includes(word))) return true;
  return [...OUTSIDE_PLACES.keys()].some((name) => name.split(' ').includes(word));
}

/** A close spelling of an unknown word, from the words the listings and the species and place names use. */
function correction(word: string, vocabulary: Vocabulary, geo: ScopeGeo): string | undefined {
  if (word.length < 4) return undefined;
  const max = word.length >= 8 ? 2 : 1;
  let best: { word: string; score: number; count: number } | undefined;
  const candidates = new Set<string>([...vocabulary.counts.keys(), ...aliasWords(geo).flatMap((name) => name.split(' ')), ...speciesWords()]);
  for (const candidate of candidates) {
    if (candidate.length < 4 || candidate[0] !== word[0]) continue;
    const score = distance(word, candidate, max);
    if (score > max) continue;
    const count = vocabulary.counts.get(candidate) ?? 0;
    if (!best || score < best.score || (score === best.score && count > best.count)) best = { word: candidate, score, count };
  }
  return best?.word;
}
let cachedSpeciesWords: string[] | undefined;
// Species names and aliases are found through speciesMatchInText; this list only feeds the spelling check.
const speciesWords = (): string[] => (cachedSpeciesWords ??= [...new Set([...SPECIES_GROUPS.flatMap((label) => normalize(label.replace(/\(.*?\)/g, ' ')).split(' ')), ...SPECIES_EXTRA])]);
const SPECIES_EXTRA = ['steelhead', 'walleye', 'tarpon', 'halibut', 'redfish', 'striper', 'smallmouth', 'largemouth', 'musky', 'snook', 'tuna', 'marlin', 'sailfish', 'salmon', 'trout', 'catfish', 'crappie', 'sturgeon', 'permit', 'bonefish', 'snapper', 'grouper', 'flounder', 'cobia'];

/** Longest run of words (up to 4) starting at `from` that satisfies `match`. */
function longestAt(words: string[], from: number, match: (text: string) => boolean): number {
  for (let size = Math.min(4, words.length - from); size >= 1; size -= 1) if (match(words.slice(from, from + size).join(' '))) return size;
  return 0;
}

const listJoin = (items: readonly string[]): string => (items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`);

/**
 * The place a town, water or name search is in, when no place was named: the smallest of the leading state, its region and
 * All US that holds every listing the words match. A guide licensed next door who fishes the water is a match too, so it is
 * never cut off by the place it was found by (a Washington guide who fishes Tillamook Bay makes "Tillamook" a Pacific Northwest search).
 */
function placeOfMatches(matches: readonly ScopedRecord[], geo: ScopeGeo): Scope {
  if (matches.length === 0) return ALL_US;
  const counts = new Map<string, number>();
  for (const record of matches) for (const state of statesOfRecord(record)) counts.set(state, (counts.get(state) ?? 0) + 1);
  const top = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]![0];
  const within = (scope: Scope | undefined): scope is Scope => Boolean(scope) && matches.every((record) => statesOfRecord(record).some((state) => (scope!.kind === 'state' ? state === scope!.name : geo.stateRegion[state] === scope!.name)));
  const state = resolveScope(top, geo);
  if (within(state)) return state;
  const region = geo.stateRegion[top] ? resolveScope(geo.stateRegion[top], geo) : undefined;
  return within(region) ? region : ALL_US;
}

export function listingsCalled(text: string, records: readonly ScopedRecord[]): readonly ScopedRecord[] | undefined {
  const key = normalize(text);
  return key ? vocabularyOf(records).names.get(key) : undefined;
}

// "Alaska salmon guides" can be both a business and a broad request. Keep
// species and state searches broad, unless the visitor quoted the name.
const METHOD_NAMES = new Set(fishingOptions.filter(option => option.kind === 'method')
  .flatMap(option => [option.label, ...option.aliases].map(normalize)));
const GENERIC_NAME = new Set(['service', 'services', 'fly', 'sport', 'sportfishing', 'outfitters', 'tour', 'tours']);
export function exactListingName(text: string, records: readonly ScopedRecord[], geo: ScopeGeo): readonly ScopedRecord[] | undefined {
  const matches = listingsCalled(text, records);
  if (!matches) return;
  const key = normalize(text);
  if (/^["“].+["”]$/.test(text.trim()) || /^(?:captain|capt) \S/.test(key)) return matches;
  // Preserve the method search and the separate namesake link.
  if (METHOD_NAMES.has(key)) return;
  const species = speciesMatchInText(key)?.matched;
  let rest = ' ' + key + ' ';
  if (species) rest = rest.replace(' ' + species + ' ', ' ');
  for (const area of aliasWords(geo)) rest = rest.replace(' ' + area + ' ', ' ');
  return rest.trim().split(' ').some(word => word && !STOP.has(word) && !GENERIC_NAME.has(word)) ? matches : undefined;
}

export function interpretPhrase(text: string, records: readonly ScopedRecord[], geo: ScopeGeo, captain?: CaptainFacts): Interpretation {
  const empty: ScopedQuery = { scope: ALL_US, q: '', species: '', water: '', page: 1 };
  const exact = exactListingName(text, records, geo);
  if (exact) {
    // Preserve the full name for scoreOf, including species, places and trip terms.
    // Use the smallest scope containing every namesake, never just the first one.
    const q = normalize(text);
    return { query: { ...empty, scope: placeOfMatches(exact, geo), q: q.length <= 80 ? q : text.trim().slice(0, 80) }, clean: true };
  }
  const vocabulary = vocabularyOf(records);
  // Ignore the whole location request before parsing a postal suffix or a compound place.
  text = text.replace(/\bnear[\W_]+me\b/gi, ' ').replace(/[\s,!?]+$/, '');
  // Group size is not a search word ("Homer for 6" must not match "Ramp 6"), unless captains' own answers say how many they take.
  const leftOut: string[] = [];
  text = text.replace(PARTY_WORDS, (match) => {
    if (captain?.read(normalize(match)).terms.some((term) => term.facts.some((fact) => fact.startsWith('party-of:')))) return match;
    leftOut.push(match.trim());
    return ' ';
  }).replace(/[\s,;!?]+$/, '');
  // There is no "ice fishing" filter, and "ice" alone would match the letters inside "service".
  if (!captain?.read(normalize(text)).terms.some((term) => term.words.includes('ice'))) {
    text = text.replace(/\bice[\s-]+fishing\b/gi, () => { leftOut.push('ice fishing'); return ' '; });
  }
  let words = normalize(text).split(' ').filter(Boolean);
  const notes: string[] = [];
  let clean = leftOut.length === 0;
  const partySizes = leftOut.filter((item) => item !== 'ice fishing');
  if (partySizes.length > 0) notes.push(`Group size is not a search filter, so “${partySizes.join(' ')}” was left out.`);
  if (leftOut.includes('ice fishing')) notes.push('There is no filter for “ice fishing” yet, so it was left out.');
  if (words.length === 0) return { query: empty, clean, ...(notes.length ? { note: notes.join(' ') } : {}) };

  // 1. Spelling: a word nothing knows, one or two letters away from a word something does.
  const fixed: string[] = [];
  words = words.map((word) => {
    // The catalog uses both forms. Never spell-correct the method to the boat Doris.
    if (word === 'dories') return 'dory';
    if (known(word, vocabulary, geo, captain)) return word;
    const near = correction(word, vocabulary, geo);
    if (!near) return word;
    fixed.push(`“${word}” as “${near}”`);
    return near;
  });
  if (fixed.length > 0) { clean = false; notes.push(`We read ${listJoin(fixed)}.`); }

  // 2. A place: longest first, among states, regions and places outside the listings.
  // Read a postal suffix before losing its case. Lowercase "or", "me" and "in" are ordinary words.
  const suffix = /(?:^|[\s,])([A-Z]{2})[.!?\s]*$/.exec(text)?.[1];
  const postal = suffix && words.length > 1 ? resolveScope(suffix, geo) : undefined;
  let scope: Scope | undefined = postal?.kind === 'state' ? resolveScope(postal.name, geo) : undefined;
  if (scope) words.pop();
  let outside: { label: string; near: readonly string[]; kind: 'abroad' | 'city' } | undefined;
  let cityScope: Scope | undefined;
  const used = new Set<number>();
  let listed: KnownPlaces | undefined;
  // Places with a state's name in them that stayed search words ("kentucky lake").
  const names: { name: string; state: string }[] = [];
  for (let at = 0; at < words.length && !scope && !outside; at += 1) {
    const size = longestAt(words, at, (phrase) => Boolean(REGION_ALIAS[phrase]) || (phrase.length > 3 && Boolean(resolveScope(phrase, geo))) || OUTSIDE_PLACES.has(phrase));
    if (size === 0) continue;
    const phrase = words.slice(at, at + size).join(' ');
    // Keep compound US place names intact even when one word also names a country or province.
    // A state's name inside a longer place name ("Kentucky Lake", "Missouri River", "Port Washington") stays a search word.
    const stateName = Object.keys(geo.stateRegion).find((name) => normalize(name) === phrase);
    if (stateName) {
      listed ??= knownPlacesOf(records);
      const after = words[at + size];
      const followed = (after === 'river' || after === 'city' || after === 'beach' || after === 'bay' || after === 'inlet') && listed.has(`${phrase} ${after}`);
      if (followed || partOfPlaceName(words, at, size, stateName, listed)) {
        const before = words[at - 1];
        names.push({ name: followed || !['lake', 'port', 'mount', 'arroyo'].includes(before ?? '') || !listed.has(`${before} ${phrase}`) ? `${phrase} ${after}` : `${before} ${phrase}`, state: stateName });
        continue;
      }
    }
    if ((phrase === 'panama' && words[at + 1] === 'city') ||
      (words[at - 1] === 'lake' && ['ontario', 'michigan'].includes(phrase))) continue;
    const city = OUTSIDE_PLACES.get(phrase);
    if (city?.kind === 'city') {
      // Keep the actual city in q. Ordinary zero-result recovery explains any statewide fallback.
      // An explicit state elsewhere in the phrase takes priority over the city's default state.
      if (!['east', 'west', 'north', 'south'].includes(words[at - 1] ?? '')) cityScope ??= resolveScope(city.near[0], geo);
      at += size - 1;
      continue;
    }
    const aliased = REGION_ALIAS[phrase] ?? phrase;
    const resolved = resolveScope(aliased, geo);
    // A state or region wins over an outside place of the same name (New Mexico is not Mexico).
    if (resolved) scope = resolved; else { const place = OUTSIDE_PLACES.get(phrase); if (place) outside = place; }
    for (let i = at; i < at + size; i += 1) used.add(i);
  }

  scope ??= cityScope;

  // 3. A fish.
  const rest = words.filter((_, i) => !used.has(i));
  // The fish in "Cape Cod" is part of the place. Keep the original positions for a separate species.
  const fishWords = rest.map((word, i) => word === 'cod' && rest[i - 1] === 'cape' ? 'place' : word);
  const fish = speciesMatchInText(fishWords.join(' '));
  let leftover = rest;
  if (fish) {
    const matched = fish.matched.split(' ');
    const start = rest.findIndex((_, i) => matched.every((part, k) => fishWords[i + k] === part));
    if (start >= 0) leftover = [...rest.slice(0, start), ...rest.slice(start + matched.length)];
  }

  // 4. What is left: a captain's phrase ("heated boat", "good with kids") is kept whole; other words about the kind of trip are
  //    set aside, filler words dropped, the rest is a name or a place.
  const kept = captainWords(leftover, captain);
  const intent = leftover.filter((word, i) => INTENT.has(word) && !kept.has(i));
  const qWords = leftover.filter((word, i) => kept.has(i) || (!STOP.has(word) && !INTENT.has(word)));
  // A captain's phrase no listing text has ("heated boat", "auto-inflating life jackets") is met only by a published answer. When
  // nobody's answer meets it here, it is left out (and the page says so) rather than losing the town or the water with it.
  const factOnly = new Set(captain ? captain.read(qWords.join(' ')).terms.filter((term) => !term.soft && !term.words.every((word) => vocabulary.counts.has(word))).flatMap((term) => term.words) : []);
  const plainWords = qWords.filter((word) => !factOnly.has(word));
  if (intent.length > 0) { clean = false; notes.push(`There is no filter for “${intent.join(' ')}” yet, so it was left out.`); }

  let chosen: Scope = scope ?? ALL_US;
  let q = qWords.join(' ').slice(0, 80);

  if (outside) {
    // Listings exist for no place named here. Offer the nearest covered states; never present them as matches.
    clean = false;
    const near = outside.near.filter((state) => geo.stateRegion[state]);
    chosen = ALL_US;
    notes.push(`There are no guides in ${outside.label} on Rate Your Guide yet.${near.length ? ` The nearest places with listings are ${listJoin(near)}.` : ''}`);
    return finish({ scope: chosen, q: '', species: fish?.species ?? '', water: '', page: 1 }, false, notes, records, geo, captain, []);
  }

  // A place with a state's name in it whose other words match nothing keeps the place: first by that name alone,
  // and when no guide there lists the fish either, by the state.
  const named = names[0];
  if (!scope && named) {
    const found = (words: string): boolean => hasMatchingRecord(records, geo, { scope: ALL_US, q: words, species: fish?.species ?? '', water: '', page: 1 }, captain);
    if (!found(q)) {
      const others = removeRun(q.split(' '), named.name.split(' ')).join(' ');
      clean = false;
      if (q !== named.name && found(named.name)) {
        notes.push(`No guide matched “${others}” there, so it was left out.`);
        q = named.name;
      } else {
        notes.push(`No guide matched “${q}”, so this shows ${named.state}.`);
        scope = resolveScope(named.state, geo);
        chosen = scope ?? ALL_US;
        q = '';
      }
    }
  }

  // 5. A town, a water, a name or a captain's phrase with no place named: search where the listings it matches are
  //    (placeOfMatches). When the captain's phrase matches nobody, the place comes from the other words.
  const species = fish?.species ?? '';
  if (!scope && qWords.length > 0) {
    const everything = (words: string): ScopedRecord[] => matchingRecords(records, geo, { scope: ALL_US, q: words, species, water: '', page: 1 }, captain);
    const matches = everything(q);
    const found = matches.length > 0 || plainWords.length === qWords.length || plainWords.length === 0 ? matches : everything(plainWords.join(' '));
    // Only "who" or "when" words ("good with kids"): they rule nobody out, so the place is where the captains who said so are.
    const read = captain?.read(q);
    const softOnly = read && read.rest.length === 0 && read.terms.length > 0 && read.terms.every((term) => term.soft);
    const told = softOnly ? found.filter((record) => read.terms.some((term) => term.facts.some((fact) => captain!.has(record.captainIds?.[0] ?? record.id, fact)))) : [];
    // The best evidence of where the place is: the words as written, else each word whole, else any match.
    const phrased = found.filter((record) => wordMatch(record, q, captain, true));
    const worded = phrased.length > 0 ? phrased : found.filter((record) => wordMatch(record, q, captain, false));
    chosen = placeOfMatches(told.length > 0 ? told : worded.length > 0 ? worded : found, geo);
  }

  // A "when" or "who" phrase (March, half day, good with kids) only ranks the guides whose captain said so. When no guide here
  // has said so, it would do nothing: it is left out, and the page says so, as before captain answers existed.
  let searchWords = q;
  if (captain && q) {
    const soft = captain.read(q).terms.filter((term) => term.soft);
    const within = (words: string): ScopedRecord[] => matchingRecords(records, geo, { scope: chosen, q: words, species, water: '', page: 1 }, captain);
    const full = soft.length > 0 ? within(q) : [];
    const pool = full.length > 0 || plainWords.length === qWords.length ? full : within(plainWords.join(' '));
    for (const term of soft) {
      if (pool.some((record) => term.facts.some((fact) => captain.has(record.captainIds?.[0] ?? record.id, fact)))) continue;
      const own = term.words.filter((word) => !STOP.has(word));
      searchWords = removeRun(searchWords.split(' '), term.words).join(' ');
      clean = false;
      notes.push(own.every((word) => INTENT.has(word)) ? `There is no filter for “${own.join(' ')}” yet, so it was left out.` : `No captain here has said “${own.join(' ')}” yet, so it was left out.`);
    }
  }
  const query: ScopedQuery = { scope: chosen, q: searchWords, species, water: '', page: 1 };
  const terms = captain ? captain.read(qWords.join(' ')).terms : [];
  // A captain's own port or water ("Milwaukie", "Siletz") is a place; a boat, a gear or a "who" is not.
  const isPlace = (term: { facts: readonly string[] }): boolean => term.facts.some((fact) => fact.startsWith('port:') || fact.startsWith('water:'));
  const captainOnly = new Set(terms.filter((term) => !isPlace(term) && (term.soft || term.words.some((word) => factOnly.has(word)))).flatMap((term) => term.words));
  const placeNamed = Boolean(scope) || qWords.some((word) => !captainOnly.has(word) && !STOP.has(word));
  const done = finish(query, clean, notes, records, geo, captain, plainWords.filter((word) => searchWords.split(' ').includes(word)));
  const captainPhrases = captain && done.query.q ? captain.read(done.query.q).terms.map((term) => term.words.join(' ')) : [];
  return { ...done, placeNamed, ...(captainPhrases.length ? { captainPhrases } : {}) };
}

/**
 * A match on whole words (or the start of one); with `inOrder`, on the words as written: "cape cod" is neither "Cape May County"
 * nor a New Jersey boat that lists cape and cod apart. The search itself keeps its looser rule; only the place it is shown in
 * is read from these, so stray letters never widen it.
 */
function wordMatch(record: ScopedRecord, q: string, captain: CaptainFacts | undefined, inOrder: boolean): boolean {
  const hay = ` ${record.hay}`;
  const met = new Set(captain ? captain.read(q).terms.filter((term) => term.facts.some((fact) => captain.has(record.captainIds?.[0] ?? record.id, fact))).flatMap((term) => term.words) : []);
  const runs: string[][] = [[]];
  for (const word of normalize(q).split(' ').filter(Boolean)) {
    if (met.has(word)) runs.push([]);
    else if (inOrder) runs[runs.length - 1]!.push(word);
    else runs.push([word]);
  }
  return runs.every((run) => run.length === 0 || hay.includes(` ${run.join(' ')}`));
}

/** words without the first run equal to `run` (a phrase as written). */
function removeRun(words: readonly string[], run: readonly string[]): string[] {
  for (let at = 0; at + run.length <= words.length; at += 1) if (run.every((word, k) => words[at + k] === word)) return [...words.slice(0, at), ...words.slice(at + run.length)];
  return [...words];
}

/** The positions of `words` that a captain phrase uses, when that phrase has a word of its own (not only "with", "fishing"...). */
function captainWords(words: readonly string[], captain: CaptainFacts | undefined): Set<number> {
  const kept = new Set<number>();
  if (!captain || words.length === 0) return kept;
  for (const term of captain.read(words.join(' ')).terms) {
    if (term.words.every((word) => STOP.has(word))) continue;
    for (let at = 0; at + term.words.length <= words.length; at += 1) {
      if (term.words.every((word, k) => words[at + k] === word)) { for (let k = 0; k < term.words.length; k += 1) kept.add(at + k); break; }
    }
  }
  return kept;
}

/**
 * Runs the query; one with no results is relaxed and is then no longer clean: first the captain's phrases (nobody here has said
 * so yet), keeping the town or name, then every search word.
 */
function finish(query: ScopedQuery, clean: boolean, notes: string[], records: readonly ScopedRecord[], geo: ScopeGeo, captain: CaptainFacts | undefined, plainWords: readonly string[]): Interpretation {
  const hasResults = (candidate: ScopedQuery) => hasMatchingRecord(records, geo, candidate, captain);
  if (hasResults(query)) return { query, clean, ...(notes.length ? { note: notes.join(' ') } : {}) };
  const plain = plainWords.join(' ');
  if (query.q && plain && plain !== normalize(query.q) && hasResults({ ...query, q: plain })) {
    const asked = normalize(query.q).split(' ').filter((word) => !plainWords.includes(word)).join(' ');
    return { query: { ...query, q: plain }, clean: false, note: [...notes, `No captain here has said “${asked}” yet, so it was left out.`].join(' ') };
  }
  // Then every captain phrase (the town, water or name words stay).
  const rest = captain && query.q ? captain.read(query.q).rest.flatMap((word) => normalize(word).split(' ')).filter((word) => word && !STOP.has(word) && !INTENT.has(word)).join(' ') : '';
  if (rest && rest !== normalize(query.q) && rest !== plain && hasResults({ ...query, q: rest })) {
    const asked = normalize(query.q).split(' ').filter((word) => !rest.split(' ').includes(word)).join(' ');
    return { query: { ...query, q: rest }, clean: false, note: [...notes, `No guide here matches “${asked}” as well, so this shows guides matching “${rest}”.`].join(' ') };
  }
  if (query.q && hasResults({ ...query, q: '' })) {
    const fish = query.species ? `${query.species.replace(/ \(any\)$/, '')} guides` : 'guides';
    const where = query.scope.kind === 'all' ? '' : ` in ${scopeLabelOf(query.scope)}`;
    return { query: { ...query, q: '' }, clean: false, note: [...notes, `No guide matched “${query.q}”, so this shows all ${fish}${where}.`].join(' ') };
  }
  return { query, clean: false, note: [...notes, 'No guide matches that yet. The links below try a wider search.'].join(' ') };
}
const scopeLabelOf = (scope: Scope): string => (scope.kind === 'all' ? 'the whole US' : scope.name);
