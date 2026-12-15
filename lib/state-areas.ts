// Region pages of the largest states: /<state>/areas/<region> and, past AREA_PAGE_SIZE cards, /<state>/areas/<region>/2 and on.
// One page with every card of a state grew to 2 MB of markup (Florida, 970 cards). A split state's own page now shows a short sample of
// each region and links here for the full list. Pure (no I/O): the pages, the sitemap, the Guide Finder and the tests share it.
import { SPLIT_MARKET_SLUGS } from './canonical-share';

export const AREA_PAGE_SIZE = 60;
/** Cards shown per region on a split state's own page. */
export const AREA_SAMPLE = 3;

const split: ReadonlySet<string> = new Set(SPLIT_MARKET_SLUGS);
export const isSplitState = (slug: string): boolean => split.has(slug);

/** The first page has no number, so each page has one address. */
export const areaPath = (slug: string, region: string, page = 1): string => `/${slug}/areas/${region}${page > 1 ? `/${page}` : ''}`;

/** Where a region's cards are listed: its own page in a split state, its section of the state page elsewhere. */
export const regionHref = (slug: string, region: string): string => (isSplitState(slug) ? areaPath(slug, region) : `/${slug}#${region}`);

type Named = Readonly<{ id: string; name: string; region: string }>;

/** A region's cards A to Z (ties by id), the order its pages list them in. */
export const areaListings = <T extends Named>(listings: readonly T[], region: string): T[] =>
  listings.filter((listing) => listing.region === region).sort((a, b) => a.name.localeCompare(b.name, 'en') || (a.id < b.id ? -1 : 1));

export const areaPageCount = (cards: number): number => Math.ceil(cards / AREA_PAGE_SIZE);
export const areaPageOf = <T>(sorted: readonly T[], page: number): readonly T[] => sorted.slice((page - 1) * AREA_PAGE_SIZE, page * AREA_PAGE_SIZE);

/** Card id -> the address of the card where it is listed, for every card of one state. */
export function cardHrefs(slug: string, listings: readonly Named[]): Map<string, string> {
  const hrefs = new Map<string, string>();
  if (!isSplitState(slug)) {
    for (const { id } of listings) hrefs.set(id, `/${slug}#${id}-heading`);
    return hrefs;
  }
  for (const region of new Set(listings.map((listing) => listing.region))) {
    areaListings(listings, region).forEach(({ id }, at) => hrefs.set(id, `${areaPath(slug, region, Math.floor(at / AREA_PAGE_SIZE) + 1)}#${id}-heading`));
  }
  return hrefs;
}

type Detailed = Named & Readonly<{ vessel?: string; species?: readonly string[]; waterTypes?: readonly string[]; sources: readonly Readonly<{ kind: string }>[] }>;
const detail = (listing: Detailed): number => [listing.species?.length, listing.waterTypes?.length, listing.vessel, listing.sources.some((source) => source.kind === 'official')].filter(Boolean).length;
/** The sample on the state page: the cards with the most kinds of detail, then catalog order. It is not a ranking of the guides. */
export const areaSample = <T extends Detailed>(cards: readonly T[]): T[] => [...cards].sort((a, b) => detail(b) - detail(a)).slice(0, AREA_SAMPLE);
