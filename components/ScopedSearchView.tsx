import { canRateListing } from '@/lib/scoped-search/review-links';
import { pendingEngagementPaths } from '@/lib/national-profiles/pending-engagement';
// The scoped search page (patch 12): one GET form, then the result list. Server-rendered, no script:
// the form works without JavaScript, every state of it is a link, and nothing here reads a position.
// Pure view over a ScopedResult (lib/scoped-search/core.ts); the page and the tests render the same thing.
import type { ReactNode } from 'react';
import type { ScopeGeo, ScopedRecord, ScopedResult } from '@/lib/scoped-search/core';
import { ALL_US, SEARCH_PATH, countLine, ignoredNotice, scopedUrl, slugify, speciesPhrase } from '@/lib/scoped-search/core';

const TAG: Record<ScopedRecord['source'], string> = { directory: 'Directory profile', national: 'Listed guide' };
const MAX_SPECIES_ON_CARD = 4;
/** The profile's rating form: the profile page scrolls to it (components/AuthPanel.tsx reads ?intent=review, the browser reads the hash). */
export const rateHref = (href: string): string => `${href}?intent=review#write-review`;

export function ResultCard({ record }: { record: ScopedRecord }) {
  const shown = record.species.slice(0, MAX_SPECIES_ON_CARD);
  const more = record.species.length - shown.length;
  return (
    <li className="scoped-card surface-glow-subtle" data-source={record.source} data-claimed={record.claimed ? 'true' : undefined} data-sponsored={record.sponsored ? 'true' : undefined}>
      <h2><a href={record.href}>{record.name}</a></h2>
      <p className="scoped-meta">{record.sponsored ? <span className="state-tag">Sponsored</span> : null}<span className="state-tag">{TAG[record.source]}</span>{record.claimed ? <span className="state-tag">Claimed</span> : null}</p>
      {record.service ? <p>Guide service: {record.service}</p> : null}
      <p>{record.state}{record.alsoIn?.length ? ` (also listed in ${record.alsoIn.join(', ')})` : ''}{record.place ? ` · ${record.placeLabel ?? 'Location'}: ${record.place}` : ''}</p>
      {/* Patch 35: what the guide's own published answers say about this search, after an approved claim. */}
      {record.captain ? <p className="scoped-captain"><strong>From the captain:</strong> {record.captain}</p> : null}
      {shown.length > 0 ? <p>Species listed: {shown.join(', ')}{more > 0 ? ` and ${more} more` : ''}</p> : null}
      {record.review ? <p>{record.review.text}</p> : null}
      <p className="scoped-actions">
        <a href={record.href}>View profile</a>
        {!pendingEngagementPaths.has(record.href) && canRateListing(record) && (
          <a className="scoped-rate" href={rateHref(record.href)} aria-label={`Rate ${record.name}`}>Rate</a>
        )}
      </p>
    </li>
  );
}

/** Patch 54: `answer` is the ask-anything answer (components/AskAnswer.tsx), shown above the cards when the box held a plain-words question. */
export function ScopedSearchView({ result, geo, dropped = [], note = '', answer, namesakes }: {
  result: ScopedResult; geo: ScopeGeo; dropped?: string[]; note?: string; answer?: ReactNode; namesakes?: readonly ScopedRecord[];
}) {
  const { query } = result;
  const regionSlugs = new Set(geo.regions.map(slugify));
  const states = Object.keys(geo.stateRegion).filter((state) => !regionSlugs.has(slugify(state))).sort();
  const chips: { label: string; href: string }[] = [
    ...(query.species ? [{ label: speciesPhrase(query.species), href: scopedUrl({ ...query, species: '', page: 1 }) }] : []),
    ...(query.water ? [{ label: query.water, href: scopedUrl({ ...query, water: '', page: 1 }) }] : []),
    ...(query.q ? [{ label: `“${query.q}”`, href: scopedUrl({ ...query, q: '', page: 1 }) }] : []),
  ];
  const touchesDirectory = query.scope.kind === 'all' || query.scope.name === 'Pacific Northwest' || query.scope.name === 'Oregon' || query.scope.name === 'Washington';
  const directoryState = query.scope.kind === 'state' && (query.scope.name === 'Oregon' || query.scope.name === 'Washington') ? query.scope.name : '';
  const directoryHref = `/guides${directoryState || query.q ? `?${[directoryState ? `state=${directoryState}` : '', query.q ? `q=${encodeURIComponent(query.q)}` : ''].filter(Boolean).join('&')}` : ''}`;
  const placeTitle = query.scope.kind === 'all' ? 'Narrow to a region' : `Narrow to a state in ${result.scopeLabel}`;
  return (
    <main className="home-search scoped-search" id="top">
      <nav className="crumbs" aria-label="Breadcrumb"><ol><li><a href="/">Home</a></li><li aria-current="page">Find a guide</li></ol></nav>
      <h1>Find a fishing guide</h1>
      <form className="scoped-form" method="get" action={SEARCH_PATH} role="search" aria-label="Find a fishing guide">
       {/* Open when nothing is chosen yet; closed (one line) once a place or fish is set, so results lead on a phone. Native, no script. */}
       <details className="scoped-filters" open={!query.scope.slug && !query.species ? true : undefined}>
        <summary>{query.scope.slug || query.species ? 'Change place or filters' : 'Choose a place and what to catch'}</summary>
        <div className="scoped-fields">
        <label>Where to fish?
          <select name="scope" defaultValue={query.scope.slug}>
            <option value="">Anywhere in the US</option>
            <optgroup label="Regions">{geo.regions.map((region) => <option key={region} value={slugify(region)}>{region}</option>)}</optgroup>
            <optgroup label="States">{states.map((state) => <option key={state} value={slugify(state)}>{state}</option>)}</optgroup>
          </select>
        </label>
        <label>What to catch?
          <select name="species" defaultValue={query.species ? slugify(query.species) : ''}>
            <option value="">Anything</option>
            {result.speciesChoices.map((choice) => <option key={choice.slug} value={choice.slug}>{choice.label} ({choice.count})</option>)}
          </select>
        </label>
        {result.waterChoices.length > 0 ? (
          <label>Type of water
            <select name="water" defaultValue={query.water ? slugify(query.water) : ''}>
              <option value="">Any</option>
              {result.waterChoices.map((choice) => <option key={choice.slug} value={choice.slug}>{choice.label} ({choice.count})</option>)}
            </select>
          </label>
        ) : null}
        <label>Name or place (optional)
          <input type="search" name="q" defaultValue={query.q} maxLength={80} autoComplete="off" enterKeyHint="search" />
        </label>
        <button type="submit">Search</button>
        </div>
       </details>
      </form>

      {namesakes?.map(record => (
        <p key={record.id} className="muted">
          Looking for <a href={record.href}>{record.name}{record.service ? ' · ' + record.service : ''}</a> in {record.state}?
        </p>
      ))}
      <p className="scoped-count" role="status">{countLine(result)}{result.rows[0]?.sponsored ? ' · Sponsored first' : ''}{result.pages > 1 ? ` · page ${result.page} of ${result.pages}` : ''}</p>
      {chips.length > 0 ? <ul className="scoped-chips" aria-label="Active filters">{chips.map((chip) => <li key={chip.label}><a href={chip.href} aria-label={`Remove ${chip.label}`}>{chip.label} ×</a></li>)}</ul> : null}
      {dropped.length > 0 ? <p className="muted" role="note">{ignoredNotice(dropped)}</p> : null}
      {note ? <p className="muted" role="note">{note}</p> : null}
      {answer ?? null}

      {result.rows.length > 0 ? <ol className="scoped-results">{result.rows.map((record) => <ResultCard key={record.id} record={record} />)}</ol> : (
        <div className="scoped-empty">
          <p>{chips.length > 0 ? `No guides match ${chips.map((chip) => chip.label).join(' and ')} in ${result.scopeLabel}.` : 'No guides match.'}</p>
          {result.recovery.length > 0 ? (
            <ul className="scoped-chips" aria-label="Try instead">{result.recovery.map((option) => (
              <li key={option.label}><a href={scopedUrl(option.query)}>{option.label} ({option.total.toLocaleString('en-US')})</a></li>
            ))}</ul>
          ) : <p><a href={SEARCH_PATH}>Start over</a></p>}
        </div>
      )}

      {result.pages > 1 ? (
        <nav className="scoped-pager" aria-label="Pages">
          {result.page > 1 ? <a href={scopedUrl({ ...query, page: result.page - 1 })} rel="prev">Previous</a> : null}
          {result.page < result.pages ? <a href={scopedUrl({ ...query, page: result.page + 1 })} rel="next">Next</a> : null}
        </nav>
      ) : null}

      {result.places.length > 1 ? (
        <nav className="scoped-places" aria-label={placeTitle}>
          <p className="state-nav-title">{placeTitle}</p>
          <ul>{result.places.map((place) => <li key={place.slug}><a href={scopedUrl({ ...query, scope: { kind: query.scope.kind === 'all' ? 'macro' : 'state', slug: place.slug, name: place.label }, page: 1 })}>{place.label} ({place.count.toLocaleString('en-US')})</a></li>)}</ul>
        </nav>
      ) : null}
      {query.scope.kind !== 'all' ? <p><a href={scopedUrl({ ...query, scope: ALL_US, page: 1 })}>Search the whole US instead</a></p> : null}

      <p className="muted">Species and water types come from each profile or the page it links to. Rate Your Guide has not verified them, and a profile that lists none is not a statement about what the guide fishes for.</p>
      {result.rows.some((record) => record.captain) ? <p className="muted">“From the captain” is described by the captain who claimed the listing. Not checked by Rate Your Guide.</p> : null}
      {touchesDirectory && query.water ? <p className="muted">Oregon and Washington directory profiles do not list a water type, so a water filter leaves them out.</p> : null}
      {touchesDirectory ? <p className="muted"><a href={directoryHref}>More filters for Oregon and Washington (month, port, method) →</a></p> : null}
    </main>
  );
}
