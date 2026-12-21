// Server only: the catalogs of the states whose regions have their own pages (lib/state-areas.ts), by slug.
// It is kept out of lib/state-areas.ts so that a profile page, which only needs an address, does not load 18 catalogs.
import type { Listing, Option, Region } from './state-page';
import { areaListings, areaPageCount } from './state-areas';
import { SPLIT_MARKET_SLUGS } from './canonical-share';
import profileIds from './national-profiles/profile-ids.json';
import * as alabama from '@/app/alabama/catalog';
import * as alaska from '@/app/alaska/catalog';
import * as california from '@/app/california/catalog';
import * as florida from '@/app/florida/catalog';
import * as louisiana from '@/app/louisiana/catalog';
import * as maryland from '@/app/maryland/catalog';
import * as massachusetts from '@/app/massachusetts/catalog';
import * as michigan from '@/app/michigan/catalog';
import * as minnesota from '@/app/minnesota/catalog';
import * as montana from '@/app/montana/catalog';
import * as newYork from '@/app/new-york/catalog';
import * as northCarolina from '@/app/north-carolina/catalog';
import * as ohio from '@/app/ohio/catalog';
import * as oklahoma from '@/app/oklahoma/catalog';
import * as pennsylvania from '@/app/pennsylvania/catalog';
import * as texas from '@/app/texas/catalog';
import * as virginia from '@/app/virginia/catalog';
import * as wisconsin from '@/app/wisconsin/catalog';

export type AreaState = Readonly<{
  slug: string; state: string; regions: readonly Region[]; listings: readonly Listing[];
  speciesLabels: Readonly<Record<string, string>>; speciesOptions: readonly Option[];
  waterLabels: Readonly<Record<string, string>>; waterOptions: readonly Option[];
  /** Cards with no profile page, as app/<slug>/page.tsx lists them. */
  held: ReadonlySet<string>;
}>;

const published = profileIds.profiles as Readonly<Record<string, readonly string[]>>;
const withHeld = (entry: Omit<AreaState, 'held'>): AreaState => {
  const ids = new Set(published[entry.slug]);
  return { ...entry, held: new Set(entry.listings.filter((listing) => !ids.has(listing.id)).map((listing) => listing.id)) };
};

const AREA_STATES: Readonly<Record<(typeof SPLIT_MARKET_SLUGS)[number], AreaState>> = {
  alabama: withHeld({ slug: 'alabama', state: 'Alabama', regions: alabama.alabamaRegions, listings: alabama.alabamaPublicListings, speciesLabels: alabama.alabamaSpeciesLabels, speciesOptions: alabama.alabamaSpeciesOptions, waterLabels: alabama.alabamaWaterTypeLabels, waterOptions: alabama.alabamaWaterTypeOptions }),
  alaska: withHeld({ slug: 'alaska', state: 'Alaska', regions: alaska.alaskaRegions, listings: alaska.alaskaPublicListings, speciesLabels: alaska.alaskaSpeciesLabels, speciesOptions: alaska.alaskaSpeciesOptions, waterLabels: alaska.alaskaWaterTypeLabels, waterOptions: alaska.alaskaWaterTypeOptions }),
  california: withHeld({ slug: 'california', state: 'California', regions: california.californiaRegions, listings: california.californiaPublicListings, speciesLabels: california.californiaSpeciesLabels, speciesOptions: california.californiaSpeciesOptions, waterLabels: california.californiaWaterTypeLabels, waterOptions: california.californiaWaterTypeOptions }),
  florida: withHeld({ slug: 'florida', state: 'Florida', regions: florida.floridaRegions, listings: florida.floridaPublicListings, speciesLabels: florida.floridaSpeciesLabels, speciesOptions: florida.floridaSpeciesOptions, waterLabels: florida.floridaWaterTypeLabels, waterOptions: florida.floridaWaterTypeOptions }),
  louisiana: withHeld({ slug: 'louisiana', state: 'Louisiana', regions: louisiana.louisianaRegions, listings: louisiana.louisianaPublicListings, speciesLabels: louisiana.louisianaSpeciesLabels, speciesOptions: louisiana.louisianaSpeciesOptions, waterLabels: louisiana.louisianaWaterTypeLabels, waterOptions: louisiana.louisianaWaterTypeOptions }),
  maryland: withHeld({ slug: 'maryland', state: 'Maryland', regions: maryland.marylandRegions, listings: maryland.marylandPublicListings, speciesLabels: maryland.marylandSpeciesLabels, speciesOptions: maryland.marylandSpeciesOptions, waterLabels: maryland.marylandWaterTypeLabels, waterOptions: maryland.marylandWaterTypeOptions }),
  massachusetts: withHeld({ slug: 'massachusetts', state: 'Massachusetts', regions: massachusetts.massachusettsRegions, listings: massachusetts.massachusettsPublicListings, speciesLabels: massachusetts.massachusettsSpeciesLabels, speciesOptions: massachusetts.massachusettsSpeciesOptions, waterLabels: massachusetts.massachusettsWaterTypeLabels, waterOptions: massachusetts.massachusettsWaterTypeOptions }),
  michigan: withHeld({ slug: 'michigan', state: 'Michigan', regions: michigan.michiganRegions, listings: michigan.michiganPublicListings, speciesLabels: michigan.michiganSpeciesLabels, speciesOptions: michigan.michiganSpeciesOptions, waterLabels: michigan.michiganWaterTypeLabels, waterOptions: michigan.michiganWaterTypeOptions }),
  minnesota: withHeld({ slug: 'minnesota', state: 'Minnesota', regions: minnesota.minnesotaRegions, listings: minnesota.minnesotaPublicListings, speciesLabels: minnesota.minnesotaSpeciesLabels, speciesOptions: minnesota.minnesotaSpeciesOptions, waterLabels: minnesota.minnesotaWaterTypeLabels, waterOptions: minnesota.minnesotaWaterTypeOptions }),
  montana: withHeld({ slug: 'montana', state: 'Montana', regions: montana.montanaRegions, listings: montana.montanaPublicListings, speciesLabels: montana.montanaSpeciesLabels, speciesOptions: montana.montanaSpeciesOptions, waterLabels: montana.montanaWaterTypeLabels, waterOptions: montana.montanaWaterTypeOptions }),
  'new-york': withHeld({ slug: 'new-york', state: 'New York', regions: newYork.newYorkRegions, listings: newYork.newYorkPublicListings, speciesLabels: newYork.newYorkSpeciesLabels, speciesOptions: newYork.newYorkSpeciesOptions, waterLabels: newYork.newYorkWaterTypeLabels, waterOptions: newYork.newYorkWaterTypeOptions }),
  'north-carolina': withHeld({ slug: 'north-carolina', state: 'North Carolina', regions: northCarolina.northCarolinaRegions, listings: northCarolina.northCarolinaPublicListings, speciesLabels: northCarolina.northCarolinaSpeciesLabels, speciesOptions: northCarolina.northCarolinaSpeciesOptions, waterLabels: northCarolina.northCarolinaWaterTypeLabels, waterOptions: northCarolina.northCarolinaWaterTypeOptions }),
  ohio: withHeld({ slug: 'ohio', state: 'Ohio', regions: ohio.ohioRegions, listings: ohio.ohioPublicListings, speciesLabels: ohio.ohioSpeciesLabels, speciesOptions: ohio.ohioSpeciesOptions, waterLabels: ohio.ohioWaterTypeLabels, waterOptions: ohio.ohioWaterTypeOptions }),
  oklahoma: withHeld({ slug: 'oklahoma', state: 'Oklahoma', regions: oklahoma.oklahomaRegions, listings: oklahoma.oklahomaPublicListings, speciesLabels: oklahoma.oklahomaSpeciesLabels, speciesOptions: oklahoma.oklahomaSpeciesOptions, waterLabels: oklahoma.oklahomaWaterTypeLabels, waterOptions: oklahoma.oklahomaWaterTypeOptions }),
  pennsylvania: withHeld({ slug: 'pennsylvania', state: 'Pennsylvania', regions: pennsylvania.pennsylvaniaRegions, listings: pennsylvania.pennsylvaniaPublicListings, speciesLabels: pennsylvania.pennsylvaniaSpeciesLabels, speciesOptions: pennsylvania.pennsylvaniaSpeciesOptions, waterLabels: pennsylvania.pennsylvaniaWaterTypeLabels, waterOptions: pennsylvania.pennsylvaniaWaterTypeOptions }),
  texas: withHeld({ slug: 'texas', state: 'Texas', regions: texas.texasRegions, listings: texas.texasPublicListings, speciesLabels: texas.texasSpeciesLabels, speciesOptions: texas.texasSpeciesOptions, waterLabels: texas.texasWaterTypeLabels, waterOptions: texas.texasWaterTypeOptions }),
  virginia: withHeld({ slug: 'virginia', state: 'Virginia', regions: virginia.virginiaRegions, listings: virginia.virginiaPublicListings, speciesLabels: virginia.virginiaSpeciesLabels, speciesOptions: virginia.virginiaSpeciesOptions, waterLabels: virginia.virginiaWaterTypeLabels, waterOptions: virginia.virginiaWaterTypeOptions }),
  wisconsin: withHeld({ slug: 'wisconsin', state: 'Wisconsin', regions: wisconsin.wisconsinRegions, listings: wisconsin.wisconsinPublicListings, speciesLabels: wisconsin.wisconsinSpeciesLabels, speciesOptions: wisconsin.wisconsinSpeciesOptions, waterLabels: wisconsin.wisconsinWaterTypeLabels, waterOptions: wisconsin.wisconsinWaterTypeOptions }),
};

export const areaState = (slug: string): AreaState | undefined => (Object.hasOwn(AREA_STATES, slug) ? AREA_STATES[slug as keyof typeof AREA_STATES] : undefined);

export type AreaPage = Readonly<{ state: AreaState; region: Region; cards: readonly Listing[]; page: number; pages: number }>;

/** The page at /<slug>/areas/<region>[/<page>], or undefined. Page 1 is only the address without a number. */
export function findAreaPage(slug: string, regionId: string, rest: readonly string[] | undefined): AreaPage | undefined {
  const state = areaState(slug);
  const region = state?.regions.find((entry) => entry.id === regionId);
  if (!state || !region || (rest && rest.length > 1)) return undefined;
  const cards = areaListings(state.listings, regionId);
  const pages = areaPageCount(cards.length);
  const page = rest?.length ? (/^[1-9][0-9]?$/.test(rest[0]!) && rest[0] !== '1' ? Number(rest[0]) : 0) : 1;
  return page >= 1 && page <= pages ? { state, region, cards, page, pages } : undefined;
}

/** Every region page there is, for the sitemap and the static build. */
export const allAreaPages = (): Readonly<{ slug: string; region: string; page: number }>[] => SPLIT_MARKET_SLUGS.flatMap((slug) =>
  AREA_STATES[slug].regions.flatMap((region) => Array.from(
    { length: areaPageCount(AREA_STATES[slug].listings.filter((listing) => listing.region === region.id).length) },
    (_, at) => ({ slug, region: region.id, page: at + 1 }),
  )));
