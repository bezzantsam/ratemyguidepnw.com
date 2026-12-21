// Patch 54: the words of published angler reviews, quoted exactly. Pure and deterministic: no model, no network, no
// dependency, so the server (review search) and the browser (a profile's "What anglers say") run the same code.
//
//   reviewTerms()          the words of a question worth searching review text for (Postgres full-text search does the matching)
//   quoteFor()             the passage of one review body that holds those words: always an exact substring of the body
//   representativeQuotes() 2-3 passages for a profile, chosen by a fixed rule from the published reviews it already shows
//
// Nothing here describes a guide. A quote is one reviewer's words, shown in quotation marks with a link to the whole review.
// A question about a guide's race, ethnicity, gender, religion, politics, sexuality or other personal trait is never searched:
// those words are dropped and the answer says why (PERSONAL_TRAITS_NOTE).

/** Shown when a question asked for guides by a personal trait. */
export const PERSONAL_TRAITS_NOTE = 'Rate Your Guide does not search for or describe guides by personal traits such as race, gender, religion or politics, so that part of the question was left out.';

/** Longest passage quoted from one review, in characters. A longer sentence is cut at a word boundary and shown with an ellipsis. */
export const MAX_QUOTE_CHARS = 200;
/** Most search words sent to the database (the SQL function refuses more than 8). */
export const MAX_TERMS = 8;

const STOP = new Set((
  'a an the and or but if then than so of to in on at by for from with without into onto over under near nearby around about ' +
  'i me my we us our you your he she they them it its this that these those there here who whom whose which what when where why how ' +
  'is are was were be been being am do does did done have has had having can could should would will shall may might must ' +
  'any some someone anyone anybody somebody one ones all most more very really just also please thanks thank ' +
  'find finding look looking want wanting need needing get got recommend recommended suggest know knows show tell give ' +
  'good great best better nice top fine ok okay well like likes ' +
  'guide guides guided guiding charter charters captain captains capt outfitter outfitters operator operators trip trips ' +
  'fishing fish fished angler anglers place places area areas state states spot spots ' +
  'us usa america american country nationwide nationally anywhere everywhere ' +
  'review reviews reviewer reviewers rated rating ratings say says said'
).split(' '));

const STATE_WORDS = new Set((
  'alabama alaska arizona arkansas california colorado connecticut delaware florida georgia hawaii idaho illinois indiana iowa kansas ' +
  'kentucky louisiana maine maryland massachusetts michigan minnesota mississippi missouri montana nebraska nevada hampshire jersey ' +
  'mexico york carolina dakota ohio oklahoma oregon pennsylvania rhode island tennessee texas utah vermont virginia washington ' +
  'west wisconsin wyoming new north south'
).split(' '));

/** Personal traits of a person. Never searched, never described. */
const TRAITS = new Set((
  'woman women female females male males lady ladies girl girls gay lesbian queer transgender nonbinary bisexual ' +
  'christian christians muslim muslims jewish jew jews mormon catholic catholics protestant religious atheist hindu buddhist sikh ' +
  'conservative conservatives liberal liberals republican republicans democrat democrats maga progressive ' +
  'hispanic latino latina latinx asian african caucasian ethnic ethnicity race racial nationality immigrant ' +
  'elderly disabled disability'
).split(' '));
/** Colour words are traits only when they describe a person ("black guide"); "white sturgeon" is a fish. */
const PERSON_COLOUR = /\b(?:black|white|brown)\s+(?:guide|guides|captain|captains|man|men|woman|women|person|people|owner|owners|guy|guys|lady|ladies)\b/gi;

/** A few plain synonyms, so "kids" also finds "children". Each list is searched with OR, never ANDed. */
const ALSO: Readonly<Record<string, readonly string[]>> = {
  kid: ['kids', 'children'], kids: ['children'], child: ['kids'], children: ['kids'], family: ['kids'], families: ['family', 'kids'],
  beginner: ['first-timers'], beginners: ['first-timers'], novice: ['beginner', 'first-timers'], newbie: ['beginner'],
  'first-timer': ['beginners'], 'first-timers': ['beginners'], patient: ['patience'], heated: ['heater'],
};

const words = (text: string): string[] =>
  text.toLowerCase().replace(/[’`]/g, "'").replace(/'s\b/g, '').split(/[^a-z0-9-]+/).map((word) => word.replace(/^-+|-+$/g, '')).filter(Boolean);

export interface ReviewTerms {
  /** Words to search review text for, most specific first. Empty: nothing worth searching. */
  terms: string[];
  /** The question asked for guides by a personal trait; those words were dropped. */
  declined: boolean;
}

/**
 * The words of a question worth searching published review text for: what a reviewer might have written ("kids", "heated boat",
 * "patient", "steelhead"), without filler words, guide words, state names or personal traits. Deterministic, at most MAX_TERMS.
 * `places` (optional) are lower-case place words to leave out, for example the towns the listing search already used.
 */
export function reviewTerms(question: string, places: ReadonlySet<string> = new Set()): ReviewTerms {
  let declined = false;
  const cleaned = question.replace(PERSON_COLOUR, () => { declined = true; return ' '; });
  const terms: string[] = [];
  const add = (term: string): void => { if (term.length >= 3 && !terms.includes(term) && terms.length < MAX_TERMS) terms.push(term); };
  const kept: string[] = [];
  for (const word of words(cleaned)) {
    if (TRAITS.has(word)) { declined = true; continue; }
    if (STOP.has(word) || STATE_WORDS.has(word) || places.has(word) || /^\d+$/.test(word)) continue;
    kept.push(word);
  }
  for (const word of kept) add(word);
  for (const word of kept) for (const other of ALSO[word] ?? []) add(other);
  return { terms, declined };
}

/** A rough English stem, only to find WHICH sentence of a matched review to quote (the database did the matching). */
export function stem(word: string): string {
  let w = word.toLowerCase();
  for (const [suffix, keep] of [['ational', 'ate'], ['ability', ''], ['ingly', ''], ['edly', ''], ['ness', ''], ['ment', ''], ['able', ''], ['ible', ''], ['ing', ''], ['ies', 'y'], ['ers', ''], ['er', ''], ['ed', ''], ['es', ''], ['ly', ''], ['s', ''], ['e', '']] as const) {
    if (w.length - suffix.length >= 3 && w.endsWith(suffix)) { w = w.slice(0, w.length - suffix.length) + keep; break; }
  }
  return w;
}

const matchesTerm = (word: string, termStems: readonly string[]): boolean => {
  const own = stem(word);
  return own.length >= 3 && termStems.some((term) => term.length >= 3 && (own.startsWith(term) || term.startsWith(own)));
};

interface Span { start: number; end: number }

/** Sentences of a body as [start, end) spans of the original string, without surrounding white space. */
export function sentences(body: string): Span[] {
  const spans: Span[] = [];
  const pattern = /[^.!?\n]+(?:[.!?]+["”’)]*|$)|[.!?]+/g;
  for (let match = pattern.exec(body); match; match = pattern.exec(body)) {
    if (match[0].length === 0) { pattern.lastIndex += 1; continue; }
    let start = match.index;
    let end = match.index + match[0].length;
    while (start < end && /\s/.test(body[start]!)) start += 1;
    while (end > start && /\s/.test(body[end - 1]!)) end -= 1;
    if (end > start && /[A-Za-z0-9]/.test(body.slice(start, end))) spans.push({ start, end });
  }
  return spans;
}

export interface Quote {
  /** An exact substring of the review body. */
  text: string;
  /** The sentence went on past MAX_QUOTE_CHARS: show an ellipsis after the quote. */
  truncated?: true;
}

/** Cut a span to at most `max` characters at a word boundary. The result is still an exact substring. */
function clip(body: string, span: Span, max: number): Quote {
  const text = body.slice(span.start, span.end);
  if (text.length <= max) return { text };
  const cut = text.slice(0, max);
  const space = cut.lastIndexOf(' ');
  const shorter = (space > max * 0.5 ? cut.slice(0, space) : cut).replace(/[\s,;:–—-]+$/, '');
  return { text: shorter, truncated: true };
}

/**
 * The passage of `body` to quote for `terms`: the first sentence that holds one of the terms (plus the next sentence when the
 * first is very short and both fit), else the first sentence. Always an exact substring of `body`. Undefined for an empty body.
 */
export function quoteFor(body: string, terms: readonly string[], max = MAX_QUOTE_CHARS): Quote | undefined {
  const spans = sentences(body);
  if (spans.length === 0) return undefined;
  const termStems = [...new Set(terms.flatMap((term) => words(term)).map(stem))];
  // The sentence holding the most different terms; the earliest on a tie; the first sentence when none holds one.
  let at = 0;
  let best = 0;
  spans.forEach((span, index) => {
    const found = words(body.slice(span.start, span.end));
    const count = termStems.filter((term) => found.some((word) => matchesTerm(word, [term]))).length;
    if (count > best) { best = count; at = index; }
  });
  const first = spans[at]!;
  const next = spans[at + 1];
  const joined = next && first.end - first.start < 60 && next.end - first.start <= max ? { start: first.start, end: next.end } : first;
  return clip(body, joined, max);
}

/** Which of the terms a passage contains, in the terms' own order (shown as "mentions …"). */
export function matchedTerms(text: string, terms: readonly string[]): string[] {
  const found = words(text);
  return terms.filter((term) => {
    const parts = words(term).map(stem);
    return parts.length > 0 && parts.every((part) => found.some((word) => matchesTerm(word, [part])));
  });
}

/** What a profile's review list holds, as far as choosing quotes needs it. */
export interface QuotableReview {
  id: string;
  body: string;
  rating: number;
  publishedAt: string;
  /** relationship_disclosure: only reviews with none ('none' or absent) are quoted out of the list. */
  relationship?: string;
}

export interface ProfileQuote extends Quote { id: string; rating: number }

/** Fewest published reviews before a profile shows "What anglers say". */
export const MIN_REVIEWS_FOR_QUOTES = 3;

/**
 * 2-3 representative passages from a profile's published reviews, chosen by a fixed rule (no model): reviews with at least
 * 25 characters of text and no disclosed relationship are grouped by star rating; the groups are taken largest first (ties:
 * higher rating first), and round by round the newest review of each group is quoted, so the quotes follow how the ratings are
 * spread. Each quote is the opening of its review (an exact substring). Fewer than MIN_REVIEWS_FOR_QUOTES published reviews,
 * or fewer than two quotable ones: nothing.
 */
export function representativeQuotes(reviews: readonly QuotableReview[], total: number, max = 3): ProfileQuote[] {
  if (total < MIN_REVIEWS_FOR_QUOTES) return [];
  const eligible = reviews.filter((review) => typeof review.body === 'string' && review.body.trim().length >= 25 && (!review.relationship || review.relationship === 'none'));
  const newestFirst = (a: QuotableReview, b: QuotableReview): number => (a.publishedAt === b.publishedAt ? (a.id < b.id ? 1 : a.id > b.id ? -1 : 0) : a.publishedAt < b.publishedAt ? 1 : -1);
  const groups = new Map<number, QuotableReview[]>();
  for (const review of eligible) groups.set(review.rating, [...(groups.get(review.rating) ?? []), review]);
  const ordered = [...groups.entries()].sort((a, b) => b[1].length - a[1].length || b[0] - a[0]).map(([, list]) => [...list].sort(newestFirst));
  const picked: QuotableReview[] = [];
  for (let round = 0; picked.length < max && ordered.some((list) => list.length > round); round += 1) {
    for (const list of ordered) if (list[round] && picked.length < max) picked.push(list[round]!);
  }
  const quotes = picked.flatMap((review): ProfileQuote[] => {
    const quote = quoteFor(review.body, [], 180);
    return quote ? [{ ...quote, id: review.id, rating: review.rating }] : [];
  });
  return quotes.length >= 2 ? quotes : [];
}
