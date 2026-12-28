// Types and label constants shared by the server code and the browser panel.
//
// This file imports nothing, so the client component can import from it
// without pulling the listing index (1.3 MB, server only) into the bundle.

export type LocationKind = 'departure' | 'base' | 'service-area' | 'locality';
export type SourceKind = 'official' | 'marketplace' | 'tourism-directory' | 'state-directory';

export const LOCATION_KINDS: readonly LocationKind[] = ['departure', 'base', 'service-area', 'locality'];
export const SOURCE_KINDS: readonly SourceKind[] = ['official', 'marketplace', 'tourism-directory', 'state-directory'];

/** Same wording as the state pages. A locality is never presented as a departure point. */
export const LOCATION_LABEL: Readonly<Record<LocationKind, string>> = {
  departure: 'Trip departure',
  base: 'Operator base',
  'service-area': 'Service area',
  locality: 'Listed locality',
};
export const LOCALITY_CAVEAT = 'not a confirmed departure';

export const SOURCE_LABEL: Readonly<Record<SourceKind, string>> = {
  official: 'Official website',
  marketplace: 'Marketplace listing',
  'tourism-directory': 'Tourism directory listing',
  'state-directory': 'State directory listing',
};

/**
 * Wording follows the state pages of the current overlay (national-overlay-v3): the data comes from the
 * page a listing links to, which is not always the operator's own site.
 */
export const SPECIES_LINE_LABEL = 'Species listed on the linked page';
export const WATER_LINE_LABEL = 'Water types listed on the linked page';
export const SPECIES_FOOTNOTE = 'Species and water types come from each listing’s linked page and are not verified by Rate Your Guide.';

/** Where a card comes from, in the words shown on it. */
export const ORIGIN_LABEL: Readonly<Record<'market' | 'directory', string>> = {
  market: 'State page listing',
  directory: 'Oregon and Washington guide search',
};

/** The words the directory search page itself uses for a published rating summary. */
export const NO_REVIEWS_TEXT = 'No reviews yet';

/**
 * A listing card exactly as the UI may show it. Built only from retrieved rows (index rows or
 * rows the Oregon / Washington directory search returned), never from model output.
 */
export interface Card {
  operatorEvidence?: { url: string; checked: string; details: string[] };
  /** Stable key: "<market slug>/<listing id>", or "directory/<profile id>" for the Oregon / Washington directory. */
  key: string;
  origin: 'market' | 'directory';
  /** ORIGIN_LABEL[origin]: every card says which source it came from. */
  originLabel: string;
  /** Directory cards only: a guide profile, or a charter offering that has no profile page. */
  directoryKind?: 'profile' | 'charter-offering';
  /** Directory cards only: the business name shown under the guide's name. */
  business?: string;
  /** Directory cards: labelled lines in the directory's own wording ("Fishing", "Waters", "Departure ports"). Any card (patch 35): a
   *  first "From the captain" line with the published captain facts the question matched. */
  /** `unverified`: a claim read from a public page, not verified by Rate Your Guide; the label says so and is always shown. */
  details?: { label: string; value: string; unverified?: true }[];
  /**
   * Directory cards only, and only when the directory page itself shows ratings: the published
   * review summary in the page's own words ("4.7 out of 5, 3 published reviews" or "No reviews yet").
   */
  rating?: { text: string; count: number; average?: string };
  name: string;
  vessel?: string;
  state: string;
  /** Internal link to the card on the state page (the h3 anchor the page renders). */
  href: string;
  /** The state page itself. */
  stateHref: string;
  region: { title: string; href: string };
  locations: { kind: LocationKind; label: string; value: string; caveat?: string }[];
  /** The listing's own labelled source links. */
  sources: { kind: SourceKind; label: string; url: string }[];
  /** Labels of the species the listing's linked page lists. Absent means "no species information", not "does not fish for it". */
  species?: string[];
  /** Labels of the water types the listing's linked page lists. */
  waterTypes?: string[];
  /**
   * Why this listing is in the answer (lib/guide-finder/trip.ts matchReasons): each line repeats something this card
   * shows, matched to what the visitor asked for. Built by the site, never by the model.
   */
  reasons?: string[];
  /**
   * Present only when the listing's approved owner switched on "Receive trip requests" (migration 69). The form under
   * the card sends these ids to POST /api/trip-requests; the guide's contact details are never part of a card.
   */
  tripRequest?: { listing: { jurisdiction: 'OR' | 'WA' | 'US'; sourceId: string }; profilePath: string };
}

/** Trip details the visitor already gave in the conversation; the trip request form starts with them. */
export interface TripDraft {
  dates?: string;
  partySize?: number;
  experience?: 'first-time' | 'some' | 'experienced';
  species?: string;
  tripType?: string;
}

export interface CitedCard extends Card { ref: string }

export type SearchStatus =
  | 'ok'
  | 'no_match' // the place is covered (or no state was given) but nothing matched
  | 'no_coverage' // a US state with no published listings
  | 'directory_only' // Oregon / Washington: use the directory search (search_directory)
  | 'not_indexed' // registered market whose cards are missing from this index
  | 'needs_place' // a request for a guide with no place in it: `message` is the one clarifying question
  | 'invalid';

/** An internal link offered under a result ("All 671 Florida listings"). */
export interface FinderLink { href: string; label: string }

/** A question worth asking next. The site checked that the search it leads to has results. */
export interface FollowupChip { label: string; question: string; count: number }

export type FinderMode = 'assistant' | 'search';

/** One line of the NDJSON stream from POST /api/guide-finder. */
export type StreamEvent =
  /** `conversation`: the id this exchange is saved under (when conversations are saved); the panel sends it back with the next question. */
  | { type: 'meta'; mode: FinderMode; notice?: string; conversation?: string }
  | { type: 'text'; delta: string }
  /** The assistant failed mid-answer: discard the text so far, a search result follows. */
  | { type: 'reset'; mode: 'search'; notice: string }
  | { type: 'cards'; cards: CitedCard[]; total: number; links: FinderLink[]; speciesShown: boolean }
  /** The same question as a /search view, and checked follow-up questions. Built by the site, after the cards. */
  | { type: 'extras'; searchLink?: FinderLink; followups: FollowupChip[] }
  /** Patch 53: the site's own published wording that answers a question about Rate Your Guide itself (site-knowledge.ts). */
  | { type: 'site'; facts: SiteFactCard[] }
  /** Patch 54: exact passages of published angler reviews that answer the question (lib/guide-finder/reviews.ts), built by the site. */
  | { type: 'quotes'; quotes: ReviewQuote[]; note?: string }
  /**
   * At least one card takes trip requests. `draft` fills its form with what the visitor already said. `open`: the
   * visitor asked to book, contact or check dates, so the panel opens the form on the first of `refs`.
   * Nothing is sent until the visitor presses Send.
   */
  | { type: 'trip'; refs: string[]; draft: TripDraft; open: boolean }
  | { type: 'done' };

/** A finished answer, as the server-rendered /guide-finder page hands it to the panel. */
export interface FinderResult {
  /** Cards that take trip requests and the trip details in the question (the server-rendered twin of the `trip` stream event). */
  trip?: { refs: string[]; draft: TripDraft; open: boolean };
  question: string;
  mode: FinderMode;
  text: string;
  cards: CitedCard[];
  total: number;
  links: FinderLink[];
  speciesShown: boolean;
  operatorMatched?: boolean;
  /** The answer came from agency pages (fishery-knowledge.ts): show its links, which include the regulations page. */
  fisheryMatched?: boolean;
  notice?: string;
  searchLink?: FinderLink;
  followups?: FollowupChip[];
  /** Patch 53: site facts shown under the answer. */
  facts?: SiteFactCard[];
  /** Patch 54: exact passages of published angler reviews, shown under the answer. */
  quotes?: ReviewQuote[];
  /** Patch 54: why part of the question was not searched (personal traits). */
  quotesNote?: string;
  /** Patch 56: where to browse when the ask-anything line found nothing at all (the state page, or every state). */
  browse?: FinderLink;
  /** Patch 56: the agencies' readings for a conditions question (lib/conditions PlaceConditions), shown with their sources. */
  conditions?: ConditionsShown;
  /** Patch 56: the /search query behind a conditions answer's guides (scope name and text), so /search lists the same guides. */
  guidesQuery?: { scope: string; text: string };
}

/**
 * Patch 54. One passage of one published angler review, built on the server from the review row (never from model output).
 * `text` is an exact substring of the review as the profile shows it; `truncated` means it is shown with an ellipsis.
 */
export interface ReviewQuote {
  reviewId: string;
  guideName: string;
  /** State of the guide's profile. */
  state?: string;
  /** The guide's profile page. */
  profileHref: string;
  /** The review itself on that page (#review-<id>). */
  reviewHref: string;
  /** The reviewer's overall star rating, 1-5. */
  rating: number;
  text: string;
  truncated?: true;
  /** The question's words this passage contains. */
  matched: string[];
  /** The ref of the guide's card in this answer, when the card is shown. */
  ref?: string;
}

/**
 * Patch 53. One answer about the site itself, in the site's own published wording (for-guides, plans, terms,
 * privacy and about pages), built on the server by lib/guide-finder/site-knowledge.ts, never from model output.
 */
export interface SiteFactCard {
  id: string;
  title: string;
  lines: string[];
  href: string;
  linkLabel: string;
}

export const MAX_QUESTION_CHARS = 300;

/**
 * Patch 56: the conditions behind a conditions answer, as lib/conditions (PlaceConditions) builds them from the agencies' answers.
 * Written out here because this file imports nothing; lib/conditions' type is assignable to it and back (checked by tsc where
 * engine.ts stores one and AskAnswer.tsx reads one).
 */
export interface ConditionsShown {
  readonly place: Readonly<{ key: string; label: string; state: 'OR' | 'WA' | 'FL' | 'TX' | 'LA' | 'AK' | 'MI' | 'NC'; kind: 'state' | 'water' | 'coast' }>;
  readonly tz: string;
  readonly generatedAt: string;
  readonly available: boolean;
  readonly rivers: Readonly<{ site: string; name: string; url: string; cfs?: number; feet?: number; time: string }>[];
  readonly tides: Readonly<{ station: string; name: string; url: string; events: Readonly<{ type: 'high' | 'low'; local: string; feet: number }>[] }>[];
  readonly forecast?: Readonly<{ label: string; url: string; updated?: string; periods: Readonly<{ name: string; short: string; temperature?: number; unit?: string; wind?: string }>[] }>;
  readonly regulations: readonly Readonly<{ label: string; url: string }>[];
}
