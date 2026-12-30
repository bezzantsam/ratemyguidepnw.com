// Places the published listings do not cover, and where the nearest covered listings are.
//
// The catalog is US states only. Without this list a question about "British Columbia" was matched
// on the one word it shared with a covered place ("Columbia, Kentucky"). A place named here is
// answered with "no published coverage", and the neighbouring covered states are offered as
// alternatives that are labelled as such, never as matches.
//
// Hand-written and deliberately short: countries and regions anglers ask about, the Canadian
// provinces, and large US cities (so "Chicago" is never answered with "East Chicago, Indiana").
// Oregon and Washington cities are not listed: the guide directory answers for those.
// A name that is also a locality in the catalog, or part of a longer place name there, is left to
// the ordinary search (see CatalogSearch.outsidePlace).

export interface OutsidePlace {
  /** As written to the angler. */
  label: string;
  kind: 'abroad' | 'city';
  /** US states to offer, nearest first. For a city: its own state. */
  near: readonly string[];
}

const abroad = (label: string, ...near: string[]): OutsidePlace => ({ label, kind: 'abroad', near });
const city = (label: string, state: string): OutsidePlace => ({ label, kind: 'city', near: [state] });

const CANADA_BORDER = ['Washington', 'Montana', 'Minnesota', 'Michigan', 'New York', 'Maine'];
const MEXICO_BORDER = ['California', 'Arizona', 'Texas'];

/** Keyed by the normalised name (lower case, no punctuation). */
export const OUTSIDE_PLACES: ReadonlyMap<string, OutsidePlace> = new Map<string, OutsidePlace>([
  ['canada', abroad('Canada', ...CANADA_BORDER)],
  ['british columbia', abroad('British Columbia', 'Washington', 'Alaska', 'Idaho', 'Montana')],
  ['vancouver island', abroad('Vancouver Island', 'Washington', 'Alaska')],
  ['alberta', abroad('Alberta', 'Montana', 'Idaho')],
  ['saskatchewan', abroad('Saskatchewan', 'Montana', 'North Dakota')],
  ['manitoba', abroad('Manitoba', 'North Dakota', 'Minnesota')],
  ['ontario', abroad('Ontario', 'Minnesota', 'Michigan', 'New York', 'Ohio')],
  ['quebec', abroad('Quebec', 'New York', 'Vermont', 'New Hampshire', 'Maine')],
  ['new brunswick', abroad('New Brunswick', 'Maine')],
  ['nova scotia', abroad('Nova Scotia', 'Maine')],
  ['prince edward island', abroad('Prince Edward Island', 'Maine')],
  ['newfoundland', abroad('Newfoundland', 'Maine')],
  ['labrador', abroad('Labrador', 'Maine')],
  ['yukon', abroad('Yukon', 'Alaska')],
  ['northwest territories', abroad('the Northwest Territories', 'Alaska')],
  ['nunavut', abroad('Nunavut')],
  ['mexico', abroad('Mexico', ...MEXICO_BORDER)],
  ['baja', abroad('Baja California', 'California', 'Arizona')],
  ['baja california', abroad('Baja California', 'California', 'Arizona')],
  ['cabo', abroad('Cabo San Lucas', 'California')],
  ['cabo san lucas', abroad('Cabo San Lucas', 'California')],
  ['cancun', abroad('Cancun', 'Florida', 'Texas')],
  ['puerto vallarta', abroad('Puerto Vallarta', 'California', 'Texas')],
  ['bahamas', abroad('the Bahamas', 'Florida')],
  ['bimini', abroad('Bimini', 'Florida')],
  ['cuba', abroad('Cuba', 'Florida')],
  ['caribbean', abroad('the Caribbean', 'Florida')],
  ['puerto rico', abroad('Puerto Rico', 'Florida')],
  ['virgin islands', abroad('the Virgin Islands', 'Florida')],
  ['bermuda', abroad('Bermuda', 'North Carolina')],
  ['belize', abroad('Belize')],
  ['costa rica', abroad('Costa Rica')],
  ['guatemala', abroad('Guatemala')],
  ['panama', abroad('Panama')],
  ['argentina', abroad('Argentina')],
  ['patagonia', abroad('Patagonia')],
  ['chile', abroad('Chile')],
  ['brazil', abroad('Brazil')],
  ['iceland', abroad('Iceland')],
  ['norway', abroad('Norway')],
  ['ireland', abroad('Ireland')],
  ['scotland', abroad('Scotland')],
  ['england', abroad('England')],
  ['united kingdom', abroad('the United Kingdom')],
  ['new zealand', abroad('New Zealand')],
  ['australia', abroad('Australia')],
  ['japan', abroad('Japan')],
  ['guam', abroad('Guam', 'Hawaii')],
  // Large US cities. Used only when the catalog has no listing located in the city itself.
  ['chicago', city('Chicago', 'Illinois')],
  ['new york city', city('New York City', 'New York')],
  ['los angeles', city('Los Angeles', 'California')],
  ['houston', city('Houston', 'Texas')],
  ['phoenix', city('Phoenix', 'Arizona')],
  ['philadelphia', city('Philadelphia', 'Pennsylvania')],
  ['san antonio', city('San Antonio', 'Texas')],
  ['dallas', city('Dallas', 'Texas')],
  ['austin', city('Austin', 'Texas')],
  ['denver', city('Denver', 'Colorado')],
  ['las vegas', city('Las Vegas', 'Nevada')],
  ['atlanta', city('Atlanta', 'Georgia')],
  ['boston', city('Boston', 'Massachusetts')],
  ['detroit', city('Detroit', 'Michigan')],
  ['minneapolis', city('Minneapolis', 'Minnesota')],
  ['st louis', city('St. Louis', 'Missouri')],
  ['nashville', city('Nashville', 'Tennessee')],
  ['memphis', city('Memphis', 'Tennessee')],
  ['new orleans', city('New Orleans', 'Louisiana')],
  ['cleveland', city('Cleveland', 'Ohio')],
  ['cincinnati', city('Cincinnati', 'Ohio')],
  ['pittsburgh', city('Pittsburgh', 'Pennsylvania')],
  ['indianapolis', city('Indianapolis', 'Indiana')],
  ['milwaukee', city('Milwaukee', 'Wisconsin')],
  ['salt lake city', city('Salt Lake City', 'Utah')],
  ['albuquerque', city('Albuquerque', 'New Mexico')],
  ['oklahoma city', city('Oklahoma City', 'Oklahoma')],
  ['omaha', city('Omaha', 'Nebraska')],
  ['charlotte', city('Charlotte', 'North Carolina')],
  ['baltimore', city('Baltimore', 'Maryland')],
  ['miami', city('Miami', 'Florida')],
  ['tampa', city('Tampa', 'Florida')],
  ['orlando', city('Orlando', 'Florida')],
  ['jacksonville', city('Jacksonville', 'Florida')],
  ['san diego', city('San Diego', 'California')],
  ['san francisco', city('San Francisco', 'California')],
  ['sacramento', city('Sacramento', 'California')],
  ['honolulu', city('Honolulu', 'Hawaii')],
  ['anchorage', city('Anchorage', 'Alaska')],
  ['boise', city('Boise', 'Idaho')],
]);

/** Longest name, in words. */
export const OUTSIDE_MAX_WORDS = 3;

// ---- words that look like a place and are not ---------------------------------------------------
// Shared by Guide Finder (search.ts) and /search (lib/scoped-search/phrase.ts), so both read the same words the same way.

const DIGITS = '\\d{1,2}';
const NUMBER = '(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)';
const WHO = '(?:people|persons?|passengers?|anglers|guests|adults|kids|children|of us)';
const LEAD = '(?:for|party of|group of|family of|take|accommodate|we are|we have|there are)\\s+(?:(?:a )?(?:party|group|family) of\\s+)?';
// A number followed by these measures something else ("for 4 hours", "for 30 lb stripers", "near 10 Mile Lake").
const MEASURE = '(?![ -]*(?:hours?|hrs?|days?|nights?|miles?|lbs?|pounds?|feet|foot|ft|inch(?:es)?)\\b)(?![/.:]\\d)';
// A spelled-out number is a group size only where nothing could be part of a name ("for Seven Seas Charters").
const ENDS = `(?=\\s*(?:$|[,.;:?!)]|(?:in|on|at|near|around|this|next|to|and)\\b))`;

/** The group size an angler gives: "for 6", "party of six", "family of 5", "2 adults", "6 of us". Never a place. */
export const PARTY_WORDS = new RegExp([
  `\\b${LEAD}${DIGITS}\\b${MEASURE}(?:[ -]+${WHO}\\b)?`,
  `\\b${LEAD}${NUMBER}\\b(?:[ -]+${WHO}\\b|${ENDS})`,
  `\\b(?:${DIGITS}|${NUMBER})[ -]+(?:of us|people|persons?|passengers?|anglers|guests|adults|kids|children)\\b`,
].join('|'), 'gi');

export const withoutPartySize = (text: string): string => text.replace(PARTY_WORDS, ' ');

/** What the listings can say about a phrase (already normalised: lower case, single spaces). */
export interface KnownPlaces {
  /** Some listing's place or name has these words next to each other. */
  has(phrase: string): boolean;
  /** Some listing names exactly this place. */
  named(phrase: string): boolean;
  /** Listings both in this state and outside it have these words. */
  shared(phrase: string, state: string): boolean;
}

/**
 * A state's name that is only part of a longer place name: "Kentucky Lake", "Lake Michigan", "Port Washington",
 * "Colorado Springs". `tokens` are normalised words and the state's name is tokens[at, at + size).
 * "<State> lake" is also how people say "a lake in that state" ("Colorado lake fishing"), so it is read as a name only
 * when listings inside and outside the state share it. "Texas lakes" is never a name.
 */
export function partOfPlaceName(tokens: readonly string[], at: number, size: number, state: string, known: KnownPlaces): boolean {
  const name = tokens.slice(at, at + size).join(' ');
  const before = tokens[at - 1];
  const after = tokens[at + size];
  // "Devils Lake North Dakota": there the lake belongs to the word before it, not to the state.
  // Lake Michigan and Lake Washington are always those lakes ("salmon lake washington" is not Salmon Lake).
  if (before === 'lake' && known.has(`lake ${name}`) && (name === 'michigan' || name === 'washington' || !known.named(`${tokens[at - 2]} lake`))) return true;
  if ((before === 'port' || before === 'mount' || before === 'arroyo') && known.has(`${before} ${name}`)) return true;
  if (after === 'springs') return known.has(`${name} ${after}`);
  return (after === 'lake' || after === 'sound' || after === 'harbor') && known.shared(`${name} ${after}`, state);
}
