// /guide-finder?q=...
//
// The Guide Finder panel on its own page, with the answer to `q` rendered on
// the server. This is where the panel's form goes when JavaScript is not
// available (a plain GET), and it is also a linkable search result.
//
// A GET never calls a model: this page is deterministic search only.
// While GUIDE_FINDER_ENABLED is off the page is a 404.
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import GuideFinder from '@/components/GuideFinder';
import { searchPage } from '@/lib/guide-finder/service';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Guide Finder | Rate Your Guide',
  description: 'Search published fishing guide and charter listings on Rate Your Guide by place and species.',
  // Search results are not an indexable page of their own; the state pages are.
  robots: { index: false, follow: true },
};

type Query = { q?: string | string[] };

export default async function GuideFinderPage({ searchParams }: { searchParams: Promise<Query> }) {
  const { q } = await searchParams;
  const state = await searchPage(Array.isArray(q) ? q[0] : q, await headers());
  if (state.status === 'off') notFound();
  return (
    <main className="home-search">
      <p className="eyebrow">GUIDE FINDER</p>
      <h1>Find a fishing guide or charter</h1>
      <GuideFinder
        headingLevel="none"
        {...(state.status === 'ok' ? { initial: state.result, autoRun: state.assistant } : {})}
        {...(state.status === 'limited' ? { initialError: 'Too many searches in a short time. Give it a minute and try again.' } : {})}
      />
      <p className="muted"><Link href="/states">Browse every state with published listings</Link>.</p>
    </main>
  );
}
