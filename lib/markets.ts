// Market registry facade. The list itself (LIVE_MARKETS) is defined in
// lib/canonical-share.ts, directly above PUBLIC_PAGES, so the indexing
// allowlist, the sitemap and the middleware read it without a new import.
// Everything else that needs the list (the /states index, the home and
// directory "Published coverage" lines) imports it from here.
//
// To add a market: add one line to LIVE_MARKETS in lib/canonical-share.ts
// (alphabetical by slug) and ship app/<slug>/ and its catalog test.
// tests/states-index.test.mjs fails if the registry, the catalogs and the
// /states page disagree.
import { LIVE_MARKETS, LIVE_MARKET_PATHS } from './canonical-share';
import type { UsRegion } from './canonical-share';

export { LIVE_MARKETS, LIVE_MARKET_PATHS };
export type { UsRegion };
export type LiveMarket = (typeof LIVE_MARKETS)[number];
export type LiveMarketSlug = LiveMarket['slug'];

/** Display order of the regional groups on /states. */
export const US_REGION_ORDER = [
  'West', 'Gulf Coast', 'Southeast', 'Mid-Atlantic', 'Northeast', 'Midwest', 'Plains and Mountain West',
] as const satisfies readonly UsRegion[];

export const marketPath = <S extends string>(market: Readonly<{ slug: S }>) => `/${market.slug}` as const;

/** Live markets grouped by US region, in US_REGION_ORDER; regions with no market are omitted. */
export const MARKETS_BY_US_REGION = US_REGION_ORDER
  .map((region) => ({ region, markets: LIVE_MARKETS.filter((market) => market.usRegion === region) }))
  .filter((group) => group.markets.length > 0);

/** The searchable Oregon and Washington directory. It is not a catalog market and has its own count. */
export const DIRECTORY_COVERAGE = {
  href: '/guides',
  label: 'Oregon and Washington guide directory',
  states: ['Oregon', 'Washington'],
} as const;

/**
 * States with published coverage, each counted once: the directory states plus the state of every
 * live market. It is a set of state names, not a count of markets, so a state with two markets, or
 * a market in a directory state, is not counted twice.
 */
export const PUBLISHED_STATES: readonly string[] = Array.from(
  new Set<string>([...DIRECTORY_COVERAGE.states, ...LIVE_MARKETS.map((market) => market.state)]),
);
export const PUBLISHED_STATE_COUNT = PUBLISHED_STATES.length;

/** Cards on all live market pages. Does not include the Oregon and Washington directory. */
export const MARKET_CARD_TOTAL = LIVE_MARKETS.reduce((total, market) => total + market.cards, 0);

// ---------------------------------------------------------------------------
// Navigation (patch 10). Plain data derived from the registry; no new list to keep in step.
// ---------------------------------------------------------------------------

/** Date the market data on the state pages was last refreshed; used as lastmod in the sitemap. */
export const MARKETS_LASTMOD = '2026-12-07';

/** Oregon and Washington: states with a searchable guide directory (profiles) rather than a card list. */
export const DIRECTORY_STATES = [
  { state: 'Oregon', href: '/oregon', usRegion: 'West' },
  { state: 'Washington', href: '/washington', usRegion: 'West' },
] as const satisfies readonly { state: string; href: string; usRegion: UsRegion }[];

export type StateEntry = { state: string; href: string; usRegion: UsRegion; directory: boolean; cards: number | null };

/** Every published state once, alphabetical: the 48 market states plus the two directory states. */
export const STATE_ENTRIES: readonly StateEntry[] = [
  ...LIVE_MARKETS.map((market): StateEntry => ({ state: market.state, href: marketPath(market), usRegion: market.usRegion, directory: false, cards: market.cards })),
  ...DIRECTORY_STATES.filter((entry) => !LIVE_MARKETS.some((market) => (market.state as string) === entry.state))
    .map((entry): StateEntry => ({ state: entry.state, href: entry.href, usRegion: entry.usRegion, directory: true, cards: null })),
].sort((left, right) => left.state.localeCompare(right.state, 'en'));

/** States grouped by US region in US_REGION_ORDER, alphabetical inside a group. */
export const STATES_BY_US_REGION = US_REGION_ORDER
  .map((region) => ({ region, states: STATE_ENTRIES.filter((entry) => entry.usRegion === region) }))
  .filter((group) => group.states.length > 0);

/** First letters present in STATE_ENTRIES, for the A-Z jump bar. */
export const STATE_LETTERS: readonly string[] = Array.from(new Set(STATE_ENTRIES.map((entry) => entry.state[0]))).sort();

/** The ten markets with the most cards, for the footer. Ties are broken by name. */
export const TOP_MARKETS_BY_CARDS = [...LIVE_MARKETS]
  .sort((left, right) => right.cards - left.cards || left.state.localeCompare(right.state, 'en'))
  .slice(0, 10);

/**
 * The footer's "Browse by state" list: Oregon and Washington (the directory states) first, then the
 * ten largest markets by card count. A state appears once even if it is both.
 */
export const FOOTER_STATE_LINKS: readonly { state: string; href: string }[] = [
  ...DIRECTORY_STATES.map((entry) => ({ state: entry.state, href: entry.href })),
  ...TOP_MARKETS_BY_CARDS
    .filter((market) => !DIRECTORY_STATES.some((entry) => entry.state === (market.state as string)))
    .map((market) => ({ state: market.state as string, href: marketPath(market) as string })),
];

/** Anchor id for a US region group on /states. */
export const regionAnchor = (region: string) => region.toLowerCase().replace(/[^a-z]+/g, '-');
