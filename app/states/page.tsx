import type { Metadata } from 'next';
import Link from 'next/link';
import { breadcrumbJson } from '@/lib/breadcrumbs';
import { PUBLISHED_STATE_COUNT, STATES_BY_US_REGION, STATE_ENTRIES, STATE_LETTERS, regionAnchor } from '@/lib/markets';
import type { StateEntry } from '@/lib/markets';
import { directoryOverview } from '@/lib/state-directory';

export const metadata: Metadata = {
  title: 'Browse fishing guides and charters by state | Rate Your Guide',
  description: 'Every state with published fishing guide and charter listings on Rate Your Guide, grouped by region and in alphabetical order, with the number of listings on each state page.',
  alternates: { canonical: '/states' },
  openGraph: { type: 'website', url: '/states', title: 'Browse fishing guides and charters by state | Rate Your Guide', description: 'Every state with published fishing guide and charter listings on Rate Your Guide, grouped by region and in alphabetical order, with the number of listings on each state page.', siteName: 'Rate Your Guide', images: [{ url: '/share-card.png?v=2', width: 1200, height: 630, alt: 'Rate Your Guide fishing guide directory' }] },
  robots: { index: true, follow: true },
};

const breadcrumbs = breadcrumbJson([{ name: 'Home', path: '/' }, { name: 'States', path: '/states' }]);

/**
 * Every state reads the same way: its name and how many listings its page has. Oregon and Washington keep their listings in the
 * profile search rather than a card catalog, so their count is the total that heads their own state page (lib/state-directory.ts).
 */
const listingCount = (entry: StateEntry): number =>
  entry.cards ?? directoryOverview(entry.state.toLowerCase() as 'oregon' | 'washington', entry.state).total;

function StateRow({ entry, count }: { entry: StateEntry; count: number }) {
  return (
    <li>
      <Link href={entry.href}>{entry.state}</Link> · {count.toLocaleString('en-US')} listings
    </li>
  );
}

export default function StatesPage() {
  const counts = new Map(STATE_ENTRIES.map((entry) => [entry.state, listingCount(entry)]));
  const row = (entry: StateEntry) => <StateRow key={entry.state} entry={entry} count={counts.get(entry.state)!} />;
  return (
    <main className="home-search" id="top">
      <nav className="crumbs" aria-label="Breadcrumb"><ol><li><Link href="/">Home</Link></li><li aria-current="page">States</li></ol></nav>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: breadcrumbs }} />
      <p className="eyebrow">BROWSE BY STATE</p>
      <h1>Fishing guides and charters by state</h1>
      <p className="lead">Published coverage in {PUBLISHED_STATE_COUNT} states. Each state page lists fishing guides and charters by area and links to their profiles.</p>
      <p><Link href="/search">Search guides by region, state and species →</Link></p>
      <nav className="state-jump" aria-label="Jump to a region group"><ul>
        {STATES_BY_US_REGION.map((group) => (
          <li key={group.region}><a href={`#${regionAnchor(group.region)}`}>{group.region}</a></li>
        ))}
        <li><a href="#a-to-z">A to Z</a></li>
      </ul></nav>
      {STATES_BY_US_REGION.map((group) => (
        <section key={group.region} className="directory-panel state-list" aria-labelledby={regionAnchor(group.region)}>
          <h2 id={regionAnchor(group.region)}>{group.region}</h2>
          <ul>
            {group.states.map(row)}
          </ul>
        </section>
      ))}
      <section className="directory-panel state-list" aria-labelledby="a-to-z">
        <h2 id="a-to-z">All states, A to Z</h2>
        <nav className="state-jump" aria-label="Jump to a letter"><ul>
          {STATE_LETTERS.map((letter) => <li key={letter}><a href={`#letter-${letter}`}>{letter}</a></li>)}
        </ul></nav>
        {STATE_LETTERS.map((letter) => (
          <div key={letter} role="group" aria-labelledby={`letter-${letter}`}>
            <h3 id={`letter-${letter}`}>{letter}</h3>
            <ul>
              {STATE_ENTRIES.filter((entry) => entry.state.startsWith(letter)).map(row)}
            </ul>
          </div>
        ))}
      </section>
      <p className="muted">Counts are the listings on each state page. Inclusion is not an endorsement or verification.</p>
      <nav className="state-foot" aria-label="Page links"><a href="#top">Back to top</a></nav>
    </main>
  );
}
