// Adapter for the Oregon / Washington guide directory (the /guides page).
//
// The directory is not a database table. It is built at module load from files in the app
// (lib/directory.ts: `directoryEntries`), and /guides filters that array with
// `filterDirectoryEntries` after `parseDirectoryState` has validated the URL. The database only
// adds published review summaries and, behind flags, public trip evidence. DIRECTORY-CONTEXT.md
// in engineering/guide-finder-full has the full map.
//
// This file contains no site import, so it runs under `node --test` with a fake site:
//   DirectorySite          what the adapter needs from the site, as plain data and functions.
//   SiteDirectoryAdapter   turns site results into Guide Finder cards. It copies named fields
//                          only, so a field that is not listed here cannot reach a response.
//   directory-live.ts      the one implementation of DirectorySite, made of the site's own
//                          exported functions (server only).
import type { SearchResult } from './search';
import { DIRECTORY_HREF, DIRECTORY_STATES, MAX_LIMIT, normalize } from './search';
import type { Card } from './types';
import { NO_REVIEWS_TEXT, ORIGIN_LABEL } from './types';

/**
 * Every query parameter the /guides page reads (lib/directory-url.ts), except `page` and
 * `unavailable`. `run()` receives these names and nothing else.
 */
export const DIRECTORY_PARAMS = [
  'q', 'state', 'area', 'water', 'port', 'species', 'method', 'gear', 'features', 'boatMake', 'boatModel', 'firstTimers',
  'minBoatLength', 'electronicsCategory', 'electronicsBrand', 'electronicsModel', 'rodBrand', 'rodModel', 'reelBrand', 'reelModel', 'month',
] as const;
export type DirectoryParam = typeof DIRECTORY_PARAMS[number];
export type DirectoryParams = Partial<Record<DirectoryParam, string>>;

/** The fields of a directory entry the adapter reads. Anything else on the object is ignored. */
export interface SiteGuide {
  id: string;
  name: string;
  business: string | null;
  states: readonly string[];
  /** Profile path, "/guides/og-0000785" or "/washington/wa-051". */
  href: string;
  communityListing?: boolean;
  testFixture?: boolean;
}

/** A charter offering row. The page lists these under "Charter offerings"; they have no profile page. */
export interface SiteCharter {
  id: string;
  operator: string;
  boat?: string;
  city: string;
  state: string;
  /** The rest of the row as the page prints it ("Albacore tuna · Live-bait fishing · Operator team"). */
  summary: string;
  /** The /guides search that lists this row. */
  url: string;
}

/**
 * One printed line. `unverified` marks a claim read from a public page (the guide's own website or a
 * public directory page) that Rate Your Guide has not verified; its label is the site's own wording
 * for such claims and must be shown with the value wherever the value is shown.
 */
export interface SiteLine { label: string; value: string; unverified?: true }
export interface SiteRating { count: number; averageQuality: number | null }

/** One search of the directory, exactly as /guides would run it for the same query string. */
export interface SiteRun {
  /** The filters the page kept after validating the parameters, by parameter name, as it words them. */
  applied: DirectoryParams;
  /** The page's "this search link contains a filter that is no longer available": nothing is returned. */
  unavailable: boolean;
  /** `directoryUrl()` for the validated state: the same search on /guides. */
  url: string;
  /** Every matching guide, in the page's ordinary (unsponsored) order. */
  guides: readonly SiteGuide[];
  charters: readonly SiteCharter[];
  /** With no match: what the page's empty state offers (lib/directory-recovery.ts). */
  alternatives: readonly { label: string; count: number }[];
}

export interface SiteVocabulary {
  species: readonly string[];
  methods: readonly string[];
  waters: readonly string[];
  ports: readonly string[];
  areas: readonly string[];
  /** Profiles that list any species, method or trip type, and any water. Most list neither. */
  profilesWithFishing: number;
  profilesWithWaters: number;
}

export interface DirectorySite {
  /** Every public directory entry. */
  guides(): Promise<readonly SiteGuide[]>;
  /** Number of charter offering rows the page can list. */
  charterCount(): number;
  run(params: DirectoryParams): Promise<SiteRun>;
  /** The labelled lines of a result card, as the page prints them for this state filter ("All", "Oregon", "Washington"). */
  cardLines(guide: SiteGuide, state: string): SiteLine[];
  /** The labelled lines of the public profile page. */
  profileLines(guide: SiteGuide): SiteLine[];
  /** True for a path the site serves as a public guide profile (lib/canonical-share.ts). */
  isProfilePath(path: string): boolean;
  /** The directory's canonical label for a fish name in an angler's words, or undefined. */
  speciesLabel(text: string): string | undefined;
  /** Whether /guides shows rating tiles at all in this deployment. */
  ratingsShown(): boolean;
  /** Published review summaries for at most 30 guides, by guide id. Missing id: no summary available. */
  ratings(guides: readonly SiteGuide[]): Promise<ReadonlyMap<string, SiteRating>>;
  vocabulary(): SiteVocabulary;
}

export interface DirectoryQuery {
  text?: string;
  state?: string;
  area?: string;
  water?: string;
  port?: string;
  species?: string;
  method?: string;
  month?: number;
  firstTimers?: boolean;
  /** Further /guides parameters in URL form, for the equipment filters ("gear=...&minBoatLength=24"). */
  more?: string;
  limit: number;
}

export interface GuideDetail {
  card: Card;
  /** Public profile fields, labelled as on the profile page. */
  fields: SiteLine[];
  notPublished: readonly string[];
}

export interface DirectoryCoverage {
  available: boolean;
  profiles: number;
  byState: { state: string; profiles: number }[];
  charterOfferings: number;
  ratingsShown: boolean;
  vocabulary: SiteVocabulary;
}

export interface DirectoryAdapter {
  /** States served by the directory. */
  readonly states: readonly string[];
  /** Structured search with the page's own filters. Never throws. */
  search(query: DirectoryQuery): Promise<SearchResult>;
  /** Deterministic search for an angler's own words (state already taken out). Never throws. */
  ask(text: string, state: string | undefined, limit: number): Promise<SearchResult>;
  /** One profile's public fields, by card key ("directory/<id>"). */
  guide(key: string): Promise<GuideDetail | undefined>;
  /** Re-read one card by key. */
  cardByKey(key: string): Promise<Card | undefined>;
  /** Patch 53: the public profile at this site path ("/guides/<slug>", "/washington/<id>"), for the help bot's page context. Optional. */
  cardByHref?(href: string): Promise<Card | undefined>;
  coverage(): Promise<DirectoryCoverage>;
}

/** What a directory profile never carries. Said by get_guide and in the system prompt. */
export const DIRECTORY_NOT_PUBLISHED: readonly string[] = [
  'prices', 'availability or open dates', 'booking', 'phone numbers', 'email addresses', 'current licence or insurance status', 'the text of individual reviews',
];

export const DIRECTORY_REGION = { title: 'Oregon and Washington guide directory', href: DIRECTORY_HREF } as const;
const EMPTY_VOCABULARY: SiteVocabulary = { species: [], methods: [], waters: [], ports: [], areas: [], profilesWithFishing: 0, profilesWithWaters: 0 };
const KEY_PREFIX = 'directory/';
const CHARTER_PREFIX = 'directory/charter/';
const MAX_LINES = 8;
const MAX_LINE_CHARS = 240;
const RATINGS_PER_REQUEST = 30;

const PARAM_WORDS: Readonly<Record<DirectoryParam, string>> = {
  q: 'search text', state: 'state', area: 'registry area', water: 'water', port: 'departure port', species: 'species', method: 'method',
  gear: 'gear', features: 'features', boatMake: 'boat make', boatModel: 'boat model', firstTimers: 'good for first-timers', minBoatLength: 'minimum boat length (ft)',
  electronicsCategory: 'electronics', electronicsBrand: 'electronics brand', electronicsModel: 'electronics model',
  rodBrand: 'rod brand', rodModel: 'rod model', reelBrand: 'reel brand', reelModel: 'reel model', month: 'month',
};

/** Words in a question that describe the request, not the place, fish or operator. */
const GENERIC = new Set(('guide guides guided guiding charter charters fishing fish trip trips outfitter outfitters captain captains boat boats service services ' +
  'a an the on in at of for near around by to from with and or my me we i want need looking look find good best book booking day half full').split(' '));

const plural = (count: number, one: string, many = `${one}s`): string => `${count.toLocaleString('en-US')} ${count === 1 ? one : many}`;
const clip = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

function describe(applied: DirectoryParams): string {
  const parts = DIRECTORY_PARAMS.flatMap((key) => {
    const value = applied[key];
    if (!value) return [];
    return key === 'firstTimers' ? [PARAM_WORDS[key]] : [`${PARAM_WORDS[key]} "${clip(value, 60)}"`];
  });
  return parts.length > 0 ? parts.join(', ') : 'all listings';
}

/** Same sentence as components/GuideSearchRating.tsx. */
export function ratingText(rating: SiteRating): { text: string; count: number; average?: string } | undefined {
  if (rating.count === 0) return { text: NO_REVIEWS_TEXT, count: 0 };
  if (rating.averageQuality === null || !(rating.averageQuality >= 1 && rating.averageQuality <= 5)) return undefined;
  const average = rating.averageQuality.toFixed(1);
  const count = new Intl.NumberFormat('en-US').format(rating.count);
  return { text: `${average} out of 5, ${count} published ${rating.count === 1 ? 'review' : 'reviews'}`, count: rating.count, average };
}

export class SiteDirectoryAdapter implements DirectoryAdapter {
  readonly states = DIRECTORY_STATES;

  constructor(private readonly site: DirectorySite) {}

  /** The page's visibility rule, applied again here: a public profile path, not a community suggestion, not a test fixture. */
  private isPublic(guide: SiteGuide): boolean {
    return !guide.communityListing && !guide.testFixture && typeof guide.href === 'string' && this.site.isProfilePath(guide.href);
  }

  private lines(lines: readonly SiteLine[]): SiteLine[] {
    // An unverified line keeps its whole label (the label is the disclosure) and is never cut off by the line limit.
    const kept = lines.filter((line) => line.label && line.value);
    const chosen = [...kept.filter((line) => !line.unverified).slice(0, Math.max(0, MAX_LINES - kept.filter((line) => line.unverified).length)), ...kept.filter((line) => line.unverified)];
    return kept.filter((line) => chosen.includes(line)).map((line) => (line.unverified
      // Whatever the source sends, an unverified value is never shown under a label that does not say so.
      ? { label: clip(/not verified/i.test(line.label) ? line.label : `${line.label} (not verified by Rate Your Guide)`, 140), value: clip(line.value, 400), unverified: true as const }
      : { label: clip(line.label, 60), value: clip(line.value, MAX_LINE_CHARS) }));
  }

  private profileCard(guide: SiteGuide, scope: string, rating?: SiteRating): Card {
    const shown = rating ? ratingText(rating) : undefined;
    const details = this.lines(this.site.cardLines(guide, scope));
    return {
      key: `${KEY_PREFIX}${guide.id}`,
      origin: 'directory',
      originLabel: ORIGIN_LABEL.directory,
      directoryKind: 'profile',
      name: guide.name,
      ...(guide.business ? { business: guide.business } : {}),
      state: guide.states.join(' and '),
      href: guide.href,
      stateHref: DIRECTORY_HREF,
      region: { ...DIRECTORY_REGION },
      locations: [],
      sources: [],
      ...(details.length > 0 ? { details } : {}),
      ...(shown ? { rating: shown } : {}),
    };
  }

  private charterCard(charter: SiteCharter): Card {
    return {
      key: `${CHARTER_PREFIX}${charter.id}`,
      origin: 'directory',
      originLabel: ORIGIN_LABEL.directory,
      directoryKind: 'charter-offering',
      name: charter.operator,
      ...(charter.boat ? { vessel: charter.boat } : {}),
      state: charter.state,
      href: charter.url,
      stateHref: DIRECTORY_HREF,
      region: { ...DIRECTORY_REGION },
      locations: [],
      sources: [],
      details: this.lines([{ label: 'Charter offering', value: [`${charter.city}, ${charter.state}`, charter.summary].filter(Boolean).join(' · ') }]),
    };
  }

  private async ratingsFor(guides: readonly SiteGuide[]): Promise<ReadonlyMap<string, SiteRating>> {
    if (guides.length === 0 || !this.site.ratingsShown()) return new Map();
    try {
      return await this.site.ratings(guides.slice(0, RATINGS_PER_REQUEST));
    } catch {
      return new Map(); // the page shows "Rating unavailable"; a card simply has no rating line
    }
  }

  private unavailable(): SearchResult {
    return {
      status: 'directory_only',
      message: `The Oregon and Washington guide directory could not be searched just now. It has its own search at ${DIRECTORY_HREF}.`,
      state: { name: 'Oregon and Washington', href: DIRECTORY_HREF, cards: 0 },
      total: 0,
      rows: [],
      links: [{ href: DIRECTORY_HREF, label: 'Oregon and Washington guide directory' }],
    };
  }

  private async result(run: SiteRun, limit: number, lead?: string): Promise<SearchResult> {
    const guides = run.guides.filter((guide) => this.isPublic(guide));
    const total = guides.length + run.charters.length;
    const what = describe(run.applied);
    const scope = run.applied.state ?? 'All';
    if (total === 0) {
      const offers = run.alternatives.filter((option) => option.count > 0).slice(0, 4);
      const reason = run.unavailable
        ? 'One of the filters is not a value the directory search recognises, so nothing was searched.'
        : `No Oregon or Washington directory listing matches ${what}.`;
      const offer = offers.length > 0 ? ` The directory page offers: ${offers.map((option) => `${option.label} (${plural(option.count, 'match', 'matches')})`).join('; ')}.` : '';
      return {
        status: 'no_match',
        message: `${lead ? `${lead} ` : ''}${reason}${offer} Few profiles list species or waters, so that does not mean nobody fishes there.`,
        total: 0,
        rows: [],
        applied: { ...run.applied },
        ...(offers.length > 0 ? { alternatives: offers.map((option) => ({ label: option.label, matches: option.count })) } : {}),
        links: [{ href: DIRECTORY_HREF, label: 'Oregon and Washington guide directory' }],
      };
    }
    const shownGuides = guides.slice(0, limit);
    const shownCharters = run.charters.slice(0, Math.max(0, limit - shownGuides.length));
    const ratings = await this.ratingsFor(shownGuides);
    const rows = [
      ...shownGuides.map((guide) => this.profileCard(guide, scope, ratings.get(guide.id))),
      ...shownCharters.map((charter) => this.charterCard(charter)),
    ];
    const counts = [guides.length > 0 ? plural(guides.length, 'guide profile') : '', run.charters.length > 0 ? plural(run.charters.length, 'charter offering') : ''].filter(Boolean).join(' and ');
    const shown = limit === 0 ? '' : total > rows.length ? ` Showing the first ${rows.length}.` : '';
    return {
      status: 'ok',
      message: `${lead ? `${lead} ` : ''}The Oregon and Washington guide directory has ${counts} for ${what}.${shown}`,
      total,
      rows,
      applied: { ...run.applied },
      links: [{ href: run.url, label: `${total === 1 ? 'This result' : `All ${total.toLocaleString('en-US')} results`} in the Oregon and Washington guide directory` }],
    };
  }

  private params(query: DirectoryQuery): DirectoryParams | undefined {
    const params: DirectoryParams = {};
    if (query.more) {
      for (const [key, value] of new URLSearchParams(query.more.replace(/^\?/, ''))) {
        if (!(DIRECTORY_PARAMS as readonly string[]).includes(key) || params[key as DirectoryParam] !== undefined) return undefined;
        params[key as DirectoryParam] = value;
      }
    }
    const set = (key: DirectoryParam, value: string | undefined): void => { if (value !== undefined && value.trim()) params[key] = value.trim(); };
    set('q', query.text);
    set('state', query.state);
    set('area', query.area);
    set('water', query.water);
    set('port', query.port);
    set('species', query.species === undefined ? undefined : this.site.speciesLabel(query.species) ?? query.species);
    set('method', query.method);
    if (query.month !== undefined) params.month = String(query.month);
    if (query.firstTimers) params.firstTimers = '1';
    return params;
  }

  async search(query: DirectoryQuery): Promise<SearchResult> {
    const limit = Math.max(0, Math.min(MAX_LIMIT, Math.floor(query.limit)));
    try {
      const params = this.params(query);
      if (!params) return { status: 'invalid', message: `"more" may only hold these /guides parameters, once each: ${DIRECTORY_PARAMS.join(', ')}.`, total: 0, rows: [] };
      const run = await this.site.run(params);
      // A value the page discarded is reported, never silently widened into a bigger result.
      const dropped = DIRECTORY_PARAMS.filter((key) => params[key] !== undefined && run.applied[key] === undefined && !(key === 'q' && Object.keys(run.applied).length > 0));
      if (dropped.length > 0 || run.unavailable) {
        const named = dropped.map((key) => `${PARAM_WORDS[key]} "${clip(params[key] ?? '', 40)}"`).join(', ');
        return {
          status: 'no_match',
          message: `The directory search has no ${named || 'such filter'}. Nothing was searched. list_coverage gives the values it accepts; a place it does not know as a water or port can go in "text".`,
          total: 0,
          rows: [],
          applied: { ...run.applied },
        };
      }
      return await this.result(run, limit);
    } catch {
      return this.unavailable();
    }
  }

  async ask(text: string, state: string | undefined, limit: number): Promise<SearchResult> {
    const capped = Math.max(0, Math.min(MAX_LIMIT, Math.floor(limit)));
    try {
      const scope: DirectoryParams = state && DIRECTORY_STATES.includes(state) ? { state } : {};
      const tokens = normalize(text).split(' ').filter((token) => token && !GENERIC.has(token)).slice(0, 12);
      if (tokens.length === 0) return await this.result(await this.site.run(scope), capped);

      // The fish the angler named, in the directory's own label (longest phrase first).
      let species: string | undefined;
      let place = tokens;
      outer: for (let size = Math.min(3, tokens.length); size >= 1; size -= 1) {
        for (let at = 0; at + size <= tokens.length; at += 1) {
          const label = this.site.speciesLabel(tokens.slice(at, at + size).join(' '));
          if (!label) continue;
          species = label;
          place = [...tokens.slice(0, at), ...tokens.slice(at + size)];
          break outer;
        }
      }
      const asked = tokens.join(' ');
      const where = place.join(' ');

      // 1. Every word, through the page's own text search.
      const first = await this.site.run({ ...scope, q: asked });
      if (first.guides.length + first.charters.length > 0 || !species) return await this.result(first, capped);

      // 2. The fish as the species filter, the rest as a port, a water or text, whichever the page accepts.
      const forms: DirectoryParams[] = where ? [{ port: where }, { water: where }, { q: where }] : [{}];
      const accepted = async (form: DirectoryParams, withSpecies: boolean): Promise<SiteRun | undefined> => {
        const run = await this.site.run({ ...scope, ...form, ...(withSpecies && species ? { species } : {}) });
        if (run.unavailable) return undefined;
        if (form.port && !run.applied.port) return undefined;
        if (form.water && !run.applied.water) return undefined;
        return run.guides.length + run.charters.length > 0 ? run : undefined;
      };
      for (const form of forms) {
        const run = await accepted(form, true);
        if (run) return await this.result(run, capped);
      }
      // 3. Nothing lists that fish there. Say so, and show the place without the fish, then the fish without the place.
      const lead = `Nothing in the Oregon and Washington guide directory matches all of "${clip(asked, 80)}".`;
      if (where) {
        for (const form of forms) {
          const run = await accepted(form, false);
          if (run) return await this.result(run, capped, `${lead} Showing the place without the species filter:`);
        }
        const run = await accepted({}, true);
        if (run) return { ...(await this.result(run, capped, `${lead} Showing the species without the place:`)), relaxed: true };
      }
      return await this.result(first, capped);
    } catch {
      return this.unavailable();
    }
  }

  private async find(key: string): Promise<SiteGuide | undefined> {
    if (!key.startsWith(KEY_PREFIX) || key.startsWith(CHARTER_PREFIX)) return undefined;
    const id = key.slice(KEY_PREFIX.length);
    const guide = (await this.site.guides()).find((candidate) => candidate.id === id);
    return guide && this.isPublic(guide) ? guide : undefined;
  }

  async cardByKey(key: string): Promise<Card | undefined> {
    try {
      const guide = await this.find(key);
      return guide ? this.profileCard(guide, 'All') : undefined;
    } catch {
      return undefined;
    }
  }

  async cardByHref(href: string): Promise<Card | undefined> {
    try {
      const guide = (await this.site.guides()).find((candidate) => candidate.href === href);
      return guide && this.isPublic(guide) ? this.profileCard(guide, 'All') : undefined;
    } catch {
      return undefined;
    }
  }

  async guide(key: string): Promise<GuideDetail | undefined> {
    try {
      const guide = await this.find(key);
      if (!guide) return undefined;
      const rating = (await this.ratingsFor([guide])).get(guide.id);
      return {
        card: this.profileCard(guide, 'All', rating),
        fields: this.lines(this.site.profileLines(guide)),
        notPublished: DIRECTORY_NOT_PUBLISHED,
      };
    } catch {
      return undefined;
    }
  }

  async coverage(): Promise<DirectoryCoverage> {
    try {
      const guides = (await this.site.guides()).filter((guide) => this.isPublic(guide));
      return {
        available: true,
        profiles: guides.length,
        byState: DIRECTORY_STATES.map((state) => ({ state, profiles: guides.filter((guide) => guide.states.includes(state)).length })),
        charterOfferings: this.site.charterCount(),
        ratingsShown: this.site.ratingsShown(),
        vocabulary: this.site.vocabulary(),
      };
    } catch {
      return { available: false, profiles: 0, byState: [], charterOfferings: 0, ratingsShown: false, vocabulary: EMPTY_VOCABULARY };
    }
  }
}

/** No directory: points people at /guides and returns no rows. Used when the live site modules are not wired in. */
export class StubDirectoryAdapter implements DirectoryAdapter {
  readonly states = DIRECTORY_STATES;

  private none(state: string): SearchResult {
    return {
      status: 'directory_only',
      message: `${state} is covered by the Oregon and Washington guide directory at ${DIRECTORY_HREF}, which has its own search.`,
      state: { name: state, href: DIRECTORY_HREF, cards: 0 },
      total: 0,
      rows: [],
    };
  }
  async search(query: DirectoryQuery): Promise<SearchResult> { return this.none(query.state ?? 'Oregon and Washington'); }
  async ask(_text: string, state: string | undefined): Promise<SearchResult> { return this.none(state ?? 'Oregon and Washington'); }
  async guide(): Promise<GuideDetail | undefined> { return undefined; }
  async cardByKey(): Promise<Card | undefined> { return undefined; }
  async coverage(): Promise<DirectoryCoverage> {
    return { available: false, profiles: 0, byState: [], charterOfferings: 0, ratingsShown: false, vocabulary: EMPTY_VOCABULARY };
  }
}
