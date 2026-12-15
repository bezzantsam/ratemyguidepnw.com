// One region of a large state: every card, A to Z, AREA_PAGE_SIZE to a page. Same cards, hero and styles as a state page (components/StatePage.tsx).
import StateCardRatings from '@/components/StateCardRatings';
import { speciesNote, StateCard } from '@/components/StatePage';
import { Crumbs, Hero, Places } from '@/components/StateParts';
import { areaPageOf, areaPath } from '@/lib/state-areas';
import type { AreaPage } from '@/lib/state-areas-data';
import { guideCount, placeTiles } from '@/lib/state-page';

export default function StateAreaPage({ state: data, region, cards, page, pages }: AreaPage) {
  const { slug, state, held, speciesLabels, speciesOptions, waterLabels, waterOptions } = data;
  const others = placeTiles(data.regions, data.listings).filter((tile) => tile.key !== region.id).map((tile) => ({ ...tile, href: areaPath(slug, tile.key) }));
  return (
    <main className="home-search" id="top">
      <Crumbs state={state} path={`/${slug}`} area={{ name: region.title, path: areaPath(slug, region.id, page) }} />
      <Hero eyebrow={`${state.toUpperCase()} FISHING OPERATORS`} title={`${region.title} fishing guides and charters`} scope={slug} state={state}
        subtitle={`${guideCount(cards.length)}, listed A to Z.${pages > 1 ? ` Page ${page} of ${pages}.` : ''}`} />
      <section aria-labelledby={region.id}>
        <h2 id={region.id}>{region.title}{page > 1 ? `, page ${page}` : ''}</h2>
        <p className="muted">{speciesNote} A service area or listed locality is not a confirmed trip departure point.</p>
        {areaPageOf(cards, page).map((listing) => <StateCard key={listing.id} {...{ slug, listing, held, speciesLabels, speciesOptions, waterLabels, waterOptions }} />)}
      </section>
      {pages > 1 && <nav className="popular" aria-label={`Pages of ${region.title}`}><p className="state-nav-title">Page {page} of {pages}</p><ul>
        {page > 1 && <li><a rel="prev" href={areaPath(slug, region.id, page - 1)}>Previous</a></li>}
        {Array.from({ length: pages }, (_, at) => at + 1).map((number) => <li key={number}><a href={areaPath(slug, region.id, number)} aria-label={`Page ${number}`} aria-current={number === page ? 'page' : undefined}>{number}</a></li>)}
        {page < pages && <li><a rel="next" href={areaPath(slug, region.id, page + 1)}>Next</a></li>}
      </ul></nav>}
      <Places tiles={others} state={state} title={`More places in ${state}`} />
      <p className="muted">Listings link to operator official websites, public marketplace listings, tourism directory listings and state directory listings. Inclusion is not an endorsement or verification.</p>
      {process.env.NEXT_PUBLIC_RMG_LAUNCH_ENABLED === 'true' && <StateCardRatings slug={slug} />}
      <nav className="state-foot" aria-label="Page links"><a href="#top">Back to top</a><a href={`/${slug}`}>All {state} places</a><a href={`/search?scope=${slug}`}>Search {state} guides</a><a href="/states">All states</a></nav>
    </main>
  );
}
