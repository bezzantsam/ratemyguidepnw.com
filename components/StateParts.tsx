// Patch 18: the parts every state page shares (hero band with a search box scoped to the state, popular-species chips, Places tiles).
// Markup only, no client code: the search box is a plain GET form that works without JavaScript.
import { guideFinderEnabled } from '@/lib/guide-finder/config';
import { breadcrumbJson } from '@/lib/breadcrumbs';
import type { Chip, Tile } from '@/lib/state-page';
import { guideCount } from '@/lib/state-page';

/** Home > States > State, and the region after it on a region page. */
export function Crumbs({ state, path, area }: { state: string; path: string; area?: Readonly<{ name: string; path: string }> }) {
  return (
    <>
      <nav className="crumbs" aria-label="Breadcrumb"><ol><li><a href="/">Home</a></li><li><a href="/states">States</a></li>{area ? <><li><a href={path}>{state}</a></li><li aria-current="page">{area.name}</li></> : <li aria-current="page">{state}</li>}</ol></nav>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: breadcrumbJson([{ name: 'Home', path: '/' }, { name: 'States', path: '/states' }, { name: state, path }, ...(area ? [area] : [])]) }} />
    </>
  );
}

/** Title band: eyebrow, h1, one plain line with the real counts, and the search box pre-scoped to the state (GET /search?scope=<slug>). */
export function Hero({ eyebrow, title, subtitle, scope, state }: { eyebrow: string; title: string; subtitle: string; scope: string; state: string }) {
  const ask = guideFinderEnabled(process.env);
  return (
    <div className="state-hero surface-glow">
      <p className="eyebrow">{eyebrow}</p>
      <h1>{title}</h1>
      <p className="lead">{subtitle}</p>
      <form className="state-search" method="get" action="/search" role="search" aria-label={`Search ${state} guides`}>
        <input type="hidden" name="scope" value={scope} />
        <input type="search" name="q" placeholder={`Search ${state} guides`} aria-label={`Search ${state} guides`} maxLength={80} autoComplete="off" enterKeyHint="search" />
        <button type="submit">Search</button>
        {ask && <button type="submit" formAction="/guide-finder" className="state-ask">Ask Guide Finder</button>}
      </form>
    </div>
  );
}

export function PopularSpecies({ chips, state }: { chips: readonly Chip[]; state: string }) {
  return chips.length ? (
    <nav className="popular" aria-label={`Popular species in ${state}`}><p className="state-nav-title">Popular species</p><ul>
      {chips.map((chip) => <li key={chip.slug}><a href={chip.href}>{chip.label}</a></li>)}
    </ul></nav>
  ) : null;
}

export function Places({ tiles, state, id, title = 'Places' }: { tiles: readonly Tile[]; state: string; id?: string; title?: string }) {
  return tiles.length ? (
    <nav className="state-regions places" id={id} aria-label={`Places in ${state}`}><h2>{title}</h2><ul>
      {tiles.map((tile) => <li key={tile.key}><a href={tile.href}><strong>{tile.label}</strong><span>{guideCount(tile.count)}</span></a></li>)}
    </ul></nav>
  ) : null;
}
