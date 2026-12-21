import FishingTripLinks from '@/components/FishingTripLinks';
import {publicPageMetadata} from '@/lib/canonical-share';
import {premiumPilotEnabled} from '@/lib/guide-premium/flags';
import Link from 'next/link';
import styles from '@/components/DirectoryBrowse.module.css';
import UnifiedSearch from '@/components/UnifiedSearch';
import {charterOfferings} from '@/lib/charter-offerings-server';
import {directoryEntries} from '@/lib/directory';
import {PUBLISHED_STATE_COUNT} from '@/lib/markets';

export const metadata = publicPageMetadata(
  '/guides', 'Find a fishing guide | Rate Your Guide',
  'Search Oregon and Washington fishing guides by name, fishing water, species or departure port. Every other state has its own page.',
);

export default function Page() {
 const sponsoredSearchEnabled=premiumPilotEnabled() && process.env.RMG_PREMIUM_SEARCH_ENABLED==='true';
  const enabled=process.env.NEXT_PUBLIC_RMG_LAUNCH_ENABLED==='true';
 return <main className={styles.directoryPage}>
  <p className="eyebrow">OREGON AND WASHINGTON GUIDE SEARCH</p>
  <h1>Find your fishing guide.</h1>
  <p className={`lead ${styles.intro}`}>Browse {directoryEntries.length.toLocaleString()} Oregon and Washington guide listings. <Link href="/explore">Explore fishing waters by state →</Link></p>
  <p className="muted">Published coverage: {PUBLISHED_STATE_COUNT} states. This search covers Oregon and Washington. For every state, <Link href="/states">browse by state</Link> or <Link href="/search">search all regions</Link>.</p>
  <UnifiedSearch entries={directoryEntries} charters={charterOfferings} sponsoredSearchEnabled={sponsoredSearchEnabled} reviewEnabled={enabled}
   listingSuggestionsEnabled={process.env.RMG_GUIDE_SUGGESTIONS_ENABLED==='true'}
   tripDiscoveryEnabled={enabled&&process.env.RMG_TRIP_DISCOVERY_ENABLED==='true'}
   captainTripsEnabled={process.env.RMG_GUIDE_OFFERINGS_ENABLED==='true'}/>
  <FishingTripLinks/>
  <p className="muted">Listing sources are not a live licensing check. No ratings have been fabricated. <Link href="/guides/verification">Learn what our verification labels mean →</Link></p>
 </main>;
}
