// Deterministic retrieval over the published market catalogs.
//
// No model, no network, no fuzzy embedding: state / region / locality
// matching, name search, link-kind filters and species-aware ranking over the
// same rows the state pages render. Everything Guide Finder is allowed to say
// about a listing comes out of this file as a Card.
//
// Server only: the index is 1.3 MB. The browser panel imports ./types instead.
import rawIndex from '../guide-finder-index.json';
import { cardHrefs, regionHref } from '../state-areas';
import { OUTSIDE_MAX_WORDS, OUTSIDE_PLACES, partOfPlaceName, withoutPartySize, type KnownPlaces } from './places';
import type { Asked, Extracted, SpeciesLookup, VocabularyEntry } from './species';
import { NOTHING_ASKED, askedSpeciesNames, buildSpeciesLookup, extractSpeciesTerms, mergeAsked, speciesBonus, speciesMessage, waterMessage } from './species';
import type { Card, FinderLink, LocationKind, SearchStatus, SourceKind } from './types';
import { LOCALITY_CAVEAT, LOCATION_LABEL, ORIGIN_LABEL } from './types';

export type { Card, LocationKind, SearchStatus, SourceKind } from './types';
export { LOCALITY_CAVEAT, LOCATION_KINDS, LOCATION_LABEL, SOURCE_KINDS, SOURCE_LABEL } from './types';

export interface IndexedListing {
  market: string;
  id: string;
  name: string;
  region: string;
  vessel?: string;
  locations: { kind: LocationKind; value: string }[];
  sources: { kind: SourceKind; url: string; text: string }[];
  /** Ids into CatalogIndex.species. Absent means no species information. */
  species?: string[];
  /** Ids into CatalogIndex.waterTypes. */
  waterTypes?: string[];
}
export interface IndexedMarket { slug: string; state: string; usRegion: string; cards: number; indexed: boolean; cardsWithSpecies?: number; cardsWithWaterTypes?: number }
export interface IndexedRegion { market: string; id: string; title: string }
/** lib/guide-finder-index.json, schema "guide-finder-index/2" (species-v3/INTEGRATION.md). */
export interface CatalogIndex {
  schema?: string;
  speciesNotice?: string;
  markets: IndexedMarket[];
  regions: IndexedRegion[];
  species: VocabularyEntry[];
  ambiguousSpeciesTerms?: Record<string, string[]>;
  waterTypes: VocabularyEntry[];
  listings: IndexedListing[];
}

export interface SearchArgs {
  state?: string;
  /** Region, water body or town. Matched against region titles and location lines. */
  place?: string;
  /** Operator or vessel name words. */
  name?: string;
  /** Free text matched against every field. Used by plain search. */
  text?: string;
  /** A fish, in the angler's words. Only reorders: listings that list it come first. */
  species?: string;
  /** A water type, in the angler's words. Only reorders. */
  waterType?: string;
  sourceKind?: SourceKind;
  locationKind?: LocationKind;
  limit?: number;
}

export interface SearchResult {
  status: SearchStatus;
  /** A plain factual sentence that is safe to show verbatim. */
  message: string;
  state?: { name: string; href: string; cards: number };
  /** Listings matching before the limit was applied. */
  total: number;
  rows: Card[];
  /** Region summary for the state, so a caller can narrow or explain a miss. */
  regions?: { title: string; href: string; listings: number }[];
  /** True when the match fell back from "all words" to "at least half". */
  loose?: boolean;
  /** Set when the question named a species: how many of `total` list every asked species. */
  species?: { asked: string[]; matched: number };
  /** Directory results: the search on /guides that returns the same rows, built by the site's own URL function. */
  links?: FinderLink[];
  /** Directory results: true when part of the question was dropped to find anything (said in `message`). */
  relaxed?: boolean;
  /** Directory results: the filters the directory search actually applied, in the page's own words. */
  applied?: Record<string, string>;
  /** Directory results with no match: the alternatives the /guides page itself would offer, with counts. */
  alternatives?: { label: string; matches: number }[];
  /** Merged results: matches per source before the limit. */
  bySource?: { market: number; directory: number };
  /** no_coverage for a place outside the listings: the place, and the nearest covered states (alternatives, not matches). */
  outside?: { place: string; nearest: { state: string; href: string }[] };
  /** Operator names from the question that are listed. Their rows come first in `rows`. */
  named?: string[];
  /** Scoped results (scoped.ts): the /search page for this query, built from the validated query. */
  scopedLink?: FinderLink;
  /** Scoped results: the choices that still have results, in the search page's wording. */
  scopedNarrow?: { species: string[]; water: string[]; places: string[] };
}

export const MAX_LIMIT = 8;
export const DEFAULT_LIMIT = 5;

const US_STATES: readonly (readonly [string, string])[] = [
  ['Alabama', 'AL'], ['Alaska', 'AK'], ['Arizona', 'AZ'], ['Arkansas', 'AR'], ['California', 'CA'], ['Colorado', 'CO'],
  ['Connecticut', 'CT'], ['Delaware', 'DE'], ['Florida', 'FL'], ['Georgia', 'GA'], ['Hawaii', 'HI'], ['Idaho', 'ID'],
  ['Illinois', 'IL'], ['Indiana', 'IN'], ['Iowa', 'IA'], ['Kansas', 'KS'], ['Kentucky', 'KY'], ['Louisiana', 'LA'],
  ['Maine', 'ME'], ['Maryland', 'MD'], ['Massachusetts', 'MA'], ['Michigan', 'MI'], ['Minnesota', 'MN'], ['Mississippi', 'MS'],
  ['Missouri', 'MO'], ['Montana', 'MT'], ['Nebraska', 'NE'], ['Nevada', 'NV'], ['New Hampshire', 'NH'], ['New Jersey', 'NJ'],
  ['New Mexico', 'NM'], ['New York', 'NY'], ['North Carolina', 'NC'], ['North Dakota', 'ND'], ['Ohio', 'OH'], ['Oklahoma', 'OK'],
  ['Oregon', 'OR'], ['Pennsylvania', 'PA'], ['Rhode Island', 'RI'], ['South Carolina', 'SC'], ['South Dakota', 'SD'],
  ['Tennessee', 'TN'], ['Texas', 'TX'], ['Utah', 'UT'], ['Vermont', 'VT'], ['Virginia', 'VA'], ['Washington', 'WA'],
  ['West Virginia', 'WV'], ['Wisconsin', 'WI'], ['Wyoming', 'WY'],
];

/** The separate Oregon / Washington directory (see directory-adapter.ts). */
export const DIRECTORY_STATES: readonly string[] = ['Oregon', 'Washington'];
export const DIRECTORY_HREF = '/guides';
export const STATES_HREF = '/states';

/** Same normalisation as the vocabulary terms in the index: do not change one without the other. */
export function normalize(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/['’‘`]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}
/**
 * A name as compared for identity: lower case, "&" read as "and", punctuation and apostrophes
 * removed, a leading "the" / "captain" and a trailing legal form ("LLC", "Inc") dropped.
 * "D&H Sport Fishing" and "D and H Sport Fishing, LLC" have the same key; "H Sport Fishing" does not.
 */
export function nameKey(text: string): string {
  const tokens = normalize(text.replace(/&/g, ' and ')).split(' ').filter(Boolean);
  while (tokens.length > 1 && ['the', 'captain', 'capt'].includes(tokens[0]!)) tokens.shift();
  while (tokens.length > 1 && ['llc', 'inc', 'ltd', 'co', 'company', 'corp'].includes(tokens[tokens.length - 1]!)) tokens.pop();
  return tokens.join(' ');
}

const words = (text: string): string[] => {
  const normalized = normalize(text);
  return normalized ? normalized.split(' ') : [];
};

// Words that carry no retrieval signal in an angler's question. The last line holds method words and
// fish words that are not in the species vocabulary: they must not constrain a place match.
const STOPWORDS = new Set(words(
  'a an the in near around at for of on to me i im my we us our you your it is are was be there do does have has with and or can could would should ' +
  'please find show give tell list get looking look want wanted need needed like any anything anyone some something someone who what where which when how ' +
  'guide guides guided charter charters fishing fish fishes trip trips boat boats captain captains capt outfitter outfitters operator operators listing listings ' +
  'best good great top recommend recommended recommendation recommendations catch catching go going out from this that these those about hi hello thanks thank ' +
  'day half full week weekend next summer winter spring fall season kids family group people person two three four book booking available availability price prices ' +
  'cost costs much phone number numbers email website review reviews rated rating ratings licensed license licence insured here ones whats wheres whos hows thats theres state states cover covered coverage s ' +
  'flyfishing ice bowfishing spearfishing speckled striped yellowtail deep spot spots species target targeting',
));

// Geography words too common to identify a place on their own.
const GENERIC_PLACE = new Set(words('lake lakes river rivers bay beach island islands county city town north south east west northern southern eastern western central upper lower coast coastal area region keys key point port fort mount st saint'));

// Words that may stand next to a place name without making it a different place ("Sacramento River",
// "Chicago area"). Any other neighbour does: "East Chicago" is not "Chicago", "Michigan City" is not "Michigan".
const PLACE_FILLER = new Set(words('lake lakes river rivers bay island islands county area areas region coast coastal harbor harbour marina landing inlet sound creek reservoir national park wilderness resort waters water gulf shore downtown greater metro'));
// A word before or after an out-of-coverage name that makes it a covered place ("New Mexico", "Gulf of Mexico", "Lake Ontario", "Panama City").
const NOT_OUTSIDE_BEFORE = new Set(words('lake new gulf of port fort mount east west north south st saint san santa la el'));
const NOT_OUTSIDE_AFTER = new Set(words('city beach river lake bay harbor harbour springs falls creek island inlet sound county mo ny'));

const SEGMENT_SPLIT = /[,;/():]|\s[-\u2013\u2014]\s|\band\b|\bto\b|\bnear\b|\bor\b/i;

// Vocabulary terms that are everyday words. In free text they are not read as a fish ("a good spot",
// "Ray's Charters"); the explicit `species` argument still accepts them.
const EVERYDAY_TERMS = new Set(['spot', 'jack', 'jacks', 'ray', 'rays', 'sole', 'sails', 'cats', 'tiles', 'slabs', 'gag', 'gags', 'grunt', 'scamp']);

// Water-type terms that are safe to read out of free text. The rest ("lake", "river", "bay", "sound",
// "reef", "creek") are usually part of a place name, so only the explicit `waterType` argument uses them.
const FREE_TEXT_WATER = new Set(['offshore', 'deep sea', 'deepsea', 'bluewater', 'blue water', 'offshore deep sea', 'nearshore', 'near shore', 'inshore', 'inshore flats', 'inshore and flats', 'flats', 'backcountry', 'back country', 'inshore backcountry', 'fly', 'fly fishing', 'fly wade', 'wade', 'wading', 'wade fishing']);

interface Prepared {
  listing: IndexedListing;
  market: IndexedMarket;
  regionTitle: string;
  nameWords: string[];
  placeWords: string[];
  placeText: string;
  nameText: string;
  /** Each place the listing names, as words: the region title's parts, then each part of each location line ("East Chicago, IN" -> [east, chicago]). */
  segments: { words: string[]; locality: boolean }[];
  /** Space-padded text with stopwords removed, for phrase matching ("lake of the ozarks" -> " lake ozarks "). */
  placePhraseText: string;
  namePhraseText: string;
}

/** A search unit: one word, or a generic geography word bound to its neighbour ("devils lake", "key west"). */
interface Unit { words: string[]; generic: boolean }

function toUnits(tokens: readonly string[], inCatalog: (bigram: string) => boolean): Unit[] {
  const units: Unit[] = [];
  for (let at = 0; at < tokens.length; at += 1) {
    const token = tokens[at]!;
    const next = tokens[at + 1];
    const afterNext = tokens[at + 2];
    if (!GENERIC_PLACE.has(token)) {
      // "<name> lake", "<name> beach": the generic word after a name belongs to it, unless the catalog
      // only knows it bound the other way ("chicago | lake michigan").
      const bindsForward = next !== undefined && afterNext !== undefined && !inCatalog(`${token} ${next}`) && inCatalog(`${next} ${afterNext}`);
      if (next !== undefined && GENERIC_PLACE.has(next) && !bindsForward) { units.push({ words: [token, next], generic: false }); at += 1; } else units.push({ words: [token], generic: false });
    } else if (next !== undefined) {
      // "lake <name>", "key west": a leading generic word binds to what follows.
      units.push({ words: [token, next], generic: false });
      at += 1;
    } else {
      units.push({ words: [token], generic: true });
    }
  }
  return units;
}

const stripStopwords = (text: string): string => ` ${text.split(' ').filter((word) => word && !STOPWORDS.has(word)).join(' ')} `;

function wordMatches(token: string, candidates: readonly string[]): boolean {
  const singular = token.length > 3 && token.endsWith('s') ? token.slice(0, -1) : token;
  for (const word of candidates) {
    if (word === token || word === singular) return true;
    if (word.length > 3 && word.endsWith('s') && word.slice(0, -1) === token) return true;
    // A partly typed word ("islamor"), but not a different, longer word ("destin" is not "destination").
    if (token.length >= 4 && word.startsWith(token) && word.length - token.length <= 3) return true;
  }
  return false;
}

export class CatalogSearch {
  readonly markets: readonly IndexedMarket[];
  /** The index's own sentence about where species and water types come from. */
  readonly speciesNotice: string;
  private readonly prepared: Prepared[];
  /** "<market>/<card id>" -> where the card is listed (a region page in a split state). */
  private readonly hrefByKey = new Map<string, string>();
  private readonly regionsByMarket = new Map<string, IndexedRegion[]>();
  private readonly byKey = new Map<string, Prepared>();
  private readonly stateLookup = new Map<string, string>();
  /** Every adjacent word pair in the catalog's place and name text (stopwords removed). */
  private readonly bigrams = new Set<string>();
  /** The same, for place text only. Decides whether a fish word is part of a place name. */
  private readonly placeBigrams = new Set<string>();
  /** Word pairs inside one comma-separated place ("kentucky lake", never "lake north" from "Devils Lake, North Dakota"), with the states of the listings that have each. */
  private readonly segmentPairs = new Map<string, Set<string>>();
  /** Every place segment in the catalog, joined ("chicago", "east chicago", "lake michigan"). */
  private readonly knownPlaces = new Set<string>();
  private readonly stateWords = new Set<string>();
  /** Listings by the identity key of their name and of their vessel. */
  private readonly byName = new Map<string, Prepared[]>();
  private readonly lookup: SpeciesLookup;
  private readonly speciesLabel = new Map<string, string>();
  private readonly waterLabel = new Map<string, string>();
  /** Every normalised vocabulary term, longest first (used by the output guard). */
  readonly vocabularyTerms: readonly string[];

  constructor(index: CatalogIndex) {
    this.markets = index.markets;
    this.speciesNotice = index.speciesNotice ?? 'Species and water types come from each listing\'s linked page and are not verified by Rate Your Guide.';
    this.lookup = buildSpeciesLookup(index);
    for (const entry of index.species) this.speciesLabel.set(entry.id, entry.label);
    for (const entry of index.waterTypes) this.waterLabel.set(entry.id, entry.label);
    this.vocabularyTerms = [...this.lookup.terms.keys()].sort((a, b) => b.length - a.length || a.localeCompare(b));
    const marketBySlug = new Map(index.markets.map((market) => [market.slug, market] as const));
    const regionTitle = new Map<string, string>();
    for (const region of index.regions) {
      regionTitle.set(`${region.market}/${region.id}`, region.title);
      const list = this.regionsByMarket.get(region.market) ?? [];
      list.push(region);
      this.regionsByMarket.set(region.market, list);
    }
    for (const [name, abbreviation] of US_STATES) { this.stateWords.add(normalize(name)); this.stateWords.add(abbreviation.toLowerCase()); }
    const segmentsOf = (text: string, locality: boolean): { words: string[]; locality: boolean }[] =>
      text.split(SEGMENT_SPLIT)
        .map((part) => normalize(part).split(' ').filter((word) => word && !STOPWORDS.has(word)))
        .filter((part) => part.length > 0 && !this.stateWords.has(part.join(' ')))
        .map((part) => ({ words: part, locality }));
    this.prepared = index.listings.map((listing) => {
      const market = marketBySlug.get(listing.market);
      const title = regionTitle.get(`${listing.market}/${listing.region}`);
      if (!market || !title) throw new Error(`guide finder index is inconsistent at ${listing.market}/${listing.id}`);
      const placeText = normalize([title, ...listing.locations.map((location) => location.value)].join(' '));
      const nameText = normalize([listing.name, listing.vessel ?? ''].join(' '));
      const prepared: Prepared = {
        listing, market, regionTitle: title, placeText, nameText,
        segments: [...segmentsOf(title, false), ...listing.locations.flatMap((location) => segmentsOf(location.value, true))],
        placePhraseText: stripStopwords(placeText),
        namePhraseText: stripStopwords(nameText),
        placeWords: placeText.split(' ').filter(Boolean),
        nameWords: nameText.split(' ').filter(Boolean),
      };
      // Word pairs are taken inside one line only (the region title, each location line): a pair made of the
      // last word of one line and the first of the next ("Chicago" + "Lake Michigan") is not a place name.
      const lines: (readonly [string, boolean])[] = [
        ...[title, ...listing.locations.map((location) => location.value)].map((line) => [stripStopwords(normalize(line)), true] as const),
        [prepared.namePhraseText, false],
      ];
      for (const [text, place] of lines) {
        const sequence = text.trim().split(' ');
        for (let at = 0; at + 1 < sequence.length; at += 1) {
          const bigram = `${sequence[at]} ${sequence[at + 1]}`;
          this.bigrams.add(bigram);
          if (place) this.placeBigrams.add(bigram);
        }
      }
      for (const segment of prepared.segments) {
        this.knownPlaces.add(segment.words.join(' '));
        // Pairs and, for two-word states ("new york harbor", "lake north dakota"), runs of three.
        for (const size of [2, 3]) {
          for (let at = 0; at + size <= segment.words.length; at += 1) {
            const pair = segment.words.slice(at, at + size).join(' ');
            const states = this.segmentPairs.get(pair) ?? new Set<string>();
            for (const state of market.state.split(' and ')) states.add(state);
            this.segmentPairs.set(pair, states);
          }
        }
      }
      for (const key of new Set([nameKey(listing.name), ...(listing.vessel ? [nameKey(listing.vessel)] : [])])) {
        if (key) this.byName.set(key, [...(this.byName.get(key) ?? []), prepared]);
      }
      this.byKey.set(`${listing.market}/${listing.id}`, prepared);
      return prepared;
    });
    const byMarket = new Map<string, (typeof index.listings)[number][]>();
    for (const listing of index.listings) {
      const list = byMarket.get(listing.market);
      if (list) list.push(listing); else byMarket.set(listing.market, [listing]);
    }
    for (const [slug, list] of byMarket) for (const [id, href] of cardHrefs(slug, list)) this.hrefByKey.set(`${slug}/${id}`, href);
    for (const [name, abbreviation] of US_STATES) {
      this.stateLookup.set(normalize(name), name);
      this.stateLookup.set(abbreviation.toLowerCase(), name);
      this.stateLookup.set(normalize(name).replace(/ /g, '-'), name);
    }
  }

  /** Total cards in the index. */
  get size(): number { return this.prepared.length; }

  /** Resolve a state name, slug or two-letter abbreviation to its canonical name. */
  resolveState(input: string): string | undefined {
    const trimmed = input.trim();
    return this.stateLookup.get(trimmed.toLowerCase()) ?? this.stateLookup.get(normalize(trimmed));
  }

  cardByKey(key: string): Card | undefined {
    const prepared = this.byKey.get(key);
    return prepared ? this.toCard(prepared) : undefined;
  }

  private toCard(prepared: Prepared): Card {
    const { listing, market } = prepared;
    const labels = (ids: readonly string[] | undefined, from: Map<string, string>): string[] =>
      (ids ?? []).flatMap((id) => { const label = from.get(id); return label ? [label] : []; });
    const species = labels(listing.species, this.speciesLabel);
    const waterTypes = labels(listing.waterTypes, this.waterLabel);
    return {
      key: `${listing.market}/${listing.id}`,
      origin: 'market',
      originLabel: ORIGIN_LABEL.market,
      name: listing.name,
      ...(listing.vessel ? { vessel: listing.vessel } : {}),
      state: market.state,
      href: this.hrefByKey.get(`${listing.market}/${listing.id}`)!,
      stateHref: `/${market.slug}`,
      region: { title: prepared.regionTitle, href: regionHref(market.slug, listing.region) },
      locations: listing.locations.map((location) => ({
        kind: location.kind,
        label: LOCATION_LABEL[location.kind],
        value: location.value,
        ...(location.kind === 'locality' ? { caveat: LOCALITY_CAVEAT } : {}),
      })),
      sources: listing.sources.map((source) => ({ kind: source.kind, label: source.text, url: source.url })),
      ...(species.length > 0 ? { species } : {}),
      ...(waterTypes.length > 0 ? { waterTypes } : {}),
    };
  }

  /**
   * Split text into the species / water types it names and the rest.
   * `freeText` applies the guards for an angler's own words: everyday words are not fish, most water
   * words are place words, and a fish word that the catalog knows as part of a place name stays a
   * place word ("Salmon River", "Cape Cod").
   */
  extract(text: string, freeText = true): Extracted {
    const normalized = normalize(text);
    if (!normalized) return { ...NOTHING_ASKED, rest: '' };
    if (!freeText) return extractSpeciesTerms(normalized, this.lookup);
    return extractSpeciesTerms(normalized, this.lookup, ({ tokens, at, size, phrase, hit }) => {
      if (hit.kind === 'water') return !FREE_TEXT_WATER.has(phrase);
      if (EVERYDAY_TERMS.has(phrase)) return true;
      const before = tokens[at - 1];
      const after = tokens[at + size];
      // "bass guide on Lake Lanier" reaches here as "bass lake lanier": that lake belongs to the word after it, so this is
      // the fish on Lake Lanier and not Bass Lake.
      // "Trout Lake Washington" is a town and its state; Lake Michigan is always the lake.
      const next = tokens[at + size + 1] ?? '';
      const lakeAhead = after === 'lake' && this.segmentPairs.has(`lake ${next}`) && (next === 'michigan' || !this.stateLookup.has(next));
      return (before !== undefined && this.placeBigrams.has(`${before} ${tokens[at]}`)) ||
        (after !== undefined && !lakeAhead && this.placeBigrams.has(`${tokens[at + size - 1]} ${after}`));
    });
  }

  /** Published coverage: every live market with its count, or one state's regions. */
  coverage(state?: string): SearchResult {
    if (!state || !state.trim()) {
      const total = this.markets.reduce((sum, market) => sum + market.cards, 0);
      return {
        status: 'ok',
        message: `Published listings cover ${this.markets.length} state pages (${total.toLocaleString('en-US')} listings) plus the Oregon and Washington guide search at ${DIRECTORY_HREF}. States not in this list have no published coverage.`,
        total: 0,
        rows: [],
        regions: this.markets.map((market) => ({ title: market.state, href: `/${market.slug}`, listings: market.cards })),
      };
    }
    return this.search({ state, limit: 0 });
  }

  search(args: SearchArgs): SearchResult {
    const limit = Math.max(0, Math.min(MAX_LIMIT, Math.floor(args.limit ?? DEFAULT_LIMIT)));
    const empty = { total: 0, rows: [] as Card[] };
    let market: IndexedMarket | undefined;

    if (args.state && args.state.trim()) {
      const stateName = this.resolveState(args.state);
      if (!stateName) {
        return { status: 'invalid', message: `"${args.state.slice(0, 40)}" is not a US state name. Listings are organised by US state; see ${STATES_HREF}.`, ...empty };
      }
      if (DIRECTORY_STATES.includes(stateName)) {
        return {
          status: 'directory_only',
          message: `${stateName} is not a state page: its guides are in the Oregon and Washington guide search at ${DIRECTORY_HREF}, which is searched separately (search_directory).`,
          state: { name: stateName, href: DIRECTORY_HREF, cards: 0 },
          ...empty,
        };
      }
      market = this.markets.find((candidate) => candidate.state === stateName);
      if (!market) {
        return { status: 'no_coverage', message: `There is no published coverage for ${stateName} yet. States with listings are at ${STATES_HREF}.`, ...empty };
      }
      if (!market.indexed) {
        return {
          status: 'not_indexed',
          message: `${stateName} has a published page at /${market.slug}, but its listings are not in Guide Finder's index. Browse the page directly.`,
          state: { name: stateName, href: `/${market.slug}`, cards: market.cards },
          ...empty,
        };
      }
    }

    if (!market) {
      const outside = this.outsidePlace(`${args.place ?? ''} ${args.text ?? ''}`);
      if (outside) return outside;
    }

    // Species and water types never constrain a search. They are taken out of the text here and only reorder.
    const fromText = this.extract(withoutPartySize(args.text ?? ''));
    const fromPlace = this.extract(withoutPartySize(args.place ?? ''));
    const asked: Asked = mergeAsked(this.extract(args.species ?? '', false), this.extract(args.waterType ?? '', false), fromPlace, fromText);
    const askedSpecies = asked.species.length > 0;

    const placeTokens = dedupe(fromPlace.rest.split(' ').filter((token) => token && !STOPWORDS.has(token)));
    const nameTokens = dedupe(words(args.name ?? '').filter((token) => !STOPWORDS.has(token)));
    const textTokens = dedupe(fromText.rest.split(' ').filter((token) => token && !STOPWORDS.has(token)));
    const hasQuery = placeTokens.length + nameTokens.length + textTokens.length > 0;
    const speciesOnly = !market && !hasQuery && askedSpecies;

    if (!market && !hasQuery && !askedSpecies) {
      return { status: 'invalid', message: 'Give a state, a place or an operator name to search.', ...empty };
    }

    const pool = this.prepared.filter((prepared) =>
      (!market || prepared.market === market) &&
      (!args.sourceKind || prepared.listing.sources.some((source) => source.kind === args.sourceKind)) &&
      (!args.locationKind || prepared.listing.locations.some((location) => location.kind === args.locationKind)));

    const inCatalog = (bigram: string): boolean => this.bigrams.has(bigram);
    const placeUnits = toUnits(placeTokens, inCatalog);
    const nameUnits = toUnits(nameTokens, inCatalog);
    const textUnits = toUnits(textTokens, inCatalog);
    // A place the catalog (or the out-of-coverage list) knows by exactly these words is matched as a
    // whole: "chicago" does not match "East Chicago", because Chicago is a place of its own.
    const queryWords = new Set([...placeTokens, ...textTokens]);
    const qualifies = (word: string | undefined): boolean => word !== undefined && !PLACE_FILLER.has(word) && !queryWords.has(word);
    const placeHit = (prepared: Prepared, unit: Unit): 'none' | 'part' | 'whole' | 'locality' => {
      const size = unit.words.length;
      let best: 'none' | 'part' | 'whole' | 'locality' = 'none';
      for (const segment of prepared.segments) {
        for (let at = 0; at + size <= segment.words.length; at += 1) {
          const here = size === 1 ? wordMatches(unit.words[0]!, [segment.words[at]!]) : unit.words.every((word, offset) => segment.words[at + offset] === word);
          if (!here) continue;
          if (qualifies(segment.words[at - 1]) || qualifies(segment.words[at + size])) { if (best === 'none') best = 'part'; continue; }
          if (segment.locality) return 'locality';
          best = 'whole';
        }
      }
      return best;
    };
    const cityState = [...placeUnits, ...textUnits].flatMap((unit) => { const place = OUTSIDE_PLACES.get(unit.words.join(' ')); return place?.kind === 'city' ? [...place.near] : []; });
    const score = (prepared: Prepared, strict: boolean): { value: number; speciesHits: number; waterHits: number; anchored: boolean } => {
      let total = 0;
      let anchored = false;
      const group = (units: Unit[], fields: ('place' | 'name')[]): boolean => {
        if (units.length === 0) return true;
        let matched = 0;
        let weight = 0;
        let possible = 0;
        for (const unit of units) {
          possible += unit.generic ? 0.5 : 1;
          const phrase = ` ${unit.words.join(' ')} `;
          const single = unit.words.length === 1 ? unit.words[0]! : undefined;
          let inPlace = fields.includes('place') && (single ? wordMatches(single, prepared.placeWords) : prepared.placePhraseText.includes(phrase));
          if (inPlace && !unit.generic) {
            const hit = placeHit(prepared, unit);
            const name = unit.words.join(' ');
            if (hit === 'part' && (this.knownPlaces.has(name) || OUTSIDE_PLACES.has(name))) inPlace = false;
            // A listing located in the named place itself outranks one that only shares a region word with it.
            if (hit === 'locality') { anchored = true; total += 8; }
          }
          const inName = fields.includes('name') && (single ? wordMatches(single, prepared.nameWords) : prepared.namePhraseText.includes(phrase));
          if (!inPlace && !inName) continue;
          matched += 1;
          total += (inPlace ? (unit.generic ? 1 : 4 * unit.words.length) : 0) + (inName ? (unit.generic ? 1 : 3 * unit.words.length) : 0);
          // In a loose match on mixed fields only place hits count: a stray name hit must not rescue a place question.
          if (strict || inPlace || !fields.includes('place')) weight += unit.generic ? 0.5 : 1;
        }
        if (strict) return matched === units.length;
        // Loose: at least half of the question must still match, and a lone generic word cannot carry it.
        return weight / possible >= 0.5 && weight >= 1;
      };
      const none = { value: 0, speciesHits: 0, waterHits: 0, anchored: false };
      if (!group(placeUnits, ['place'])) return none;
      if (!group(nameUnits, ['name'])) return none;
      if (!group(textUnits, ['place', 'name'])) return none;
      // The bonus only reorders. A listing without the species is kept: most listings carry no species
      // information, and dropping them would read as "nobody else fishes for it".
      const { bonus, speciesHits, waterHits } = speciesBonus(prepared.listing, asked);
      // With nothing but a species to go on, only listings that list it are a meaningful answer.
      if (speciesOnly && speciesHits === 0) return none;
      // "Chicago" is in Illinois: a listing in the city's own state comes before the same name elsewhere.
      if (anchored && cityState.includes(prepared.market.state)) total += 4;
      return { value: (hasQuery ? Math.max(total, 1) : 1) + bonus, speciesHits, waterHits, anchored };
    };

    type Scored = { prepared: Prepared; order: number; value: number; speciesHits: number; waterHits: number; anchored: boolean };
    const run = (strict: boolean): Scored[] =>
      pool.map((prepared, order) => ({ prepared, order, ...score(prepared, strict) })).filter((entry) => entry.value > 0);
    let loose = false;
    // Several places in one question ("Chicago ... on Lake Michigan"): the answer is their union, not
    // only the listings that happen to carry every one of them. Listings in the most specific place
    // (the one fewest listings are in) come first, those located in it before those only in its region;
    // listings in the other places follow, and only from the states the specific place is in.
    const asUnits = [...placeUnits, ...textUnits].filter((unit) => !unit.generic);
    const placesAsked = asUnits.filter((unit) => this.knownPlaces.has(unit.words.join(' ')));
    let union: { specific: string; others: string[]; states: string[] } | undefined;
    let scored: Scored[] = [];
    if (nameUnits.length === 0 && placesAsked.length >= 2 && placesAsked.length === asUnits.length) {
      const hits = pool.map((prepared, order) => ({ prepared, order, hit: placesAsked.map((unit) => placeHit(prepared, unit)) }));
      const counts = placesAsked.map((_unit, at) => hits.filter((entry) => entry.hit[at] === 'whole' || entry.hit[at] === 'locality').length);
      const specific = counts.reduce((best, count, at) => (count > 0 && (best === -1 || count < counts[best]!) ? at : best), -1);
      if (specific !== -1) {
        const inPlace = (hit: string | undefined): boolean => hit === 'whole' || hit === 'locality';
        const states = dedupe(hits.filter((entry) => inPlace(entry.hit[specific])).map((entry) => entry.prepared.market.state));
        for (const entry of hits) {
          const first = entry.hit[specific];
          const elsewhere = entry.hit.filter((hit, at) => at !== specific && inPlace(hit)).length;
          if (!inPlace(first) && (elsewhere === 0 || !states.includes(entry.prepared.market.state))) continue;
          const { bonus, speciesHits, waterHits } = speciesBonus(entry.prepared.listing, asked);
          const tier = first === 'locality' ? 3 : first === 'whole' ? 2 : 1;
          scored.push({ prepared: entry.prepared, order: entry.order, value: tier * 1_000_000 + elsewhere * 1_000 + bonus, speciesHits, waterHits, anchored: first === 'locality' });
        }
        union = { specific: placesAsked[specific]!.words.join(' '), others: placesAsked.filter((_unit, at) => at !== specific && counts[at]! > 0).map((unit) => unit.words.join(' ')), states };
      }
    }
    if (!union) scored = run(true);
    if (scored.length === 0 && hasQuery) {
      loose = true;
      scored = run(false);
      // Part of the question matched. When some listings are in a place the question names, the rest
      // (which only share a region word, "Lake Michigan" for a Chicago question) are not offered as matches.
      if (scored.some((entry) => entry.anchored)) scored = scored.filter((entry) => entry.anchored);
    }
    scored.sort((a, b) => b.value - a.value || a.order - b.order);

    const stateInfo = market ? { name: market.state, href: `/${market.slug}`, cards: market.cards } : undefined;
    const regions = market ? this.regionSummary(market) : undefined;
    const quoted = [...placeTokens, ...nameTokens, ...textTokens].join(' ').slice(0, 80);
    const filters = args.sourceKind || args.locationKind ? ' with those filters' : '';

    if (scored.length === 0) {
      const where = market ? ` in ${market.state}` : '';
      const message = speciesOnly
        ? `No published listing has ${askedSpeciesNames(asked)} listed on its linked page in our data${filters}. Many listings carry no species information, so that does not mean nobody fishes for it. Name a state, town or water body to see the listings there. States with listings are at ${STATES_HREF}.`
        : hasQuery
          ? `No published listing matched "${quoted}"${where}${filters}.${market ? ` ${market.state} has ${market.cards} listings at /${market.slug}.` : ` States with listings are at ${STATES_HREF}.`}`
          : `No published listing${where} matched${filters}.`;
      return { status: 'no_match', message, ...(stateInfo ? { state: stateInfo } : {}), ...(regions ? { regions } : {}), ...empty };
    }

    const rows = scored.slice(0, limit).map((entry) => this.toCard(entry.prepared));
    const total = scored.length;
    const plural = total === 1 ? '' : 's';
    const statesHit = dedupe(scored.map((entry) => entry.prepared.market.state));
    const where = market ? market.state : statesHit.length <= 3 ? statesHit.join(', ') : `${statesHit.length} states`;
    const shown = limit === 0 ? '' : total > rows.length ? ` Showing the first ${rows.length}.` : '';
    const speciesMatched = askedSpecies ? scored.filter((entry) => entry.speciesHits === asked.species.length).length : 0;
    const waterMatched = asked.waterTypes.length > 0 ? scored.filter((entry) => entry.waterHits === asked.waterTypes.length).length : 0;
    const speciesInfo = askedSpecies ? { species: { asked: asked.species.map((term) => term.label), matched: speciesMatched } } : {};

    if (speciesOnly) {
      return {
        status: 'ok',
        message: `${total} published listing${plural} in ${where} ${total === 1 ? 'lists' : 'list'} ${askedSpeciesNames(asked)} on their linked page${filters}.${shown} Name a state, town or water body to narrow it. Species are not verified by Rate Your Guide, and many listings carry no species information.`,
        total, rows, ...speciesInfo,
      };
    }
    const tail = `${shown}${speciesMessage(asked, speciesMatched, total)}${waterMessage(asked, waterMatched, total)}`;
    return {
      status: 'ok',
      message: hasQuery
        ? union
          ? `${total} published listing${plural} for "${union.specific}"${union.others.length > 0 ? ` and ${union.others.map((place) => `"${place}"`).join(', ')}` : ''} in ${where}${filters}: listings in ${union.specific} first${union.others.length > 0 ? `, then others on or in ${union.others.join(', ')} in ${union.states.join(', ')}` : ''}.${tail}`
          : `${total} published listing${plural} matched${loose ? ' part of' : ''} "${quoted}" in ${where}${filters}.${tail}`
        : `${market ? market.state : 'The catalog'} has ${total} published listing${plural}${filters}.${tail}`,
      ...(stateInfo ? { state: stateInfo } : {}),
      total,
      rows,
      ...(regions ? { regions } : {}),
      ...(loose ? { loose } : {}),
      ...speciesInfo,
    };
  }

  /** Listings whose whole name (or vessel name) is this name. Never a listing that only shares words with it. */
  listingsNamed(name: string, state?: string): Card[] {
    return (this.byName.get(nameKey(name)) ?? []).filter((prepared) => !state || prepared.market.state === state).map((prepared) => this.toCard(prepared));
  }

  /**
   * The longest place in the text that the catalog knows by exactly those words ("Key West",
   * "Orange Beach"). A single word counts only when it is written with a capital letter.
   */
  placeNamed(question: string): string | undefined {
    const raw = question.split(/[^A-Za-z0-9'’.-]+/).filter(Boolean);
    const tokens = raw.map((word) => normalize(word)).map((word, at) => ({ word, capital: /^[A-Z]/.test(raw[at]!) })).filter((token) => token.word && !token.word.includes(' '));
    for (let size = Math.min(4, tokens.length); size >= 1; size -= 1) {
      for (let at = 0; at + size <= tokens.length; at += 1) {
        const span = tokens.slice(at, at + size);
        const phrase = span.map((token) => token.word).join(' ');
        if (span.some((token) => STOPWORDS.has(token.word)) || this.stateWords.has(phrase)) continue;
        if (size === 1 && (!span[0]!.capital || phrase.length < 4 || GENERIC_PLACE.has(phrase))) continue;
        if (this.knownPlaces.has(phrase)) return phrase;
      }
    }
    return undefined;
  }

  /** True when the catalog has a listing whose region or location line is exactly this place. */
  knowsPlace(text: string): boolean {
    const phrase = normalize(text).split(' ').filter((word) => word && !STOPWORDS.has(word)).join(' ');
    return phrase !== '' && (this.knownPlaces.has(phrase) || this.stateWords.has(phrase));
  }

  /**
   * A place in the text that the listings do not cover: another country, a Canadian province, or a
   * large US city with no listing located in it. The result has no rows; the nearest covered states
   * are named as alternatives and are never presented as matches.
   */
  outsidePlace(text: string): SearchResult | undefined {
    const tokens = normalize(text).split(' ').filter(Boolean);
    for (let size = Math.min(OUTSIDE_MAX_WORDS, tokens.length); size >= 1; size -= 1) {
      for (let at = 0; at + size <= tokens.length; at += 1) {
        const phrase = tokens.slice(at, at + size).join(' ');
        const place = OUTSIDE_PLACES.get(phrase);
        if (!place) continue;
        const before = tokens[at - 1];
        const after = tokens[at + size];
        if (before !== undefined && (NOT_OUTSIDE_BEFORE.has(before) || this.placeBigrams.has(`${before} ${tokens[at]}`))) continue;
        if (after !== undefined && (NOT_OUTSIDE_AFTER.has(after) || this.placeBigrams.has(`${tokens[at + size - 1]} ${after}`))) continue;
        // The catalog has listings in a place of exactly this name: the ordinary search answers.
        if (this.knownPlaces.has(phrase)) continue;
        const nearest = place.near.flatMap((state) => {
          if (DIRECTORY_STATES.includes(state)) return [{ state, href: DIRECTORY_HREF }];
          const market = this.markets.find((candidate) => candidate.state === state);
          return market ? [{ state, href: `/${market.slug}` }] : [];
        }).slice(0, 4);
        const names = nearest.map((entry) => (DIRECTORY_STATES.includes(entry.state) ? `${entry.state} (guide directory, ${DIRECTORY_HREF})` : `${entry.state} (${entry.href})`)).join(', ');
        const message = place.kind === 'city'
          ? `No published listing is located in ${place.label}.${nearest.length > 0 ? ` Nearest covered alternative, which is not ${place.label}: other ${names} listings.` : ` There is no published coverage for ${place.near[0] ?? 'that state'} yet.`} States with listings are at ${STATES_HREF}.`
          : `There is no published coverage for ${place.label}: the listings cover US states only.${nearest.length > 0 ? ` Nearest covered alternatives, none of which is in ${place.label}: ${names}.` : ''} States with listings are at ${STATES_HREF}.`;
        return { status: 'no_coverage', message, total: 0, rows: [], outside: { place: place.label, nearest } };
      }
    }
    return undefined;
  }

  private regionSummary(market: IndexedMarket): { title: string; href: string; listings: number }[] {
    const counts = new Map<string, number>();
    for (const prepared of this.prepared) {
      if (prepared.market === market) counts.set(prepared.listing.region, (counts.get(prepared.listing.region) ?? 0) + 1);
    }
    return (this.regionsByMarket.get(market.slug) ?? [])
      .filter((region) => (counts.get(region.id) ?? 0) > 0)
      .map((region) => ({ title: region.title, href: regionHref(market.slug, region.id), listings: counts.get(region.id) ?? 0 }));
  }

  /**
   * Turn a free-text question into SearchArgs without a model. Used by plain
   * search and by the MockProvider, so both exercise the same path. Species
   * words stay in `text`; search() takes them out.
   */
  parseQuery(question: string): SearchArgs {
    // Group size is for the guide, not a search word: "Homer for 6" must not match "Ramp 6".
    const asked = withoutPartySize(question);
    const normalized = ` ${normalize(asked)} `;
    let state: string | undefined;
    let rest = normalized;
    const known: KnownPlaces = {
      has: (phrase) => this.segmentPairs.has(phrase),
      named: (phrase) => this.knownPlaces.has(phrase),
      shared: (phrase, name) => {
        const states = this.segmentPairs.get(phrase);
        return Boolean(states?.has(name) && states.size > 1);
      },
    };
    const tokens = normalize(asked).split(' ');
    // Longest names first so "West Virginia" wins over "Virginia".
    const names = US_STATES.map(([name]) => name).sort((a, b) => b.length - a.length);
    search: for (const name of names) {
      const parts = normalize(name).split(' ');
      // Every mention: in "Kentucky Lake in Kentucky" the second one is the state.
      for (let at = 0; at + parts.length <= tokens.length; at += 1) {
        if (!parts.every((part, offset) => tokens[at + offset] === part)) continue;
        // "Missouri River", "Kansas City", "Virginia Beach", "Delaware Bay", "Oregon Inlet", "Kentucky Lake": the state word is part of a place name.
        const after = tokens[at + parts.length];
        if (after === 'river' || after === 'city' || after === 'beach' || after === 'bay' || after === 'inlet' || partOfPlaceName(tokens, at, parts.length, name, known)) continue;
        state = name;
        rest = ` ${[...tokens.slice(0, at), ...tokens.slice(at + parts.length)].join(' ')} `;
        break search;
      }
    }
    if (!state) {
      // Two-letter abbreviations only when written in capitals ("Destin, FL"), never "in" / "or" / "me".
      for (const match of asked.matchAll(/\b([A-Z]{2})\b/g)) {
        const resolved = match[1] ? this.stateLookup.get(match[1].toLowerCase()) : undefined;
        if (resolved) {
          state = resolved;
          rest = rest.replace(` ${match[1]!.toLowerCase()} `, ' ');
          break;
        }
      }
    }
    const lowered = normalized;
    const sourceKind: SourceKind | undefined =
      /\b(official|own) (web ?site|site|page)s?\b/.test(lowered) ? 'official'
        : /\bmarketplace\b/.test(lowered) ? 'marketplace'
          : /\btourism\b/.test(lowered) ? 'tourism-directory'
            : /\bstate directory\b/.test(lowered) ? 'state-directory'
              : undefined;
    const locationKind: LocationKind | undefined =
      /\b(depart|departs|departing|departure|departures|leave|leaves|leaving|launch|launches)\b/.test(lowered) ? 'departure' : undefined;
    const filterWords = new Set(words('official own website web site page marketplace tourism directory state depart departs departing departure departures leave leaves leaving launch launches only links link'));
    // Fish and water phrases are recognised before filler words go: "deep sea", "striped bass" and "yellowtail" are
    // filler only when they are not part of one.
    const kept = rest.split(' ').filter(Boolean);
    const termWords = new Set(this.extract(kept.join(' ')).used);
    const text = kept.filter((token, at) => !filterWords.has(token) && (termWords.has(at) || !STOPWORDS.has(token))).join(' ');
    return {
      ...(state ? { state } : {}),
      ...(text ? { text } : {}),
      ...(sourceKind ? { sourceKind } : {}),
      ...(locationKind ? { locationKind } : {}),
    };
  }

  /** Model-free search for a free-text question. This is what "search mode" serves. */
  plainSearch(question: string, limit = DEFAULT_LIMIT): SearchResult {
    const args = this.parseQuery(question);
    const first = this.search({ ...args, limit });
    // Nothing searchable in the question ("what do you cover?", "hello"): answer with published coverage.
    if (first.status === 'invalid' && !args.state) return this.coverage();
    if (first.status === 'no_match' && !args.state && args.text) {
      // The sentence as a whole matched nothing, but it names a place the catalog knows by exactly
      // those words ("... charters in Key West"): answer for that place, and say that is what was done.
      const place = this.placeNamed(question);
      const named = this.extract(args.text);
      const anchored = place ? this.search({
        place,
        ...(named.species.length > 0 ? { species: named.species.map((term) => term.asked).join(' ') } : {}),
        ...(args.sourceKind ? { sourceKind: args.sourceKind } : {}),
        ...(args.locationKind ? { locationKind: args.locationKind } : {}),
        limit,
      }) : undefined;
      if (anchored?.status === 'ok' && !anchored.loose) {
        return { ...anchored, message: `Nothing matched every word of the question. It names "${place}", so these are the listings there. ${anchored.message}`, loose: true };
      }
    }
    if (first.status !== 'no_match' || !args.state || !args.text) return first;
    // A state was named and its words matched nothing: show the state's listings rather than a dead end,
    // still ordered by any species the question named.
    const named = this.extract(args.text);
    if (!named.rest.split(' ').some((token) => token && !STOPWORDS.has(token))) return first;
    const overview = this.search({
      state: args.state,
      ...(named.species.length > 0 ? { species: named.species.map((term) => term.asked).join(' ') } : {}),
      ...(named.waterTypes.length > 0 ? { waterType: named.waterTypes.map((term) => term.asked).join(' ') } : {}),
      ...(args.sourceKind ? { sourceKind: args.sourceKind } : {}),
      ...(args.locationKind ? { locationKind: args.locationKind } : {}),
      limit,
    });
    if (overview.status !== 'ok') return first;
    const firstSentence = first.message.replace(/\.\s.*$/, '.');
    return { ...overview, message: `${firstSentence} Showing ${overview.state?.name ?? 'state'} listings instead. ${overview.message}`, loose: true };
  }
}

function dedupe<T>(values: readonly T[]): T[] {
  return [...new Set(values)];
}

let shared: CatalogSearch | undefined;
/** The index bundled with the app. Built once per server instance. */
export function getCatalog(): CatalogSearch {
  shared ??= new CatalogSearch(rawIndex as unknown as CatalogIndex);
  return shared;
}
