// Trip requests in Guide Finder (migration 69, lib/trip-requests).
//
// What this file adds to an answer, all built by the site from retrieved rows and the visitor's own words, never from
// model output:
//   - `reasons` on each card: why this listing is in the answer (the fish, water or place asked for that its own card
//     shows, the captain's own facts, its published review summary).
//   - `tripRequest` on cards whose approved owner switched on "Receive trip requests".
//   - a trip draft: the trip details the visitor already gave (dates, group size, experience, fish), so the form under
//     the answer starts filled in and the assistant asks only for what is missing.
//
// A request is sent by POST /api/trip-requests, and only after the visitor presses "Send to <guide>" on the form.
// Nothing here sends anything.
import type { AnglerPreferences } from './conversation';
import { conversationSearch } from './conversation';
import { asksForAction } from './names';
import type { ChatTurn } from './provider';
import type { CatalogSearch } from './search';
import { normalize } from './search';
import { plainLabel } from './species';
import type { Card, CitedCard, TripDraft } from './types';
import { cardListing, cardProfilePath, listingKey } from '../trip-requests/core.mjs';

export const MAX_REASONS = 4;
const clip = (text: string, max: number): string => (text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`);
const has = (hay: string, needle: string): boolean => needle.length >= 3 && ` ${hay} `.includes(` ${needle} `);

/** Words that say the visitor wants to arrange a trip, beyond the booking words names.ts already knows. */
const TRIP_INTENT = /\b(?:trip request|request (?:a|the|this) trip|send (?:a |the |my )?(?:request|inquiry|enquiry|message)|inquir(?:e|y)|enquir(?:e|y)|get in touch|reach out|availab(?:le|ility)|open dates?|set (?:it|this|a trip) up|plan (?:a|my|our) trip|i(?:'d| would) like to go|we(?:'d| would) like to go|sign me up)\b/i;
export function wantsTrip(question: string, history: readonly ChatTurn[] = []): boolean {
  if (asksForAction(question) || TRIP_INTENT.test(question)) return true;
  // "yes" to the assistant's offer of a trip request.
  const last = history[history.length - 1];
  return Boolean(last && last.role === 'assistant' && /trip request/i.test(last.text) && /^\s*(?:yes|yeah|yep|sure|ok(?:ay)?|please|do it|let'?s do (?:it|that))\b/i.test(question));
}

const MONTH = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const DATES = new RegExp([
  // "July 12", "July 12-14", "July 12th to 15th", "mid July", "early August 2027"
  `\\b(?:(?:early|mid|late|end of|beginning of|first week of|second week of|third week of|last week of)[ -])?${MONTH}\\.?(?: \\d{1,2}(?:st|nd|rd|th)?(?: ?(?:-|–|to|through|thru) ?(?:${MONTH}\\.? )?\\d{1,2}(?:st|nd|rd|th)?)?)?(?:,? 20\\d{2})?\\b`,
  // "12 July", "the 4th of July"
  `\\b(?:the )?\\d{1,2}(?:st|nd|rd|th)?(?: of)? ${MONTH}\\b`,
  // "7/12", "7/12/2027", "7/12-7/14"
  `\\b\\d{1,2}/\\d{1,2}(?:/\\d{2,4})?(?: ?(?:-|–|to) ?\\d{1,2}/\\d{1,2}(?:/\\d{2,4})?)?\\b`,
  // "next weekend", "this Saturday", "tomorrow", "Labor Day weekend", "next week", "this summer"
  `\\b(?:(?:this|next|the coming) (?:weekend|week|month|spring|summer|fall|autumn|winter|monday|tuesday|wednesday|thursday|friday|saturday|sunday)|tomorrow|(?:memorial|labor|independence) day(?: weekend)?|fourth of july|thanksgiving(?: weekend)?|spring break)\\b`,
].join('|'), 'i');
/** A month name alone is ambiguous ("may", "march"): accept it only with a day, a qualifier or a leading "in/during". */
function datesIn(text: string): string | undefined {
  const match = DATES.exec(text);
  if (!match) return undefined;
  const found = match[0].trim();
  if (new RegExp(`^${MONTH}\\.?$`, 'i').test(found)) {
    const before = text.slice(Math.max(0, match.index - 12), match.index).toLowerCase();
    if (!/\b(?:in|during|for|this|next|around|sometime in) $/.test(before)) return undefined;
  }
  return clip(found, 120);
}
const PARTY_WORDS = /\b(?:for|party of|group of|take|accommodate|we are|we have|there are)\s+\d{1,2}\b(?![ -]*(?:hours?|days?|nights?))(?:\s+(?:people|persons?|passengers|anglers|guests|adults|kids|of us))?|\b\d{1,2}\s+(?:of us|people|passengers|anglers|guests)\b/gi;
const EXPERIENCE_WORDS = /\b(?:first[ -]tim(?:e|ers?)(?: fishing| anglers?)?|never (?:been )?fish(?:ed|ing)?(?: before)?|beginners?|novices?|new to fishing|no experience|(?:some|a (?:little|bit of)) (?:fishing )?experience|experienced (?:angler|fisherm[ae]n)s?)\b/gi;
/**
 * The question without the trip details in it (dates, group size, experience). Those are for the guide, not search
 * words: "tarpon in Islamorada for 4 people on July 12" is a search for tarpon in Islamorada.
 */
export function withoutTripDetails(question: string): string {
  let rest = question.replace(PARTY_WORDS, ' ').replace(EXPERIENCE_WORDS, ' ');
  for (let guard = 0; guard < 4; guard += 1) {
    const found = datesIn(rest);
    if (!found) break;
    rest = rest.replace(found, ' ');
  }
  return rest.replace(/\b(?:on|for|from|around|during|sometime in|in)\s*(?=[,.;?!]|\s*$)/gi, ' ').replace(/\s*[,;]\s*(?=[,;.?!]|$)/g, ' ').replace(/\s+/g, ' ').replace(/\s+([.?!])/g, '$1').trim();
}
function experienceIn(text: string): TripDraft['experience'] | undefined {
  if (/\b(?:first[ -]tim(?:e|ers?)|never (?:been )?fish(?:ed|ing)?|beginners?|novices?|new to fishing|no experience|(?:my|our|the|with) (?:kids?|children|son|daughter|grandkids?|grandchildren))\b/i.test(text)) return 'first-time';
  if (/\b(?:experienced|avid|seasoned|expert|serious) (?:angler|fisherm[ae]n|fly ?fisher|fisher)s?\b|\bfish(?:ed)? (?:a lot|often|for years|all my life)\b/i.test(text)) return 'experienced';
  if (/\b(?:some|a (?:little|bit of)) (?:fishing )?experience\b|\bfished (?:a few times|before)\b|\bintermediate\b/i.test(text)) return 'some';
  return undefined;
}
function tripTypeIn(text: string, preferences: AnglerPreferences): string | undefined {
  const parts: string[] = [];
  const hours = preferences.durationHours;
  if (/\bhalf[ -]day\b/i.test(text)) parts.push('Half day');
  else if (/\bfull[ -]day\b|\ball day\b/i.test(text)) parts.push('Full day');
  else if (hours) parts.push(`${hours} hours`);
  if (preferences.overnight) parts.push('Overnight');
  if (/\bfly[ -]?fishing\b/i.test(text)) parts.push('Fly fishing');
  if (/\b(?:drift ?boat|float trip)\b/i.test(text)) parts.push('Float trip');
  if (/\b(?:offshore|deep[ -]sea)\b/i.test(text)) parts.push('Offshore');
  else if (/\binshore\b/i.test(text)) parts.push('Inshore');
  return parts.length ? parts.join(', ') : undefined;
}

/** The trip details the visitor's own messages already give. Later messages win; nothing is guessed. */
export function tripDraft(question: string, history: readonly ChatTurn[], catalog: CatalogSearch): TripDraft {
  const { preferences } = conversationSearch(question, history, catalog);
  const said = [...history.filter((turn) => turn.role === 'user').map((turn) => turn.text), question];
  const draft: TripDraft = {};
  for (const text of said) {
    const dates = datesIn(text);
    if (dates) draft.dates = dates;
    const experience = experienceIn(text);
    if (experience) draft.experience = experience;
    const tripType = tripTypeIn(text, preferences);
    if (tripType) draft.tripType = tripType;
  }
  if (preferences.partySize && preferences.partySize <= 60) draft.partySize = preferences.partySize;
  if (preferences.species?.length) draft.species = clip(preferences.species.map(plainLabel).join(', '), 120);
  return draft;
}
export const REQUIRED_TRIP_DETAILS = ['dates', 'partySize', 'experience'] as const;
export const missingTripDetails = (draft: TripDraft): string[] =>
  REQUIRED_TRIP_DETAILS.filter((key) => draft[key] === undefined).map((key) => (key === 'partySize' ? 'group size' : key === 'experience' ? 'experience level' : 'dates'));

/**
 * Why this listing is in the answer, in the listing's own published terms. Every reason repeats something the card
 * itself shows, matched to what the visitor asked for; a listing with nothing to point to gets no reasons.
 */
export function matchReasons(card: Card, question: string, history: readonly ChatTurn[], catalog: CatalogSearch): string[] {
  const { preferences } = conversationSearch(question, history, catalog);
  const said = [...history.filter((turn) => turn.role === 'user').map((turn) => turn.text), question].join(' . ');
  const asked = catalog.extract(said);
  const lines = (card.details ?? []).filter((line) => !/^(?:other names|oregon registration)/i.test(line.label));
  const lineText = normalize(lines.map((line) => line.value).join(' . '));
  const reasons: string[] = [];
  const add = (reason: string): void => { if (reasons.length < MAX_REASONS && !reasons.includes(reason)) reasons.push(reason); };

  // The fish asked for.
  const listed = new Set((card.species ?? []).map((label) => plainLabel(label)));
  const fish = asked.species.filter((term) => listed.has(plainLabel(term.label)) || has(lineText, normalize(term.asked)) || has(lineText, normalize(plainLabel(term.label))));
  if (fish.length > 0) {
    const names = [...new Set(fish.map((term) => plainLabel(term.label)))].slice(0, 3).join(', ');
    add(card.origin === 'market' ? `Its linked page lists ${names}` : `Its profile lists ${names}`);
  }
  // The water type asked for.
  const waters = new Set((card.waterTypes ?? []).map((label) => label.toLowerCase()));
  const water = asked.waterTypes.filter((term) => waters.has(term.label.toLowerCase()));
  if (water.length > 0) add(`Water type on its linked page: ${[...new Set(water.map((term) => term.label))].slice(0, 2).join(', ')}`);
  // The place asked for: a location line, the region, or a directory "Waters" / "Departure ports" line that names it.
  const place = normalize(preferences.place ?? catalog.placeNamed(question) ?? '');
  if (place) {
    const location = card.locations.find((item) => has(normalize(item.value), place));
    const detail = lines.find((line) => /water|port|area|river|lake|bay/i.test(line.label) && has(normalize(line.value), place));
    if (location) add(`${location.label}: ${clip(location.value, 80)}${location.caveat ? ` (${location.caveat})` : ''}`);
    else if (detail) add(`${detail.label}: ${clip(detail.value, 100)}`);
    else if (has(normalize(card.region.title), place)) add(`Listed under ${card.region.title}`);
  }
  if (reasons.length === 0 || !place) {
    const state = preferences.state ?? catalog.parseQuery(question).state;
    if (state && card.state.split(' and ').includes(state)) add(`Listed in ${state}`);
  }
  // What the owner said about their own trips.
  const captain = lines.find((line) => /^from the captain/i.test(line.label));
  if (captain) add(`From the captain: ${clip(captain.value, 120)}`);
  // What its own website advertises that the question matched.
  const evidence = card.operatorEvidence?.details[0];
  if (evidence) add(`Its website advertises: ${clip(evidence, 120)}`);
  if (card.rating && card.rating.count > 0) add(`Published reviews: ${card.rating.text}`);
  return reasons;
}

export interface TripContext {
  /** "J:sourceId" of every listing whose owner accepts trip requests. */
  accepting: ReadonlySet<string>;
}

/** Adds `reasons` and, for a listing that accepts trip requests, `tripRequest` to each card. Input cards are not changed. */
export function decorateCards(cards: readonly CitedCard[], question: string, history: readonly ChatTurn[], catalog: CatalogSearch, trip?: TripContext): CitedCard[] {
  return cards.map((card) => {
    const listing = trip ? cardListing(card) : null;
    const profilePath = listing ? cardProfilePath(card) : null;
    const accepts = Boolean(listing && profilePath && trip?.accepting.has(listingKey(listing)));
    const reasons = matchReasons(card, question, history, catalog);
    return {
      ...card,
      ...(reasons.length > 0 || accepts ? { reasons: accepts ? [...reasons.slice(0, MAX_REASONS - 1), 'Takes trip requests through Rate Your Guide'] : reasons } : {}),
      ...(accepts && listing && profilePath ? { tripRequest: { listing: { jurisdiction: listing.jurisdiction as 'OR' | 'WA' | 'US', sourceId: listing.sourceId }, profilePath } } : {}),
    };
  });
}

export const acceptsTripRequests = (card: Card, trip: TripContext | undefined): boolean => {
  const listing = trip ? cardListing(card) : null;
  return Boolean(listing && cardProfilePath(card) && trip?.accepting.has(listingKey(listing)));
};

/** Rules added to the system prompt only on deployments where trip requests are switched on. */
export const TRIP_RULES = `## Trip requests
Some guides have switched on trip requests. When the message carries a <trip_request> block, the listings named in listings_that_accept_trip_requests can receive a trip request through this site: the site (not you) shows a "Request a trip" form on that listing's card, the angler fills it in and presses Send, and only then does the site email that one guide. This is the single exception to "you cannot contact operators or pass messages".
- When the angler wants to book, contact, price or check dates with a listing named there, say in one sentence that they can send that guide a trip request with the form on its card. Then, if trip_details_missing is not empty, ask for those details in one short question (dates, group size, experience level). If nothing is missing, say the form is filled in and ready to review.
- Never say a request was sent or will be sent, never promise a reply, a price or a date, and never offer a trip request for a listing that is not named in the block. For every other listing the angler still books through the operator's own linked page.
- Do not ask for a name, email or phone number: the form collects the angler's contact details itself. If the angler types contact details, do not repeat them.
- When the angler has no booking intent, answer as usual; you may add one short closing sentence that the named listings take trip requests.`;

/** The <trip_request> block: which retrieved rows accept requests, and what the angler has already said. Site data. */
export function renderTripBlock(refs: readonly string[], draft: TripDraft): string {
  return JSON.stringify({
    listings_that_accept_trip_requests: refs,
    trip_details_known: draft,
    trip_details_missing: missingTripDetails(draft),
  });
}
