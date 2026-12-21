// Operator names inside a longer sentence.
//
// The deterministic search uses every content word of the question. A request such as
// "Email Marvin's Guide Service and ask if they have room for 4 on the Columbia next weekend"
// therefore matched nothing, although the operator is listed. These helpers pick out the spans
// that look like an operator's name so that each can be looked up on its own, and say whether the
// question asks for something Guide Finder cannot do (contact, booking, availability, prices).
import { nameKey, normalize } from './search';

/** Words that end a business name. A span ending in one is a candidate even in lower case. */
const BUSINESS_WORDS = ['guide service', 'guide services', 'guiding service', 'guide co', 'charters', 'charter', 'sportfishing', 'sport fishing', 'outfitters', 'outfitter', 'adventures', 'excursions', 'expeditions', 'fishing', 'guides', 'anglers', 'fly shop', 'lodge', 'outdoors', 'llc', 'inc'];
const BUSINESS_TEST = new RegExp(`\\b(?:${BUSINESS_WORDS.map((word) => word.replace(/ /g, '\\s+')).join('|')})\\b`, 'i');
const BUSINESS_END = new RegExp(`\\b(?:${BUSINESS_WORDS.map((word) => word.replace(/ /g, '\\s+')).join('|')})\\b`, 'gi');

/** Capitalised words that start a sentence or name a date, not an operator. */
const NOT_A_NAME = new Set(('i im ive id is are was were am be do does did can could would should will shall may might must have has had please hi hello hey thanks thank ok okay yes no not and or but if so then also ' +
  'email e mail call text message contact phone ask tell send book reserve confirm check find show give list get need want looking search who what where when which why how whats wheres whos ' +
  'the a an my our your their his her its this that these those there here any some two three four five six ' +
  'you we they he she it me us them as now reply booked test rules with for from at on in to by about into onto via through per booking bookings trip trips room space spot spots people ' +
  'january february march april may june july august september october november december jan feb mar apr jun jul aug sep sept oct nov dec ' +
  'monday tuesday wednesday thursday friday saturday sunday today tomorrow tonight weekend week month year ' +
  'rate guide finder bookingbot').split(' '));

/** Words too common in business names to identify one on their own. */
const GENERIC_NAME_WORDS = new Set(('guide guides guided guiding service services charter charters fishing fish sportfishing sport outfitter outfitters adventures adventure excursions expeditions anglers ' +
  'co company llc inc the and of a an captain capt trips trip boat boats tours tour outdoors lodge fly shop').split(' '));

const JOINING = new Set(['the', 'and', 'of', 'a', 'an']);

const ACTION = /\b(?:e-?mail|call|phone|text|message|contact|reach|book(?:ing|ed|s)?|reserv(?:e|ation|ations)|hold|schedule|availab(?:le|ility)|openings?|room\s+for|confirm(?:ation)?|deposit|pay(?:ment)?|price|prices|cost|costs|rate|rates|how\s+much)\b/i;

/** True when the question asks Guide Finder to contact, book, check availability or quote a price. */
export function asksForAction(question: string): boolean {
  return ACTION.test(question);
}

/** Patch 18: the one plain sentence that opens the answer to a booking, contact or price request in search mode (no model). */
export const BOOKING_LEAD = "Rate Your Guide doesn't book trips or share contact details \u2014 here are guides that match, with links to their own sites.";
/** The same opening when nothing matched: it does not promise guides. */
/** The same request when a matching guide's owner takes trip requests (migration 69): still one plain sentence, naming that guide. */
export const bookingLeadTripRequest = (guideName: string): string =>
  `Rate Your Guide doesn't book trips, but ${guideName} takes trip requests here \u2014 fill in the form on its card and it goes to that guide only.`;
export const BOOKING_LEAD_NO_MATCH = "Rate Your Guide doesn't book trips or share contact details; it can only show listings, with links to each guide's own site.";

/** The question with the booking, contact and price words (and the filler that goes with them) taken out, so the rest can be searched: "book a trip with Shea Fisher" -> "Shea Fisher". */
export function withoutAction(question: string): string {
  return question
    .replace(new RegExp(ACTION.source + '(?:\\s+(?:me|us|a|an|the|to|with|for|trip|trips|day|of|about|their|his|her|number|info|details|information))*', 'gi'), ' ')
    .replace(/\b(?:please|can you|could you|i want to|i would like to|i'd like to|i need to|how|do you|does|is|are)\b/gi, ' ')
    .replace(/\s+/g, ' ').replace(/^[\s,.;:!?-]+|[\s,.;:!?-]+$/g, '').trim();
}

export const CANNOT_ACT = 'Guide Finder cannot contact operators, make or confirm bookings, or check availability or prices; the operator\'s own linked page is the place for that.';

/** The content words of a candidate name: lower case, no punctuation, generic business words removed. */
export function significantWords(name: string): string[] {
  return normalize(name).split(' ').filter((word) => word && !GENERIC_NAME_WORDS.has(word) && !/^\d+$/.test(word));
}

const clean = (span: string): string => span.replace(/\s+/g, ' ').replace(/^[\s,.;:!?'"“”‘’()-]+|[\s,.;:!?"“”()-]+$/g, '').replace(/[’']s$/i, '').trim();

export interface NameCandidate {
  text: string;
  /** quoted: in quotation marks. business: ends in a business word. proper: a run of capitalised words. */
  source: 'quoted' | 'business' | 'proper';
}

/** Words that open a sentence and are never the first word of a name ("Does All Star ...", "Book Waubay Lake ..."). */
const STARTERS = new Set(('is are was were am do does did can could would should will shall may might must have has had please hi hello hey thanks thank ok okay yes no and or but if so then also ' +
  'email e mail call text message contact phone ask tell send book reserve confirm check find show give list get need want looking search who what where when which why how whats wheres whos ' +
  'i im ive id you we they he she it me us them').split(' '));

/**
 * Spans of the question that may be an operator's name:
 *   1. quoted text;
 *   2. a run of capitalised words ("Mark Coleman", "All Star Fishing Charters", "D&H Sport Fishing"),
 *      whole and, around "of", each side ("Danny Houfek of D&H Sport Fishing");
 *   3. the words leading up to a business word, in any case ("marvins guide service").
 * A span is never shortened from inside: "All Star Fishing Charters" does not also yield "Star Fishing".
 * Only an opening sentence word ("Does", "Book") and trailing date words are taken off.
 * The caller accepts a candidate only when a listing's whole name equals it (sameName).
 */
export function nameCandidates(question: string, max = 8): NameCandidate[] {
  const found: NameCandidate[] = [];
  const add = (raw: string, source: NameCandidate['source']): void => {
    const text = clean(raw);
    if (text.length < 2 || text.length > 60) return;
    const words = significantWords(text);
    if (words.length === 0 || words.every((word) => NOT_A_NAME.has(word))) return;
    if (!found.some((other) => nameKey(other.text) === nameKey(text))) found.push({ text, source });
  };

  for (const match of question.matchAll(/["“]([^"“”]{2,60})["”]|(?:^|\s)'([^']{2,60})'(?=\s|[.,!?]|$)/g)) add(match[1] ?? match[2] ?? '', 'quoted');

  // 2. Capitalised runs. "&" may sit inside a word ("D&H") or between words; "of", "and", "the" may join.
  const word = "(?:[A-Z][\\w.’'&-]*|[A-Z]\\.)";
  const proper = new RegExp(`${word}(?:\\s+(?:(?:of|and|&|the|de|del|la)\\s+)?${word})*`, 'g');
  for (const match of question.matchAll(proper)) {
    const words = match[0].split(/\s+/);
    while (words.length > 0 && STARTERS.has(normalize(words[0]!))) words.shift();
    while (words.length > 0 && NOT_A_NAME.has(normalize(words[words.length - 1]!))) words.pop();
    if (words.length === 0) continue;
    const span = words.join(' ');
    const parts = span.split(/\s+of\s+/);
    const isName = (text: string): boolean => text.split(/\s+/).length >= 2 || BUSINESS_TEST.test(text) || /&/.test(text);
    if (isName(span)) add(span, 'proper');
    if (parts.length > 1) for (const part of parts) if (isName(part)) add(part, 'proper');
  }

  // 3. Up to five words before a business word. A lower-case lead stops at a word that cannot be part of a name.
  for (const match of question.matchAll(BUSINESS_END)) {
    const end = (match.index ?? 0) + match[0].length;
    const before = question.slice(0, match.index ?? 0).split(/\s+/).filter(Boolean);
    const lead: string[] = [];
    while (before.length > 0 && lead.length < 5) {
      const candidate = before.pop()!;
      const bare = normalize(candidate);
      const capital = /^[A-Z]/.test(candidate);
      if (!bare || /[.,;:!?]$/.test(candidate)) break;
      if (!JOINING.has(bare) && (capital ? STARTERS.has(bare) && before.length === 0 : NOT_A_NAME.has(bare) || lead.some((later) => /^[A-Z]/.test(later)))) break;
      lead.unshift(candidate);
    }
    while (lead.length > 0 && JOINING.has(normalize(lead[0]!))) lead.shift();
    if (lead.length > 0) add(`${lead.join(' ')} ${question.slice(match.index ?? 0, end)}`, 'business');
  }
  return found.slice(0, max);
}

/**
 * True when one of the listing's own name fields is this name, whole: the same words in the same
 * order after nameKey() ("&" as "and", punctuation, a legal suffix). A name that is only part of the
 * listing's name, or that shares a word with it, is not a match.
 */
export function sameName(candidate: string, fields: readonly (string | undefined)[]): boolean {
  const key = nameKey(candidate);
  return key !== '' && fields.some((field) => field !== undefined && nameKey(field) === key);
}
