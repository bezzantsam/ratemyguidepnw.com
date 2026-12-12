import type { Metadata } from 'next';
import StatePage from '@/components/StatePage';
import { westVirginiaPublicListings, westVirginiaRegions, westVirginiaSpeciesLabels, westVirginiaSpeciesOptions, westVirginiaWaterTypeLabels, westVirginiaWaterTypeOptions } from './catalog';

export const metadata: Metadata = {
  title: 'West Virginia fishing guides and charters | Rate Your Guide',
  description: 'Browse West Virginia fishing guide and charter operators by region. Trip departures, operator bases, service areas and listed localities are labeled separately.',
  alternates: { canonical: '/west-virginia' },
  openGraph: { type: 'website', url: '/west-virginia', title: 'West Virginia fishing guides and charters | Rate Your Guide', description: 'Browse West Virginia fishing guide and charter operators by region. Trip departures, operator bases, service areas and listed localities are labeled separately.', siteName: 'Rate Your Guide', images: [{ url: '/share-card.png', width: 1200, height: 630, alt: 'Rate Your Guide fishing guide directory' }] },
  robots: { index: true, follow: true },
};

// Cards with no profile page yet (held back for owner review); every other card links to /west-virginia/<id>.
const noProfile = new Set<string>([]);

export default function WestVirginiaPage() {
  return (
    <StatePage slug="west-virginia" state="West Virginia" macro={{ slug: "mid-atlantic", name: "Mid-Atlantic" }}
      regions={westVirginiaRegions} listings={westVirginiaPublicListings} speciesLabels={westVirginiaSpeciesLabels} speciesOptions={westVirginiaSpeciesOptions}
      waterLabels={westVirginiaWaterTypeLabels} waterOptions={westVirginiaWaterTypeOptions} noProfile={[...noProfile]}
      footnote={"Listings link to operator official websites, public marketplace listings and tourism directory listings. Inclusion is not an endorsement or verification, and a listed locality is not a confirmed departure point."} />
  );
}
