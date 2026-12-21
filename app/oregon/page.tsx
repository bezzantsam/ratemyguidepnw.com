import DirectoryIndex from '@/components/DirectoryIndex';
import Link from 'next/link';
import ConditionsNow from '@/components/ConditionsNow';
import { Crumbs, Hero, Places, PopularSpecies } from '@/components/StateParts';
import { publicPageMetadata } from '@/lib/canonical-share';
import { fishingTripTopics } from '@/lib/fishing-trip-topics';
import { directoryOverview } from '@/lib/state-directory';
import { guideCount } from '@/lib/state-page';

export const metadata = publicPageMetadata(
  '/oregon', 'Oregon fishing guides and charters | Rate Your Guide',
  'Oregon fishing guides and charters on Rate Your Guide, each with its own profile page. Search by area, water and species, and browse Oregon trip topics.',
);

export default function OregonPage() {
  const topics = fishingTripTopics.filter((trip) => trip.state !== 'WA');
  const overview = directoryOverview('oregon', 'Oregon');
  return (
    <main id="top">
      <Crumbs state="Oregon" path="/oregon" />
      <Hero eyebrow="OREGON FISHING OPERATORS" title="Fishing guides and charters in Oregon" subtitle={overview.subtitle} scope="oregon" state="Oregon" />
      <div className="state-results">
        <h2 id="results">{guideCount(overview.total)} in Oregon</h2>
        <p className="muted">Browse Oregon profiles by name below, or search by area, water and species.</p>
        <PopularSpecies chips={overview.chips} state="Oregon" />
      </div>
      <Places tiles={overview.tiles} state="Oregon" />
      <ConditionsNow place="oregon" />
      <nav className="state-links" aria-label="Oregon guide search"><ul>
        <li><Link href="/guides?state=Oregon">Search Oregon guide profiles</Link></li>
        <li><Link href="/guides">Search Oregon and Washington guides with more filters</Link></li>
        <li><Link href="/states">All states</Link></li>
      </ul></nav>
      <DirectoryIndex state="Oregon" />
      {topics.length > 0 && (
        <section className="section" aria-labelledby="oregon-trips">
          <h2 id="oregon-trips">Find guides by fishing trip</h2>
          <nav className="state-links" aria-label="Fishing trip topics"><ul>
            {topics.map((trip) => <li key={trip.slug}><Link href={trip.href}>{trip.title}</Link></li>)}
          </ul></nav>
        </section>
      )}
      <p className="muted">Profiles show where each listing comes from. Inclusion is not an endorsement or verification.</p>
      <nav className="state-foot" aria-label="Page links"><a href="#top">Back to top</a><Link href="/states">All states</Link></nav>
    </main>
  );
}
