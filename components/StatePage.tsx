// Patch 18: ONE layout for the 48 market pages. Each app/<state>/page.tsx keeps its metadata and its list of cards that have no profile
// page, and hands the catalog to this component; the markup is written once here, so a page's HTML does not repeat per-card wrappers.
// Data held on the page only: names, places, vessel, species and water types as listed on the linked pages, and links to the operators' own
// sites. No prices, reviews, boat specs, passenger counts, dates or photos. Patch 25b: with reviews on (NEXT_PUBLIC_RMG_LAUNCH_ENABLED, the
// switch a national profile reads), each card that has a profile page shows its published rating tile, filled in by the browser
// (components/StateCardRatings.tsx), so the page's markup is unchanged.
import ConditionsNow from '@/components/ConditionsNow';
import StateCardRatings from '@/components/StateCardRatings';
import { Crumbs, Hero, Places, PopularSpecies } from '@/components/StateParts';
import type { Listing, Option, Region } from '@/lib/state-page';
import { AREA_SAMPLE, areaPath, areaSample, isSplitState } from '@/lib/state-areas';
import { chipItems, filterCss, guideCount, optionCount, placeTiles, popularSpecies, tokens } from '@/lib/state-page';

const locationLabel: Readonly<Record<string, string>> = {
  departure: 'Trip departure',
  base: 'Operator base',
  'service-area': 'Service area',
  locality: 'Listed locality (not a confirmed departure)',
};
const sourceLabel: Readonly<Record<string, string>> = {
  official: 'Official website',
  marketplace: 'Marketplace listing',
  'tourism-directory': 'Tourism directory listing',
  'state-directory': 'State directory listing',
};

/** Link text. A labelled state directory is an agency's public list that names this guide, so the link says which list it is. */
const sourceText = (source: Readonly<{ kind: string; label?: string }>): string => !source.label ? sourceLabel[source.kind]!
  : source.kind === 'state-directory' ? `Listed in ${source.label}` : `${sourceLabel[source.kind]}: ${source.label}`;

export type StatePageProps = Readonly<{
  slug: string;
  state: string;
  /** The macro region search scope ("gulf-coast") and its name ("Gulf Coast"), for the page-foot link. */
  macro: Readonly<{ slug: string; name: string }>;
  regions: readonly Region[];
  listings: readonly Listing[];
  speciesLabels: Readonly<Record<string, string>>;
  speciesOptions: readonly Option[];
  waterLabels: Readonly<Record<string, string>>;
  waterOptions: readonly Option[];
  /** Cards with no profile page yet (held back for owner review); every other card links to /<slug>/<id>. */
  noProfile: readonly string[];
  /** The page's closing note about where the listings link to. */
  footnote: string;
}>;

export const speciesNote = "Species and water types come from each listing's linked page and are not verified by Rate Your Guide.";

type CardProps = Pick<StatePageProps, 'slug' | 'speciesLabels' | 'speciesOptions' | 'waterLabels' | 'waterOptions'> & Readonly<{ listing: Listing; held: ReadonlySet<string> }>;

/** One listing. A state page and a region page (components/StateAreaPage.tsx) write the same card. */
export function StateCard({ slug, listing, held, speciesLabels, speciesOptions, waterLabels, waterOptions }: CardProps) {
  return (
    <article className="directory-panel surface-glow-subtle" aria-labelledby={`${listing.id}-heading`} data-species={tokens(speciesOptions, listing.species)} data-water={tokens(waterOptions, listing.waterTypes)}>
      <h3 id={`${listing.id}-heading`}>{held.has(listing.id) ? listing.name : <a href={`/${slug}/${listing.id}`}>{listing.name}</a>}</h3>
      <p className="loc">{listing.locations.map((location) => `${locationLabel[location.kind]}: ${location.value}`).join(' • ')}</p>
      {(listing.vessel || listing.waterTypes) && <p className="spec">{[...(listing.vessel ? [`Vessel: ${listing.vessel}`] : []), ...(listing.waterTypes ?? []).map((id) => waterLabels[id])].join(' • ')}</p>}
      {listing.species && <ul className="chips" aria-label="Species" dangerouslySetInnerHTML={{ __html: chipItems(listing.species.map((id) => speciesLabels[id])) }} />}
      <p className="catalog-links">{listing.sources.map((source) => (
        <a key={source.url} href={source.url} rel="noreferrer">{sourceText(source)}</a>
      ))}</p>
    </article>
  );
}

export default function StatePage({ slug, state, macro, regions, listings, speciesLabels, speciesOptions, waterLabels, waterOptions, noProfile, footnote }: StatePageProps) {
  const held = new Set(noProfile);
  // A large state lists a sample of each region here and the full list on the region's own page.
  const split = isSplitState(slug);
  const tiles = placeTiles(regions, listings).map((tile) => (split ? { ...tile, href: areaPath(slug, tile.key) } : tile));
  const chips = popularSpecies(slug, listings, speciesLabels, held);
  const total = listings.length;
  const bySection = new Map<string, Listing[]>();
  for (const listing of listings) bySection.set(listing.region, [...(bySection.get(listing.region) ?? []), listing]);
  return (
    <main className="home-search" id="top">
      <Crumbs state={state} path={`/${slug}`} />
      <Hero eyebrow={`${state.toUpperCase()} FISHING OPERATORS`} title={`Fishing guides and charters in ${state}`} scope={slug} state={state}
        subtitle={`${guideCount(total)} in ${tiles.length} ${tiles.length === 1 ? 'region' : 'regions'}.`} />
      <div className="state-results">
        <h2 id="results">{guideCount(total)} in {state}</h2>
        <p className="muted">{speciesNote}</p>
        <PopularSpecies chips={chips} state={state} />
        {split && <p className="state-top"><a href={`/search?scope=${slug}`}>Filter {state} guides by species or water type</a></p>}
      </div>
      {!split && <><style dangerouslySetInnerHTML={{ __html: filterCss(listings, regions, speciesOptions, waterOptions) }} />
      <div className="market-filter directory-panel" hidden>
        <details>
          <summary>Species listed on the linked page ({speciesOptions.length} to choose from)</summary>
          <div role="radiogroup" aria-label="Species listed on the linked page">
            <label><input type="radio" name="filter-species" id="filter-species-all" defaultChecked /> All listings ({total})</label>
            {speciesOptions.map((option) => (
              <label key={option.id}><input type="radio" name="filter-species" id={`filter-species-${option.id}`} /> {option.label} ({optionCount(option, listings, (listing) => listing.species)})</label>
            ))}
          </div>
        </details>
        <fieldset>
          <legend>Water types listed on the linked page</legend>
          <label><input type="radio" name="filter-water" id="filter-water-all" defaultChecked /> All listings ({total})</label>
          {waterOptions.map((option) => (
            <label key={option.id}><input type="radio" name="filter-water" id={`filter-water-${option.id}`} /> {option.label} ({optionCount(option, listings, (listing) => listing.waterTypes)})</label>
          ))}
        </fieldset>
      </div></>}
      <Places tiles={tiles} state={state} id="regions" />
      <p className="muted">Browse operator listings by region. {split && 'This page shows a few listings from each region; open a region for its full list. '}A service area or listed locality is not necessarily a trip departure point.</p>
      <ConditionsNow place={slug} />
      {regions.map((region) => {
        const cards = bySection.get(region.id);
        return cards ? (
          <section key={region.id} aria-labelledby={region.id}>
            <h2 id={region.id}>{region.title}</h2>
            {(split ? areaSample(cards) : cards).map((listing) => (
              <StateCard key={listing.id} {...{ slug, listing, held, speciesLabels, speciesOptions, waterLabels, waterOptions }} />
            ))}
            <p className="state-top">{split && cards.length > AREA_SAMPLE ? <a href={areaPath(slug, region.id)}>See all {guideCount(cards.length)} in {region.title}</a> : <a href="#top">Back to top</a>}</p>
          </section>
        ) : null;
      })}
      <p className="muted">A listed service area or locality does not identify where a trip departs. It describes the linked listing and is not a confirmed launch point.</p>
      <p className="muted">{footnote}</p>
      {process.env.NEXT_PUBLIC_RMG_LAUNCH_ENABLED === 'true' && <StateCardRatings slug={slug} />}
      <nav className="state-foot" aria-label="Page links"><a href="#top">Back to top</a><a href="/states">All states</a><a href={`/search?scope=${slug}`}>Search {state} guides</a><a href={`/search?scope=${macro.slug}`}>Search {macro.name}</a></nav>
    </main>
  );
}
