// Scoped search (patch 12): ONE model for the web page (/search), the Guide Finder tools and the
// links other pages make. Pure: no site import, no I/O, so the page, the chatbot and the tests run
// the same code on the same records and get the same ids.
//
//   scope    All US, a macro region (Pacific Northwest, ...) or one state
//   q        free text (name, place, species, water)
//   species  one grouped label of species-taxonomy/RULES.md ("Steelhead", "Rockfish & cabezon")
//   water    one water type ("River or stream")
//
// All of it lives in the URL: /search?scope=pacific-northwest&species=steelhead&water=river-or-stream&q=snake&page=2
// Records come from two sources and are not pretended to be the same thing: Oregon / Washington
// directory profiles ('directory') and national state-page profiles ('national'). Where one
// operator is in both, the directory profile is kept (dedupeRecords).
import groupList from './species-groups.json';

export const SEARCH_PATH = '/search';
export const PAGE_SIZE = 20;
/** Taxonomy rule 4: at most this many named species choices. */
export const MAX_SPECIES_CHOICES = 20;

export type SourceType = 'directory' | 'national';

/** One searchable profile. `claimed` and `review` are reserved: nothing sets them today and nothing renders until they are present. */
export interface ScopedRecord {
  /** directory: the registry id ("og-0000785", "wa-051"); national: the profile id ("al-sea-hunter"). Unique across both. */
  id: string;
  source: SourceType;
  /** Internal path of the profile page. */
  href: string;
  name: string;
  /** Guide service or business, when it differs from the name. */
  service?: string;
  /** Other public names used for search only, never for merging identities. */
  aliases?: string[];
  state: string;
  /** Where, in the profile's own words (a location line or a registry area). */
  place?: string;
  /** The label that goes with `place` ("Operator base", "Listed locality", "Registry area"): a locality is never shown as a departure point. */
  placeLabel?: string;
  /** Grouped species labels (see speciesGroup). Empty = the profile lists none; that is not "does not fish for it". */
  species: string[];
  waterTypes: string[];
  /** Lower-case words searched by `q`. */
  hay: string;
  /** Other states the same operator is listed in by a state page (a matched national card): the profile also appears in those scopes, once. */
  alsoIn?: string[];
  /** Matched cards provide the listing facts for searches scoped to their state. */
  stateCards?: readonly ScopedRecord[];
  /** Checklist sources for the states that matched, displayed state first. */
  captainIds?: readonly string[];
  /** Matching only (never shown): link hosts and localities, used to confirm that two cards are one operator. */
  hosts?: string[];
  localities?: string[];
  claimed?: true;
  review?: { text: string };
  /** Patch 25c: a national card with an active Premium search placement, listed first in a browse (set per query, never stored). */
  sponsored?: true;
  /** Patch 35: the published captain facts this query matched ("heated boat · drift boat"), set per query, never stored. */
  captain?: string;
}

export interface ScopeGeo {
  /** Macro region names in display order. */
  regions: readonly string[];
  /** State name -> macro region name, all 50 states. */
  stateRegion: Readonly<Record<string, string>>;
}

export type Scope =
  | { kind: 'all'; slug: ''; name: 'All US' }
  | { kind: 'macro'; slug: string; name: string }
  | { kind: 'state'; slug: string; name: string };
export const ALL_US: Scope = { kind: 'all', slug: '', name: 'All US' };

export interface ScopedQuery { scope: Scope; q: string; species: string; water: string; page: number }

export const WATER_TYPES = ['Offshore', 'Nearshore', 'Inshore and flats', 'Bay', 'River or stream', 'Fly and wade water', 'Lake', 'Reservoir'] as const;

// ---- words -------------------------------------------------------------------------------------

export function normalize(text: string): string {
  return text.normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/['’‘`]/g, '').replace(/&/g, ' and ').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}
export const slugify = (text: string): string => normalize(text).replace(/ /g, '-');
/** A record's searched text. The "|" keeps a phrase from being read across two fields ("Kentucky" + "Lake Cumberland") or a comma ("Pyramid Lake, Nevada" has no "lake nevada"). */
const hayOf = (fields: readonly string[]): string => fields.flatMap((field) => field.split(',')).map(normalize).filter(Boolean).join(' | ');

/** Name as compared for identity: "D&H Sport Fishing" = "D and H Sport Fishing, LLC". Same rule as guide-finder/search.ts nameKey. */
export function nameKey(text: string): string {
  const tokens = normalize(text).split(' ').filter(Boolean);
  while (tokens.length > 1 && ['the', 'captain', 'capt'].includes(tokens[0]!)) tokens.shift();
  while (tokens.length > 1 && ['llc', 'inc', 'ltd', 'co', 'company', 'corp'].includes(tokens[tokens.length - 1]!)) tokens.pop();
  return tokens.join(' ');
}

// ---- species groups ----------------------------------------------------------------------------

export const SPECIES_GROUPS: readonly string[] = groupList as string[];
const groupBySlug = new Map(SPECIES_GROUPS.map((label) => [slugify(label), label]));
/** Labels a page prints that are not a group's own name. Anything not here and not a group is not a species choice (it stays out of the filter, never invented).
 *  California sheephead is a wrasse, not a sheepshead, so it is left out on purpose. */
const ALIAS: Readonly<Record<string, string>> = {
  chinook: 'Chinook salmon', coho: 'Coho salmon', sockeye: 'Sockeye salmon', rockfish: 'Rockfish & cabezon',
  trout: 'Trout (general)', bass: 'Bass (other)', 'black bass': 'Bass (other)', 'spotted bass': 'Bass (other)', 'florida bass': 'Largemouth bass',
  mackerel: 'Mackerel (other)', tuna: 'Tuna (other)', 'blackfin tuna': 'Tuna (other)', 'skipjack tuna': 'Tuna (other)', 'bigeye tuna': 'Tuna (other)',
  salmon: 'Salmon (other)', snapper: 'Snapper (other)', 'albacore tuna': 'Albacore', 'yellow perch': 'Perch', 'white perch': 'Perch',
  'little tunny': 'False albacore', 'muskellunge': 'Musky', 'tiger muskie': 'Musky', 'kokanee salmon': 'Kokanee', 'red drum': 'Redfish',
  'whiting': 'Kingfish (whiting)', 'crevalle jack': 'Jack crevalle', jack: 'Jack crevalle', 'king mackerel kingfish': 'King mackerel',
  bluegill: 'Panfish', sunfish: 'Panfish', 'black crappie': 'Crappie', 'white crappie': 'Crappie', 'channel catfish': 'Catfish',
  'blue catfish': 'Catfish', 'flathead catfish': 'Catfish', 'white marlin': 'Marlin', 'blue marlin': 'Marlin', 'striped marlin': 'Marlin',
  'great barracuda': 'Barracuda', 'sablefish': 'Sablefish', 'american shad': 'Shad', 'atlantic spadefish': 'Spadefish', 'golden tilefish': 'Tilefish',
  'blueline tilefish': 'Tilefish', 'gray tilefish': 'Tilefish', 'african pompano': 'Pompano', 'mangrove snapper': 'Mangrove snapper',
  'sea bass': 'Black sea bass', 'lake sturgeon': 'Sturgeon', 'white sturgeon': 'Sturgeon', 'green sturgeon': 'Sturgeon',
  'chinook salmon king salmon': 'Chinook salmon', 'coho salmon silver salmon': 'Coho salmon', 'bull trout': 'Trout (general)',
  'redband trout': 'Rainbow trout', 'sea run cutthroat': 'Cutthroat trout', 'kelp greenling': 'Rockfish & cabezon', cabezon: 'Rockfish & cabezon',
  greenling: 'Rockfish & cabezon', 'yellowtail rockfish': 'Rockfish & cabezon', 'black rockfish': 'Rockfish & cabezon', 'arctic char': 'Char', 'dolly varden': 'Char',
  'spotted seatrout': 'Speckled trout', 'spotted sea trout': 'Speckled trout',
  'alligator gar': 'Gar', 'longnose gar': 'Gar', 'shortnose gar': 'Gar', 'cero mackerel': 'Mackerel (other)', 'atlantic mackerel': 'Mackerel (other)',
  'golden trout': 'Trout (general)', splake: 'Trout (general)', 'cutbow trout': 'Trout (general)', 'lahontan cutthroat trout': 'Cutthroat trout',
  'gray triggerfish': 'Triggerfish', 'queen triggerfish': 'Triggerfish', 'gag grouper': 'Grouper', 'snowy grouper': 'Grouper', 'warsaw grouper': 'Grouper', 'goliath grouper': 'Grouper',
  'vermilion snapper': 'Snapper (other)', 'mutton snapper': 'Snapper (other)', 'yellowtail snapper': 'Snapper (other)', 'redear sunfish': 'Panfish', pumpkinseed: 'Panfish',
  'hickory shad': 'Shad', 'giant trevally': 'Trevally', 'grass carp': 'Carp', 'gafftopsail catfish': 'Catfish', 'white catfish': 'Catfish',
  'starry flounder': 'Flounder', 'southern flounder': 'Flounder', 'winter flounder': 'Flounder', 'yellowtail amberjack': 'Yellowtail',
  'narrow barred spanish mackerel': 'Spanish mackerel', 'black marlin': 'Marlin', 'redeye bass': 'Bass (other)', bocaccio: 'Rockfish & cabezon',
  smallies: 'Smallmouth bass', smallie: 'Smallmouth bass', stripers: 'Striped bass', striper: 'Striped bass', 'king salmon': 'Chinook salmon', kings: 'Chinook salmon',
  'silver salmon': 'Coho salmon', silvers: 'Coho salmon', steelies: 'Steelhead', 'arctic grayling': 'Grayling', 'pacific halibut': 'Halibut', 'atlantic halibut': 'Halibut',
};

/** The grouped label for a label as a page prints it, or undefined (bait, shellfish, incidental and unmapped terms are not choices). */
export function speciesGroup(label: string): string | undefined {
  const plain = normalize(label.replace(/\(.*?\)/g, ' '));
  const full = normalize(label);
  const direct = groupBySlug.get(plain.replace(/ /g, '-')) ?? groupBySlug.get(full.replace(/ /g, '-'));
  if (direct) return direct;
  if (/rockfish|cabezon/.test(plain)) return 'Rockfish & cabezon';
  // A page that has no "Shark" choice prints the sharks by name (Leopard shark, Mako shark).
  if (/ shark$/.test(plain)) return 'Shark';
  const alias = ALIAS[plain] ?? ALIAS[full];
  return alias;
}
export function speciesGroups(labels: readonly string[]): string[] {
  return [...new Set(labels.flatMap((label) => speciesGroup(label) ?? []))];
}

// ---- species families ------------------------------------------------------------------------
// An angler who says "salmon" means any salmon: Chinook, coho, sockeye, Atlantic and the listings that only say "salmon".
// The group "Salmon (other)" is what a listing that says only "salmon" is filed under; it is a choice of its own and stays exact.
// A family is a choice of its own too ("Salmon (any)", species=salmon-any; the old species=salmon link reads as the family).
const FAMILY_WORDS: Readonly<Record<string, string>> = { salmon: 'Salmon (any)', trout: 'Trout (any)', bass: 'Bass (any)', tuna: 'Tuna (any)', snapper: 'Snapper (any)', mackerel: 'Mackerel (any)' };
/** Members a name does not carry: albacore is a tuna. */
const FAMILY_EXTRA: Readonly<Record<string, readonly string[]>> = { tuna: ['Albacore'] };
const plainName = (label: string): string => normalize(label.replace(/\(.*?\)/g, ' '));
/** Family label -> the groups it covers: every group whose name has the family word, the family's "(other)" / "(general)" group included. */
export const SPECIES_FAMILIES: Readonly<Record<string, readonly string[]>> = Object.fromEntries(Object.entries(FAMILY_WORDS).map(([word, label]) => [
  label, [...SPECIES_GROUPS.filter((group) => ` ${plainName(group)} `.includes(` ${word} `)), ...(FAMILY_EXTRA[word] ?? []).filter((group) => SPECIES_GROUPS.includes(group))],
]));
const familyBySlug = new Map(Object.keys(SPECIES_FAMILIES).map((label) => [slugify(label), label]));
export const isSpeciesFamily = (label: string): boolean => Object.hasOwn(SPECIES_FAMILIES, label);
/** Does a list of grouped labels satisfy a species choice? A family is satisfied by any of its groups. */
export function speciesSatisfies(labels: readonly string[], choice: string): boolean {
  if (!choice) return true;
  const family = SPECIES_FAMILIES[choice];
  return family ? family.some((group) => labels.includes(group)) : labels.includes(choice);
}
/** A choice in running words: "any salmon" for a family, "Steelhead" for a group. */
export const speciesPhrase = (choice: string): string => (isSpeciesFamily(choice) ? `any ${choice.replace(/ \(any\)$/, '').toLowerCase()}` : choice);

/** A fish in an angler's words -> a group label: exact, singular, or a whole-word match of a group name. A family word ("salmon") -> the family. */
export function resolveSpecies(text: string): string | undefined {
  const words = normalize(text);
  if (!words) return undefined;
  const singular = words.replace(/ies$/, 'y').replace(/(?<!s)s$/, '');
  const family = FAMILY_WORDS[words] ?? FAMILY_WORDS[singular] ?? familyBySlug.get(words.replace(/ /g, '-'));
  if (family) return family;
  for (const key of [words, singular]) {
    const hit = groupBySlug.get(key.replace(/ /g, '-')) ?? speciesGroup(key);
    if (hit) return hit;
  }
  const candidates = SPECIES_GROUPS.filter((label) => (` ${normalize(label.replace(/\(.*?\)/g, ' '))} `).includes(` ${words} `) || (` ${normalize(label.replace(/\(.*?\)/g, ' '))} `).includes(` ${singular} `));
  return candidates.length === 1 ? candidates[0] : undefined;
}

/** The species an angler names in a sentence ("any smallies in the Great Lakes?"): the longest group name or alias found as whole words, and the words that matched. */
export function speciesMatchInText(text: string): { species: string; matched: string } | undefined {
  const words = ` ${normalize(text)} `;
  const names = [...SPECIES_GROUPS.map((label) => normalize(label.replace(/\(.*?\)/g, ' '))), ...Object.keys(ALIAS)].filter((name) => name && words.includes(` ${name} `));
  const best = names.sort((a, b) => b.length - a.length)[0];
  const species = best ? resolveSpecies(best) : undefined;
  return best && species ? { species, matched: best } : undefined;
}

/** The species an angler names in a sentence ("any smallies in the Great Lakes?"): the longest group name or alias found as whole words. */
export function findSpeciesInText(text: string): string | undefined {
  return speciesMatchInText(text)?.species;
}

export function resolveWater(text: string): string | undefined {
  const key = slugify(text);
  if (!key) return undefined;
  return WATER_TYPES.find((label) => slugify(label) === key)
    ?? WATER_TYPES.find((label) => slugify(label).startsWith(key) || key.startsWith(slugify(label).split('-')[0]!) && key.length > 3);
}

// ---- scope -------------------------------------------------------------------------------------

const STATE_CODES: Readonly<Record<string, string>> = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', FL: 'Florida', GA: 'Georgia',
  HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland',
  MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire',
  NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania',
  RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington',
  WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming',
};

/**
 * A scope from a slug ("pacific-northwest", "florida"), a name ("Pacific Northwest", "Great Lakes and Midwest")
 * or a state code ("FL"). A single-state region (California, Alaska, Hawaii) resolves to the region: same rows.
 */
export function resolveScope(text: string | undefined | null, geo: ScopeGeo): Scope | undefined {
  const raw = (text ?? '').trim();
  if (!raw) return ALL_US;
  const key = slugify(raw);
  if (['all', 'all-us', 'us', 'usa', 'united-states', 'nationwide'].includes(key)) return ALL_US;
  // State footers and older bookmarks spell the region without the conjunction.
  const regionKey = key === 'great-lakes-midwest' ? 'great-lakes-and-midwest' : key;
  const region = geo.regions.find((name) => slugify(name) === regionKey);
  if (region) return { kind: 'macro', slug: slugify(region), name: region };
  const code = STATE_CODES[raw.toUpperCase()];
  const state = Object.keys(geo.stateRegion).find((name) => slugify(name) === key) ?? code;
  return state && geo.stateRegion[state] ? { kind: 'state', slug: slugify(state), name: state } : undefined;
}

/** The states a record is listed in: its own and, for a directory profile merged with a state-page card, that card's. */
export const statesOfRecord = (record: Pick<ScopedRecord, 'state' | 'alsoIn'>): string[] => [record.state, ...(record.alsoIn ?? [])];

export function inScope(record: Pick<ScopedRecord, 'state' | 'alsoIn'>, scope: Scope, geo: ScopeGeo): boolean {
  if (scope.kind === 'all') return true;
  return statesOfRecord(record).some((state) => (scope.kind === 'state' ? state === scope.name : geo.stateRegion[state] === scope.name));
}

/** The states of a macro region, alphabetical. */
export const statesOf = (region: string, geo: ScopeGeo): string[] => Object.keys(geo.stateRegion).filter((state) => geo.stateRegion[state] === region).sort();

// ---- the query and its URL ---------------------------------------------------------------------

type Raw = URLSearchParams | Readonly<Record<string, string | readonly string[] | undefined>>;
const one = (raw: Raw, key: string): string => {
  if (raw instanceof URLSearchParams) { const all = raw.getAll(key); return all.length === 1 ? all[0]! : ''; }
  const value = raw[key];
  return typeof value === 'string' ? value : Array.isArray(value) && value.length === 1 ? String(value[0]) : '';
};

export const DEFAULT_QUERY: ScopedQuery = { scope: ALL_US, q: '', species: '', water: '', page: 1 };

/** Reads the URL. A value that is not recognised is dropped, not guessed; `dropped` names what was dropped. */
export function parseScopedQuery(raw: Raw, geo: ScopeGeo): { query: ScopedQuery; dropped: string[] } {
  const dropped: string[] = [];
  const scopeText = one(raw, 'scope');
  let scope = ALL_US;
  if (scopeText) { const found = resolveScope(scopeText, geo); if (found) scope = found; else dropped.push('scope'); }
  const speciesText = one(raw, 'species');
  const species = speciesText ? resolveSpecies(speciesText) ?? '' : '';
  if (speciesText && !species) dropped.push('species');
  const waterText = one(raw, 'water');
  const water = waterText ? resolveWater(waterText) ?? '' : '';
  if (waterText && !water) dropped.push('water');
  const qText = one(raw, 'q').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().replace(/\s+/g, ' ');
  // A shared URL can exceed the form limit. Never leave half a surrogate pair for encodeURIComponent.
  const q = qText.slice(0, 80).replace(/[\uD800-\uDBFF]$/, '').trimEnd();
  const pageText = one(raw, 'page');
  const page = /^[1-9]\d{0,3}$/.test(pageText) ? Number(pageText) : 1;
  return { query: { scope, q, species, water, page }, dropped };
}

/** The canonical URL: fixed parameter order, defaults left out. parse(toUrl(x)) = x. */
export function scopedUrl(query: Partial<ScopedQuery>): string {
  const parts: string[] = [];
  const add = (key: string, value: string): void => { if (value) parts.push(`${key}=${encodeURIComponent(value).replace(/%20/g, '+')}`); };
  add('scope', query.scope?.slug ?? '');
  add('species', query.species ? slugify(query.species) : '');
  add('water', query.water ? slugify(query.water) : '');
  add('q', query.q ?? '');
  if ((query.page ?? 1) > 1) add('page', String(query.page));
  return parts.length ? `${SEARCH_PATH}?${parts.join('&')}` : SEARCH_PATH;
}

/**
 * The canonical URL to redirect to, or undefined when the request is already canonical. Empty parameters,
 * a different spelling of a value, a repeated key or `page=1` all redirect, so the no-JavaScript form (which
 * submits every field) lands on a clean URL. A request with an unrecognised value is never redirected:
 * the page shows it, with a notice.
 */
export function canonicalRedirect(raw: Raw, query: ScopedQuery, dropped: readonly string[]): string | undefined {
  if (dropped.length > 0) return undefined;
  const entries: [string, string][] = raw instanceof URLSearchParams ? [...raw.entries()] : Object.entries(raw).flatMap(([key, value]) => (value === undefined ? [] : (Array.isArray(value) ? value : [value]).map((one): [string, string] => [key, String(one)])));
  const canonical = scopedUrl(query);
  const want = [...new URLSearchParams(canonical.split('?')[1] ?? '').entries()].map(([k, v]) => `${k}=${v}`).sort().join('&');
  const have = entries.map(([k, v]) => `${k}=${v}`).sort().join('&');
  return want === have ? undefined : canonical;
}

/** What to tell a visitor when part of a link was not understood. Plain words, no field names. */
export function ignoredNotice(dropped: readonly string[]): string {
  const place = dropped.includes('scope');
  const fish = dropped.includes('species');
  const water = dropped.includes('water');
  if (place && (fish || water)) return 'We could not find that place or species, so here are all guides.';
  if (place) return 'We could not find that place, so here are guides from everywhere.';
  if (fish) return 'We could not find that species, so it was left out of the search.';
  if (water) return 'We could not find that type of water, so it was left out of the search.';
  return '';
}

// ---- sources: dedupe ---------------------------------------------------------------------------

/** A matched pair, for review: which directory profile absorbed which state-page card, and why they were judged the same operator. */
export interface DedupePair { directoryId: string; directoryName: string; nationalId: string; nationalName: string; nationalState: string; via: 'link host' | 'locality' }

/**
 * One result list from two sources. A state-page card is the same operator as a directory profile only
 * when the name keys match (of the name or the service name; at least two words or 8 characters), the
 * macro region is the same AND there is a second, independent match: the same link host or the same
 * locality. A name alone is not enough. The directory profile is then the single result and it is
 * listed in the card's state too (`alsoIn`), so it does not vanish from that scope.
 */
export function dedupeRecords(records: readonly ScopedRecord[], geo: ScopeGeo): { records: ScopedRecord[]; dropped: string[]; pairs: DedupePair[] } {
  const strong = (key: string): boolean => key.includes(' ') || key.length >= 8;
  const keys = (record: ScopedRecord): string[] => [record.name, record.service ?? ''].map(nameKey).filter((key) => key && strong(key));
  const region = (record: ScopedRecord): string => geo.stateRegion[record.state] ?? '';
  const byKey = new Map<string, ScopedRecord[]>();
  for (const record of records) if (record.source === 'directory') for (const key of keys(record)) byKey.set(`${region(record)}|${key}`, [...(byKey.get(`${region(record)}|${key}`) ?? []), record]);
  const kept: ScopedRecord[] = [];
  const dropped: string[] = [];
  const pairs: DedupePair[] = [];
  const merged = new Map<string, ScopedRecord[]>();
  for (const record of records) {
    let owner: ScopedRecord | undefined;
    let via: DedupePair['via'] | undefined;
    if (record.source === 'national') {
      for (const key of keys(record)) {
        for (const candidate of byKey.get(`${region(record)}|${key}`) ?? []) {
          const host = (record.hosts ?? []).some((h) => (candidate.hosts ?? []).includes(h));
          const place = (record.localities ?? []).some((l) => (candidate.localities ?? []).includes(l));
          if (host || place) { owner = candidate; via = host ? 'link host' : 'locality'; break; }
        }
        if (owner) break;
      }
    }
    if (owner && via) {
      dropped.push(record.id);
      pairs.push({ directoryId: owner.id, directoryName: owner.name, nationalId: record.id, nationalName: record.name, nationalState: record.state, via });
      if (record.state !== owner.state) merged.set(owner.id, [...(merged.get(owner.id) ?? []), record]);
    } else kept.push(record);
  }
  const out = kept.map((record) => {
    const stateCards = merged.get(record.id);
    if (!stateCards) return record;
    const alsoIn = [...new Set(stateCards.map(card => card.state))].sort();
    return { ...record, stateCards, alsoIn };
  });
  return { records: out, dropped, pairs };
}

// ---- captain facts (patch 35) ------------------------------------------------------------------
// What a guide published about their own business after an approved claim ("From the captain": heated boat, drift boat,
// Siletz River, out of Milwaukie). The server builds it from the public batch read (lib/scoped-search/captain.ts) and passes it
// in per request; core never reads anything itself. Without it every search runs exactly as before.

/** One plain-language phrase of a query that a captain's answer can satisfy. */
export interface CaptainTerm {
  /** The words as written, normalised ("heated boat"). A listing whose own text has every one of them also satisfies the term. */
  words: string[];
  /** The published facts that satisfy it (any one). */
  facts: readonly string[];
  /** Soft terms (a month, a trip length, kid- or beginner-friendly) only rank: a listing that does not say is not ruled out. */
  soft: boolean;
}
export interface CaptainFacts {
  /** The captain terms of a free-text query, and the words left over (searched in the listing text as before). */
  read(q: string): { terms: CaptainTerm[]; rest: string[] };
  /** Does the record's published checklist hold this fact? */
  has(recordId: string, fact: string): boolean;
  /** The species groups the captain lists, each with its fact (for the reason line). */
  species(recordId: string): readonly { group: string; fact: string }[];
  /** The short words for the matched facts, in the captain's own answers ("heated boat", "Siletz River"). */
  reason(recordId: string, facts: readonly string[]): string;
  /** Every single word a captain phrase uses (waters, ports, business names, boat styles): never "corrected" as a misspelling. */
  vocabulary: ReadonlySet<string>;
}

interface Plan {
  words: string[];
  terms: CaptainTerm[];
  rest: string[];
  captain?: CaptainFacts;
}
const planOf = (query: Pick<ScopedQuery, 'q'>, captain: CaptainFacts | undefined): Plan => {
  const words = normalize(query.q).split(' ').filter(Boolean);
  if (!captain || words.length === 0) return { words, terms: [], rest: words, ...(captain ? { captain } : {}) };
  const read = captain.read(query.q);
  return { words, terms: read.terms, rest: read.rest.flatMap((word) => normalize(word).split(' ')).filter(Boolean), captain };
};

// These water names also occur as unrelated tokens ("lake" with "experience", "cape" with a cod listing).
// Keep ordinary partial name searches loose. A captain can still confirm a named water directly.
const PLACE_NAMES = new Set(['lake erie', 'lake michigan', 'lake ontario', 'lake superior', 'lake huron', 'cape cod',
  'michigan city', 'virginia beach', 'delaware river']);
// A state's name inside a place name is one name: "Kentucky Lake" is not every lake in Kentucky.
const STATE_WORD = '(?:alabama|alaska|arizona|arkansas|california|colorado|connecticut|delaware|florida|georgia|hawaii|idaho|illinois|indiana|iowa|kansas|kentucky|louisiana|maine|maryland|massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|nevada|new hampshire|new jersey|new mexico|new york|north carolina|north dakota|ohio|oklahoma|oregon|pennsylvania|rhode island|south carolina|south dakota|tennessee|texas|utah|vermont|virginia|washington|west virginia|wisconsin|wyoming)';
const STATE_PLACE = new RegExp(`\\b(?:${STATE_WORD} (?:lake|sound|harbor|springs|river|city|beach|bay|inlet)|(?:lake|port|mount|arroyo) ${STATE_WORD})\\b`, 'g');
/** The multi-word place names in a query, which a listing must carry whole. Worked out once per word list: a search tests thousands of listings with the same one. */
const wholeNames = new WeakMap<readonly string[], readonly string[]>();
function wholeNamesIn(words: readonly string[]): readonly string[] {
  let names = wholeNames.get(words);
  if (!names) {
    const pairs = words.slice(1).map((word, at) => `${words[at]} ${word}`);
    names = [...Array.from(words.join(' ').matchAll(STATE_PLACE), ([name]) => name), ...pairs.filter((pair) => PLACE_NAMES.has(pair))];
    wholeNames.set(words, names);
  }
  return names;
}
function matchesWords(hay: string, words: readonly string[]): boolean {
  if (words.length === 0) return true;
  return words.every((word) => hay.includes(word)) && wholeNamesIn(words).every((name) => ` ${hay} `.includes(` ${name} `));
}

/**
 * Does a record match the query's words and species, and which captain facts did it meet?
 * Every hard term is met by the listing's own words or by a published fact; soft terms never rule a listing out.
 * Without captain facts this is the old rule: every word of q in the listing text.
 */
function matchRecord(record: ScopedRecord, query: ScopedQuery, plan: Plan, skip: 'species' | 'water' | 'none'): { ok: boolean; met: string[] } {
  const met: string[] = [];
  if (!matchesWords(record.hay, plan.rest)) return { ok: false, met };
  for (const term of plan.terms) {
    const facts = term.facts.filter((fact) => plan.captain!.has(record.id, fact));
    met.push(...facts);
    if (!term.soft && facts.length === 0 && !matchesWords(record.hay, term.words)) return { ok: false, met };
  }
  if (skip !== 'species' && query.species && !speciesSatisfies(record.species, query.species)) {
    const told = plan.captain?.species(record.id).filter((entry) => speciesSatisfies([entry.group], query.species)) ?? [];
    if (told.length === 0) return { ok: false, met };
    met.push(...told.map((entry) => entry.fact));
  } else if (skip !== 'species' && query.species && plan.captain) {
    // The listing already lists it; the captain saying so too is still a reason to show.
    met.push(...plan.captain.species(record.id).filter((entry) => speciesSatisfies([entry.group], query.species)).map((entry) => entry.fact));
  }
  if (skip !== 'water' && query.water && !record.waterTypes.includes(query.water)) return { ok: false, met };
  return { ok: true, met };
}

// ---- running a query ---------------------------------------------------------------------------

export interface Choice { slug: string; label: string; count: number }
export interface ScopedResult {
  query: ScopedQuery;
  scopeLabel: string;
  total: number;
  page: number;
  pages: number;
  /** The rows of this page, in order. */
  rows: ScopedRecord[];
  /** Ids of every match in order (the parity tests and the deep link use it). */
  ids: string[];
  /** Species present in the scope (after q and water), most listed first, at most 20, nothing with 0 results. The selected one is always present. */
  speciesChoices: Choice[];
  waterChoices: Choice[];
  /** Narrower places that still have results: regions of All US, states of a region. Never offered at 0. */
  places: Choice[];
  /** With no result: broader searches that do have results. */
  recovery: { label: string; query: ScopedQuery; total: number }[];
}

const scoreOf = (record: ScopedRecord, words: string[]): number => {
  if (words.length === 0) return 0;
  const phrase = words.join(' ');
  const names = [record.name, record.service ?? '', ...(record.aliases ?? [])].map(normalize);
  if (names.includes(phrase)) return 0;
  if (names.some((name) => name.startsWith(phrase))) return 1;
  return names.some((name) => name.includes(phrase)) ? 2 : 3;
};

function choices(counts: Map<string, number>, selected: string, cap: number): Choice[] {
  const list = [...counts].filter(([, count]) => count > 0).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const top = list.slice(0, cap);
  // The selected value is kept only when it has results; a value with none is never added (the page says so instead).
  if (selected && (counts.get(selected) ?? 0) > 0 && !top.some(([label]) => label === selected)) {
    top[cap - 1] = [selected, counts.get(selected)!];
  }
  return top.map(([label, count]) => ({ slug: slugify(label), label, count }));
}

const SINGLE_STATE_REGIONS = new Set(['California', 'Alaska', 'Hawaii']);
const NO_ARTICLE = new Set([...SINGLE_STATE_REGIONS, 'New England']);
/** A state page retains its scope even when its slug also names a whole region. */
export function singleStateName(scope: Scope): string | undefined {
  return scope.kind === 'state' || (scope.kind === 'macro' && SINGLE_STATE_REGIONS.has(scope.name)) ? scope.name : undefined;
}
export function scopeLabel(scope: Scope): string {
  return scope.kind === 'all' ? 'the whole US' : scope.kind === 'macro' && !NO_ARTICLE.has(scope.name) ? `the ${scope.name}` : scope.name;
}

// Match each state's facts independently, then collapse to one directory identity.
// A broad query may match only the secondary state. Only matching states contribute
// to place counts. A facet may union labels only after applying its other filters.
function matchingView(original: ScopedRecord, query: ScopedQuery, geo: ScopeGeo, plan: Plan, skip: 'species' | 'water' | 'none') {
  if (!inScope(original, query.scope, geo)) return;
  if (!original.stateCards?.length) {
    const match = matchRecord(original, query, plan, skip);
    return match.ok ? { record: original, met: match.met } : undefined;
  }
  const matches: { record: ScopedRecord; met: string[] }[] = [];
  for (const card of [original, ...original.stateCards]) {
    if (!inScope({ state: card.state }, query.scope, geo)) continue;
    const record = card === original ? original : {
      ...original, id: card.id, state: card.state, species: card.species, waterTypes: card.waterTypes,
      place: card.place, placeLabel: card.placeLabel,
      hay: [hayOf([original.name, original.service ?? '']), card.hay].join(' | '),
    };
    const match = matchRecord(record, query, plan, skip);
    if (match.ok) matches.push({ record, met: match.met });
  }
  // Prefer a card that can substantiate the captain line when both states match.
  matches.sort((a, b) => b.met.length - a.met.length);
  const first = matches[0];
  if (!first) return;
  const alsoIn = [...new Set(matches.map(m => m.record.state))].filter(state => state !== first.record.state);
  const record = { ...first.record, id: original.id, alsoIn, captainIds: matches.map(m => m.record.id) };
  if (skip === 'species') record.species = [...new Set(matches.flatMap(m => m.record.species))];
  if (skip === 'water') record.waterTypes = [...new Set(matches.flatMap(m => m.record.waterTypes))];
  return { record, met: first.met };
}

function filterRecords(records: readonly ScopedRecord[], query: ScopedQuery, geo: ScopeGeo, skip: 'species' | 'water' | 'none' = 'none', captain?: CaptainFacts): ScopedRecord[] {
  const plan = planOf(query, captain);
  const matches: ScopedRecord[] = [];
  for (const original of records) {
    const match = matchingView(original, query, geo, plan, skip);
    if (match) matches.push(match.record);
  }
  return matches;
}
/** Every record the query matches, in no particular order (the phrase reader uses it to find where a town or water is). */
export function hasMatchingRecord(records: readonly ScopedRecord[], geo: ScopeGeo, query: ScopedQuery, captain?: CaptainFacts): boolean {
  const plan = planOf(query, captain);
  return records.some(record => matchingView(record, query, geo, plan, 'none'));
}

export const matchingRecords = (records: readonly ScopedRecord[], geo: ScopeGeo, query: ScopedQuery, captain?: CaptainFacts): ScopedRecord[] => filterRecords(records, query, geo, 'none', captain);

/**
 * Patch 25c: national cards with an active Premium placement go first, in their ordinary order, and are marked.
 * Only a browse (no name or place words) is reordered: a name search keeps its closest-match order, as on /guides.
 */
function placeSponsored(matches: ScopedRecord[], words: readonly string[], sponsored: ReadonlySet<string> | undefined): ScopedRecord[] {
  if (!sponsored?.size || words.length > 0) return matches;
  const placed = (record: ScopedRecord) => record.source === 'national' && sponsored.has(record.id);
  return [...matches.filter(placed).map((record): ScopedRecord => ({ ...record, sponsored: true })), ...matches.filter((record) => !placed(record))];
}

/** Most published captain facts shown on one card. */
const MAX_CAPTAIN_REASONS = 4;

export function runScopedSearch(records: readonly ScopedRecord[], geo: ScopeGeo, query: ScopedQuery, options: { recover?: boolean; sponsored?: ReadonlySet<string>; captain?: CaptainFacts } = {}): ScopedResult {
  const { captain } = options;
  const plan = planOf(query, captain);
  const words = plan.words;
  // A listing whose captain confirmed what was asked comes right after name matches, and says why.
  const found: { record: ScopedRecord; met: number; score: number; key: string }[] = [];
  for (const original of records) {
    const match = matchingView(original, query, geo, plan, 'none');
    if (!match) continue;
    const { record } = match;
    const met = [...new Set(match.met)];
    const reason = met.length && captain ? captain.reason(record.captainIds?.[0] ?? record.id, met).split(' · ').filter(Boolean).slice(0, MAX_CAPTAIN_REASONS).join(' · ') : '';
    // Finder shows the directory profile even when another state's checklist matched.
    const attribution = reason && record.stateCards?.length ? `${record.state} · ${reason}` : reason;
    found.push({ record: attribution ? { ...record, captain: attribution } : record, met: reason ? met.length : 0, score: scoreOf(record, words), key: nameKey(record.name) });
  }
  const nameHit = (entry: { score: number }): number => (entry.score < 3 ? entry.score : 3);
  // The name key is part of each entry: working it out inside the comparison costs more than the rest of the search together.
  found.sort((a, b) => nameHit(a) - nameHit(b) || b.met - a.met || a.key.localeCompare(b.key) || a.record.id.localeCompare(b.record.id));
  const matches = placeSponsored(found.map((entry) => entry.record), words, options.sponsored);
  const total = matches.length;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(query.page, pages);
  const tally = (list: readonly ScopedRecord[], pick: (record: ScopedRecord) => readonly string[]): Map<string, number> => {
    const counts = new Map<string, number>();
    for (const record of list) for (const label of pick(record)) counts.set(label, (counts.get(label) ?? 0) + 1);
    return counts;
  };
  const speciesBase = filterRecords(records, query, geo, 'species', captain);
  const waterBase = filterRecords(records, query, geo, 'water', captain);
  // Places that still have results under the other filters: regions of All US, states of a region.
  const placeBase = filterRecords(records, { ...query, scope: ALL_US }, geo, 'none', captain);
  const placeCounts = new Map<string, number>();
  for (const record of placeBase) {
    // A merged profile counts once for each place it is listed in.
    const places = new Set(statesOfRecord(record).flatMap((state) => (query.scope.kind === 'all' ? geo.stateRegion[state] ?? [] : query.scope.kind === 'macro' && geo.stateRegion[state] === query.scope.name ? state : [])));
    for (const place of places) placeCounts.set(place, (placeCounts.get(place) ?? 0) + 1);
  }
  const speciesCounts = tally(speciesBase, (record) => {
    const published = record.captainIds && captain
      ? record.captainIds.flatMap(id => captain.species(id))
      : captain?.species(record.id);
    return published?.length ? [...new Set([...record.species, ...published.map(entry => entry.group)])] : record.species;
  });
  // Family members can overlap. The filtered result already counts each guide once.
  if (isSpeciesFamily(query.species)) speciesCounts.set(query.species, total);
  const result: ScopedResult = {
    query: { ...query, page },
    scopeLabel: scopeLabel(query.scope),
    total,
    page,
    pages,
    rows: matches.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
    ids: matches.map((record) => record.id),
    speciesChoices: choices(speciesCounts, query.species, MAX_SPECIES_CHOICES),
    waterChoices: choices(tally(waterBase, (record) => record.waterTypes), query.water, WATER_TYPES.length),
    places: choices(placeCounts, '', 60).sort((a, b) => a.label.localeCompare(b.label)),
    recovery: [],
  };
  if (total === 0 && options.recover !== false) result.recovery = recoveries(records, geo, query, captain);
  return result;
}

/** Broader searches that have results, each built by dropping one condition. At most three, none with 0 results. */
function recoveries(records: readonly ScopedRecord[], geo: ScopeGeo, query: ScopedQuery, captain?: CaptainFacts): ScopedResult['recovery'] {
  const options: { label: string; query: ScopedQuery }[] = [];
  if (query.water) options.push({ label: 'any type of water', query: { ...query, water: '', page: 1 } });
  if (query.species) options.push({ label: 'any species', query: { ...query, species: '', page: 1 } });
  if (query.q) options.push({ label: 'without the search words', query: { ...query, q: '', page: 1 } });
  if (query.scope.kind !== 'all') {
    const region = query.scope.kind === 'state' ? geo.stateRegion[query.scope.name] : undefined;
    if (region) options.push({ label: region, query: { ...query, scope: { kind: 'macro', slug: slugify(region), name: region }, page: 1 } });
    options.push({ label: 'the whole US', query: { ...query, scope: ALL_US, page: 1 } });
  }
  const out: ScopedResult['recovery'] = [];
  for (const option of options) {
    const total = filterRecords(records, option.query, geo, 'none', captain).length;
    if (total > 0) out.push({ label: option.label, query: option.query, total });
    if (out.length === 3) break;
  }
  return out;
}

// ---- the deep link -----------------------------------------------------------------------------

/** "See all 37 steelhead guides in the Pacific Northwest": built from the validated query, never from model text. */
export function deepLink(query: ScopedQuery, total: number): { href: string; label: string } {
  const fish = query.species ? `${query.species.toLowerCase().replace(/ \(.*\)$/, '')} ` : '';
  const water = query.water ? ` (${query.water.toLowerCase()})` : '';
  const where = query.scope.kind === 'all' ? ' across the US' : ` in ${scopeLabel(query.scope)}`;
  const text = query.q ? ` matching “${query.q}”` : '';
  const noun = total === 1 ? 'guide' : 'guides';
  return { href: scopedUrl({ ...query, page: 1 }), label: `See ${total === 1 ? 'the' : 'all'} ${total.toLocaleString('en-US')} ${fish}${noun}${water}${where}${text}` };
}

/** First sentence of the search page's summary line, also used by the chatbot. */
export const countLine = (result: ScopedResult): string => `${result.total.toLocaleString('en-US')} ${result.total === 1 ? 'guide' : 'guides'}${result.query.species ? ` listing ${speciesPhrase(result.query.species)}` : ''} in ${result.scopeLabel}`;

// ---- records -----------------------------------------------------------------------------------

/** The part of a national profile (lib/national-profiles/profiles-index.json) that search reads. */
export interface IndexedProfile {
  id: string; path: string; name: string; service_name?: string | null; state: string; region?: string;
  vessel?: string; captain?: string; locations?: { value: string }[];
  hosts?: string[]; location_label?: string; location_value?: string; species?: string[]; water_types?: string[];
  claimed?: true; reviews_summary?: { text: string };
}
/** The part of a directory entry (lib/directory.ts) that search reads. */
export interface DirectoryLike {
  id: string; name: string; business: string | null; states: readonly string[]; href: string; areas?: readonly string[];
  hosts?: readonly string[]; advertisedSpecies?: readonly string[]; advertisedWaters?: readonly string[]; communityListing?: boolean; testFixture?: boolean;
  /** Patch 35: the words /guides also searches (other names, methods such as "Dory fishing", trip kinds), so /search finds every guide it does. */
  searchAliases?: readonly string[]; advertisedMethods?: readonly string[]; advertisedTrips?: readonly string[];
}

/** "Lewiston, ID" -> ["lewiston"]: the town of a location line, for matching only. */
const localityOf = (value: string | undefined): string[] => { const town = normalize((value ?? '').split(',')[0] ?? ''); return town ? [town] : []; };

export function nationalRecord(profile: IndexedProfile): ScopedRecord {
  const service = profile.service_name && nameKey(profile.service_name) !== nameKey(profile.name) ? profile.service_name : undefined;
  const species = speciesGroups(profile.species ?? []);
  const aliases = [profile.captain, ...(profile.vessel ?? '').split(/[,;]|\s+\/\s+/)]
    .flatMap((label) => label?.trim() ? [label.trim()] : []);
  const place = profile.location_value || profile.region || undefined;
  return {
    id: profile.id, source: 'national', href: profile.path, name: profile.name, ...(service ? { service } : {}), state: profile.state,
    ...(place ? { place, placeLabel: profile.location_value ? profile.location_label ?? 'Listed locality' : 'Region' } : {}), species, waterTypes: [...(profile.water_types ?? [])],
    ...(aliases.length ? { aliases } : {}),
    hay: hayOf([profile.name, profile.service_name ?? '', ...aliases, ...(profile.locations ?? []).flatMap(location => location.value === place ? [] : [location.value]), profile.state, profile.region ?? '', profile.location_value ?? '', ...(profile.species ?? []), ...species, ...(profile.water_types ?? [])]),
    hosts: [...(profile.hosts ?? [])], localities: localityOf(profile.location_value),
    ...(profile.claimed ? { claimed: true as const } : {}),
    ...(profile.reviews_summary ? { review: profile.reviews_summary } : {}),
  };
}

/** A directory profile is a record once per state it is in the directory for; the card names its first state. */
export function directoryRecord(entry: DirectoryLike): ScopedRecord | undefined {
  if (entry.communityListing || entry.testFixture) return undefined;
  const state = entry.states[0];
  if (!state) return undefined;
  const species = speciesGroups(entry.advertisedSpecies ?? []);
  const place = entry.areas?.[0];
  return {
    id: entry.id, source: 'directory', href: entry.href, name: entry.name, ...(entry.business && nameKey(entry.business) !== nameKey(entry.name) ? { service: entry.business } : {}),
    state, ...(place ? { place, placeLabel: 'Registry area' } : {}), species, waterTypes: [],
    hosts: [...(entry.hosts ?? [])], localities: (entry.areas ?? []).map(normalize).filter(Boolean),
    hay: hayOf([entry.name, entry.business ?? '', ...(entry.searchAliases ?? []), ...entry.states, ...(entry.areas ?? []), ...(entry.advertisedWaters ?? []), ...(entry.advertisedSpecies ?? []), ...species,
      ...(entry.advertisedMethods ?? []), ...(entry.advertisedTrips ?? [])]),
  };
}

/** Both sources as one list. Directory profiles come first so a same-operator national row is the one dropped. */
export function buildRecords(directory: readonly DirectoryLike[], national: readonly IndexedProfile[], geo: ScopeGeo): { records: ScopedRecord[]; dropped: string[]; pairs: DedupePair[] } {
  const own = directory.flatMap((entry) => directoryRecord(entry) ?? []);
  return dedupeRecords([...own, ...national.map(nationalRecord)], geo);
}
