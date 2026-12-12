import FishingTripLinks from '@/components/FishingTripLinks';
import {publicPageMetadata} from '@/lib/canonical-share';
import {charterOfferings} from '@/lib/charter-offerings-server';
import {directoryEntries} from '@/lib/directory';
import {buildLocationExplorer} from '@/lib/location-explorer';
import ExploreWaters from './ExploreWaters';

export const metadata = publicPageMetadata(
  '/explore', 'Explore Oregon and Washington fishing waters | Rate Your Guide',
  'Find fishing guides by river, lake or saltwater destination in Oregon and Washington.',
);

type Params = Promise<Record<string, string | string[] | undefined>>;

export default async function ExplorePage({searchParams}: {searchParams: Params}) {
  const params = await searchParams;
  const discovery = process.env.NEXT_PUBLIC_RMG_LAUNCH_ENABLED === 'true' && process.env.RMG_TRIP_DISCOVERY_ENABLED === 'true';
  return <ExploreWaters
    places={buildLocationExplorer(directoryEntries, charterOfferings, discovery)}
    initialState={params.state === 'WA' ? 'WA' : 'OR'}
    initialQuery={typeof params.q === 'string' ? params.q.slice(0, 100) : ''}
  >
    <FishingTripLinks/>
  </ExploreWaters>;
}
