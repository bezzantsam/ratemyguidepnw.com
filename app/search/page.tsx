import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import AskAnswer from '@/components/AskAnswer';
import { asksConditions, isQuestionLike } from '@/lib/ask-anything/detect';
import { MAX_QUESTION_CHARS } from '@/lib/guide-finder/types';
import { askResults } from '@/lib/ask-anything/results';
import { ScopedSearchView } from '@/components/ScopedSearchView';
import { canonicalRedirect, parseScopedQuery, resolveScope, scopedUrl, singleStateName } from '@/lib/scoped-search/core';
import { captainFacts } from '@/lib/scoped-search/captain-live';
import { scopeGeo, scopedRecords, searchScoped } from '@/lib/scoped-search/live';
import { exactListingName, interpretPhrase, listingsCalled } from '@/lib/scoped-search/phrase';
import { sponsoredNationalCards } from '@/lib/guide-premium/sponsored-search';

type Params = Promise<Record<string, string | string[] | undefined>>;

// Guide Finder's two indexes are 15 MB of server code, so they are loaded only when the box held words. A browse (the plain page, a
// region or state link, a filter) starts without them.
const guideFinder = () => import('@/lib/guide-finder/service');
const operatorFacts = () => import('@/lib/guide-finder/operator-facts');

// Every view of the search is a query string, so it is never an indexable page of its own (the
// middleware already sends noindex for any URL with a query string). The canonical link is always the clean URL.
export async function generateMetadata({ searchParams }: { searchParams: Params }): Promise<Metadata> {
  const { query } = parseScopedQuery(await searchParams, scopeGeo);
  return {
    title: 'Find a fishing guide | Rate Your Guide',
    description: 'Choose where you want to fish, then what you want to catch. Search fishing guide listings by region or state.',
    alternates: { canonical: scopedUrl(query) },
    robots: { index: false, follow: true },
  };
}

export default async function Page({ searchParams }: { searchParams: Params }) {
  const raw = await searchParams;
  const parsed = parseScopedQuery(raw, scopeGeo);
  let { query } = parsed;
  const { dropped } = parsed;
  // A bare ?q= (the home page box, a pasted phrase) is read as words: species, place and name are picked out of it by the
  // same rules Guide Finder uses (lib/scoped-search/phrase.ts). Any other parameter means a link or filter form: q is a plain text filter.
  let note = '';
  // Patch 35: what captains published after an approved claim (public batch read, cached on the server). A slow or failed read
  // leaves the search on the listings alone.
  const captain = query.q || query.species ? await captainFacts(AbortSignal.timeout(1500)) : undefined;
  // Patch 54: a plain-words question in the home or state-page search line ("guide good with kids with a heated boat near
  // Tillamook") is answered by the Guide Finder engine with review passages, scoped to the state page it came from, above the
  // guide cards. Only q (and a state page's scope) may be present, it must read as a question, and the phrase must NOT be read
  // cleanly as species + place + name: everything the box understood before goes on exactly as before.
  // Cut to the longest question the answer reads, so a very long address cannot make the word readers below work through all of it.
  const asked = typeof raw.q === 'string' ? raw.q.trim().slice(0, MAX_QUESTION_CHARS).trimEnd() : '';
  // Patch 56: a question about conditions at a covered water ("Kenai flows", "tides at Garibaldi today") is answered here too.
  // A name may contain a trip type or conditions term. When a bare query also
  // describes a broad trip, show the namesakes separately from filtered results.
  const exact = asked && exactListingName(asked, scopedRecords(), scopeGeo);
  const namesakes = !exact && asked && Object.keys(raw).length === 1 ? listingsCalled(asked, scopedRecords()) : undefined;
  if (asked && dropped.length === 0 && !exact && Object.keys(raw).every((key) => key === 'q' || key === 'scope')
    && (asksConditions(asked) || (await operatorFacts()).operatorPlan(asked).specialty || (isQuestionLike(asked) && !interpretPhrase(query.q, scopedRecords(), scopeGeo, captain).clean))) {
    const pageState = singleStateName(query.scope);
    const ask = await (await guideFinder()).askSearch(asked, pageState, await headers());
    if (ask.status === 'ok') {
      const read = interpretPhrase(query.q, scopedRecords(), scopeGeo, captain);
      // Patch 56: the guide cards follow the town's state, and a conditions answer lists the same guides it names.
      const placeScope = ask.placeState ? resolveScope(ask.placeState, scopeGeo) : undefined;
      const guidesScope = ask.result.guidesQuery ? resolveScope(ask.result.guidesQuery.scope, scopeGeo) : undefined;
      const hints = {
        ...(placeScope ? { placeScope } : {}),
        ...(guidesScope && ask.result.guidesQuery ? { guides: { scope: guidesScope, q: ask.result.guidesQuery.text, species: '', water: '', page: 1 } } : {}),
      };
      const shown = askResults(ask.result, read.query, query.scope, asked, (fallback) => searchScoped(fallback, undefined, captain), scopedRecords(), hints);
      return <ScopedSearchView result={shown} geo={scopeGeo} dropped={dropped} namesakes={namesakes} answer={<AskAnswer result={ask.result} assistant={ask.assistant} path={ask.context.path} />} />;
    }
  }
  if (query.q && dropped.length === 0 && Object.keys(raw).every((key) => key === 'q')) {
    const read = interpretPhrase(query.q, scopedRecords(), scopeGeo, captain);
    if (namesakes) {
      query = read.query;
      note = read.note ?? '';
    } else if (read.clean) {
      const target = scopedUrl(read.query);
      if (target !== scopedUrl(query)) redirect(target);
    } else {
      query = read.query;
      note = read.note ?? '';
    }
  }
  // The no-JavaScript form submits every field, empty ones too: send it to the clean URL.
  const clean = note ? undefined : canonicalRedirect(raw, query, dropped);
  if (clean && !namesakes) redirect(clean);
  // Premium placement (patch 25c) only reorders a browse; a slow or failed read leaves the ordinary order.
  const sponsored = query.q ? undefined : await sponsoredNationalCards(AbortSignal.timeout(1500));
  return <ScopedSearchView result={searchScoped(query, sponsored, captain)} geo={scopeGeo} dropped={dropped} note={note} namesakes={namesakes} />;
}
