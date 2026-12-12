import type { Metadata } from 'next';
import StatePage from '@/components/StatePage';
import { newJerseyPublicListings, newJerseyRegions, newJerseySpeciesLabels, newJerseySpeciesOptions, newJerseyWaterTypeLabels, newJerseyWaterTypeOptions } from './catalog';

export const metadata: Metadata = {
  title: 'New Jersey fishing guides and charters | Rate Your Guide',
  description: 'Browse New Jersey fishing guide and charter operators by region. Trip departures, operator bases, service areas and listed localities are labeled separately.',
  alternates: { canonical: '/new-jersey' },
  openGraph: { type: 'website', url: '/new-jersey', title: 'New Jersey fishing guides and charters | Rate Your Guide', description: 'Browse New Jersey fishing guide and charter operators by region. Trip departures, operator bases, service areas and listed localities are labeled separately.', siteName: 'Rate Your Guide', images: [{ url: '/share-card.png', width: 1200, height: 630, alt: 'Rate Your Guide fishing guide directory' }] },
  robots: { index: true, follow: true },
};

// Cards with no profile page yet (held back for owner review); every other card links to /new-jersey/<id>.
const noProfile = new Set<string>([]);

export default function NewJerseyPage() {
  return (
    <StatePage slug="new-jersey" state="New Jersey" macro={{ slug: "mid-atlantic", name: "Mid-Atlantic" }}
      regions={newJerseyRegions} listings={newJerseyPublicListings} speciesLabels={newJerseySpeciesLabels} speciesOptions={newJerseySpeciesOptions}
      waterLabels={newJerseyWaterTypeLabels} waterOptions={newJerseyWaterTypeOptions} noProfile={[...noProfile]}
      footnote={"Listings link to operator official websites, public marketplace listings and tourism directory listings. Inclusion is not an endorsement or verification, and a listed locality is not a confirmed departure point."} />
  );
}
