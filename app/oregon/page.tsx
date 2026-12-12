import Link from 'next/link';
import ConditionsNow from '@/components/ConditionsNow';
import { Crumbs, Hero, Places, PopularSpecies } from '@/components/StateParts';
import { publicPageMetadata } from '@/lib/canonical-share';
import { fishingTripTopics } from '@/lib/fishing-trip-topics';
import { directoryOverview } from '@/lib/state-directory';
import { guideCount } from '@/lib/state-page';

export const metadata = publicPageMetadata(
  '/oregon', 'Oregon fishing guide directory | Rate Your Guide',
  'Oregon fishing guides are listed in the Rate Your Guide directory, with searchable guide profiles. Find the directory search and Oregon trip topics.',
);

export default function OregonPage() {
  const topics = fishingTripTopics.filter((trip) => trip.state !== 'WA');
  const overview = directoryOverview('oregon', 'Oregon');
  return (
    <main id="top">
      <Crumbs state="Oregon" path="/oregon" />
      <Hero eyebrow="OREGON FISHING GUIDE DIRECTORY" title="Oregon fishing guides." subtitle={overview.subtitle} scope="oregon" state="Oregon" />
      <div className="state-results">
        <h2 id="results">{guideCount(overview.total)} in Oregon</h2>
        <p className="muted">Oregon is covered by the Rate Your Guide directory. Instead of a list of links to operator pages, as on the other state pages, the directory has a profile for each listed guide that you can search by name, area, water and species.</p>
        <PopularSpecies chips={overview.chips} state="Oregon" />
      </div>
      <Places tiles={overview.tiles} state="Oregon" />
      <ConditionsNow place="oregon" />
      <nav className="state-links" aria-label="Oregon directory"><ul>
        <li><Link href="/guides?state=Oregon">Search Oregon guide profiles</Link></li>
        <li><Link href="/guides">Browse the Oregon and Washington directory</Link></li>
        <li><Link href="/states">All states</Link></li>
      </ul></nav>
      {topics.length > 0 && (
        <section className="section" aria-labelledby="oregon-trips">
          <h2 id="oregon-trips">Find guides by fishing trip</h2>
          <nav className="state-links" aria-label="Fishing trip topics"><ul>
            {topics.map((trip) => <li key={trip.slug}><Link href={trip.href}>{trip.title}</Link></li>)}
          </ul></nav>
        </section>
      )}
      <p className="muted">Directory profiles show where each listing comes from. Inclusion is not an endorsement or verification.</p>
      <nav className="state-foot" aria-label="Page links"><a href="#top">Back to top</a><Link href="/states">All states</Link></nav>
    </main>
  );
}
