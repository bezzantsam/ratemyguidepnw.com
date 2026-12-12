'use client';

import {useEffect, useRef, useState} from 'react';
import Link from 'next/link';
import {ArrowRight, Compass, Search, Waves} from 'lucide-react';
import {filterExplorerPlaces, type ExplorerPlace} from '@/lib/location-explorer.search';
import styles from './explore.module.css';

type State = 'OR' | 'WA';
const states = {OR: 'Oregon', WA: 'Washington'} as const;
const groups: {label: string; kinds: ExplorerPlace['kind'][]}[] = [
  {label: 'Rivers and streams', kinds: ['river', 'river-section', 'creek', 'channel']},
  {label: 'Bays and saltwater', kinds: ['bay', 'marine', 'estuary']},
  {label: 'Lakes and reservoirs', kinds: ['lake', 'reservoir']},
  {label: 'Fishing areas', kinds: ['region', 'reservation', 'water']},
];

function exploreUrl(state: State, query: string) {
  const params = new URLSearchParams();
  if (state === 'WA') params.set('state', state);
  if (query) params.set('q', query);
  return params.size ? `/explore?${params}` : '/explore';
}

const featuredNames = {
  OR: ['Wilson River', 'Tillamook Bay', 'Lake Billy Chinook'],
  WA: ['Drano Lake', 'Puget Sound', 'Lake Roosevelt'],
} as const;

function Places({places}: {places: ExplorerPlace[]}) {
  return <ul className={styles.places}>
    {places.map(place => <li key={place.id}>
      <Link href={place.href} prefetch={false}>
        {place.name}<ArrowRight aria-hidden="true" size={17}/>
      </Link>
    </li>)}
  </ul>;
}

function PlaceGroups({places, collapsible = false}: {places: ExplorerPlace[]; collapsible?: boolean}) {
  return groups.map(({label, kinds}) => {
    const matches = places.filter(place => kinds.includes(place.kind));
    if (!matches.length) return null;
    if (collapsible) return <details key={label} className={styles.category}>
      <summary>{label} <span>{matches.length}</span></summary>
      <Places places={matches}/>
    </details>;
    return <section key={label} className={styles.group} aria-label={label}>
      <h3>{label}</h3>
      <Places places={matches}/>
    </section>;
  });
}

export default function ExploreWaters({places, initialState, initialQuery, children}: {
  places: ExplorerPlace[]; initialState: State; initialQuery: string; children: React.ReactNode;
}) {
  const [state, setState] = useState<State>(initialState);
  const [query, setQuery] = useState(initialQuery);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // A visitor can type in the server-rendered field before React attaches onChange.
    const field = input.current;
    if (field && field.value !== field.defaultValue && window.location.pathname === '/explore') {
      const region = new URLSearchParams(window.location.search).get('state') === 'WA' ? 'WA' : 'OR';
      setQuery(field.value);
      window.history.replaceState(null, '', exploreUrl(region, field.value));
    }
    function restore() {
      const params = new URLSearchParams(window.location.search);
      setState(params.get('state') === 'WA' ? 'WA' : 'OR');
      setQuery((params.get('q') ?? '').slice(0, 100));
    }
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, []);

  function search(value: string) {
    setQuery(value);
    window.history.replaceState(null, '', exploreUrl(state, value));
  }

  const filtered = filterExplorerPlaces(places, state, query);
  const advertised = filtered.filter(place => place.evidence === 'advertised');
  const featured = featuredNames[state].flatMap(name => advertised.filter(place => place.name === name));
  const browsing = !query.trim();
  const catalog = filtered.filter(place => place.evidence === 'catalog');
  const stateDirectory = `/guides?state=${states[state]}`;
  return <main className={styles.main}>
    <div className={styles.intro}>
      <div><Compass aria-hidden="true" size={26}/><h1>Explore fishing waters</h1>
        <p>Pick a river, lake or stretch of coast to find guides who fish there.</p>
      </div>
    </div>
    <nav className={styles.states} aria-label="Fishing state">
      {(['OR', 'WA'] as const).map(code => <a key={code} href={exploreUrl(code, query)} aria-current={state === code ? 'page' : undefined}
        onClick={event => {
          if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || event.button !== 0) return;
          event.preventDefault();
          if (code !== state) {
            window.history.pushState(null, '', exploreUrl(code, query));
            setState(code);
          }
        }}>{states[code]}</a>)}
    </nav>
    <div className={styles.panel}>
      <form className={styles.form} role="search" action="/explore" method="get" onSubmit={event => {
        event.preventDefault();
        if (input.current) {
          search(input.current.value);
          input.current.blur();
        }
      }}>
        <input type="hidden" name="state" value={state}/>
        <label htmlFor="waters-query">Search waters</label>
        <div className={styles.field}><Search aria-hidden="true" size={20}/>
          <input id="waters-query" ref={input} name="q" type="search" maxLength={100} value={query}
            onChange={event => search(event.target.value)} placeholder={state === 'OR' ? 'Try Wilson River' : 'Try Lake Roosevelt'}/>
          {query && <button type="button" onClick={() => { search(''); input.current?.focus(); }}>Clear search</button>}
        </div>
      </form>
      <div className={styles.results}>
        <h2>{states[state]} waters</h2>
        <p className={styles.srOnly} aria-live="polite" aria-atomic="true">{filtered.length} {filtered.length === 1 ? 'place' : 'places'} found in {states[state]}.</p>
        {browsing && featured.length > 0 && <div className={styles.featured}><Places places={featured}/></div>}
        {advertised.length > 0 && <div key={state + (browsing ? '-browse' : '-search')}>
          <PlaceGroups places={advertised} collapsible={browsing}/>
        </div>}
        {catalog.length > 0 && (query.trim() || !advertised.length
          ? <><p className={styles.helper}>Guide coverage varies for these waters.</p><PlaceGroups places={catalog}/></>
          : <details className={styles.more} key={state}><summary>More waters to search ({catalog.length})</summary>
              <p className={styles.helper}>Guide coverage varies for these waters.</p><PlaceGroups places={catalog}/>
            </details>)}
        {filtered.length === 0 && <div className={styles.empty}><Waves aria-hidden="true" size={25}/>
          <p>No waters found in {states[state]}{query.trim() ? ` for “${query.trim()}”` : ''}.</p>
        </div>}
        <Link className={styles.browse} href={stateDirectory}>Browse all {states[state]} guides <ArrowRight aria-hidden="true" size={16}/></Link>
      </div>
    </div>
    {children}
  </main>;
}
