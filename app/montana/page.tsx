import type { Metadata } from 'next';
import StatePage from '@/components/StatePage';
import { montanaPublicListings, montanaRegions, montanaSpeciesLabels, montanaSpeciesOptions, montanaWaterTypeLabels, montanaWaterTypeOptions } from './catalog';

export const metadata: Metadata = {
  title: 'Montana fishing guides and charters | Rate Your Guide',
  description: 'Browse Montana fishing guide and charter operators by region. Trip departures, operator bases, service areas and listed localities are labeled separately.',
  alternates: { canonical: '/montana' },
  openGraph: { type: 'website', url: '/montana', title: 'Montana fishing guides and charters | Rate Your Guide', description: 'Browse Montana fishing guide and charter operators by region. Trip departures, operator bases, service areas and listed localities are labeled separately.', siteName: 'Rate Your Guide', images: [{ url: '/share-card.png', width: 1200, height: 630, alt: 'Rate Your Guide fishing guide directory' }] },
  robots: { index: true, follow: true },
};

// Cards with no profile page yet (held back for owner review); every other card links to /montana/<id>.
const noProfile = new Set<string>([]);

export default function MontanaPage() {
  return (
    <StatePage slug="montana" state="Montana" macro={{ slug: "mountain-west", name: "Mountain West" }}
      regions={montanaRegions} listings={montanaPublicListings} speciesLabels={montanaSpeciesLabels} speciesOptions={montanaSpeciesOptions}
      waterLabels={montanaWaterTypeLabels} waterOptions={montanaWaterTypeOptions} noProfile={[...noProfile]}
      footnote={"Listings link to operator official websites, public marketplace listings, tourism directory listings and state directory listings. Inclusion is not an endorsement or verification, and a listed locality is not a confirmed departure point."} />
  );
}
