import type { Metadata } from 'next';
import StatePage from '@/components/StatePage';
import { vermontPublicListings, vermontRegions, vermontSpeciesLabels, vermontSpeciesOptions, vermontWaterTypeLabels, vermontWaterTypeOptions } from './catalog';

export const metadata: Metadata = {
  title: 'Vermont fishing guides and charters | Rate Your Guide',
  description: 'Browse Vermont fishing guide and charter operators by region. Trip departures, operator bases, service areas and listed localities are labeled separately.',
  alternates: { canonical: '/vermont' },
  openGraph: { type: 'website', url: '/vermont', title: 'Vermont fishing guides and charters | Rate Your Guide', description: 'Browse Vermont fishing guide and charter operators by region. Trip departures, operator bases, service areas and listed localities are labeled separately.', siteName: 'Rate Your Guide', images: [{ url: '/share-card.png', width: 1200, height: 630, alt: 'Rate Your Guide fishing guide directory' }] },
  robots: { index: true, follow: true },
};

// Cards with no profile page yet (held back for owner review); every other card links to /vermont/<id>.
const noProfile = new Set<string>([]);

export default function VermontPage() {
  return (
    <StatePage slug="vermont" state="Vermont" macro={{ slug: "new-england", name: "New England" }}
      regions={vermontRegions} listings={vermontPublicListings} speciesLabels={vermontSpeciesLabels} speciesOptions={vermontSpeciesOptions}
      waterLabels={vermontWaterTypeLabels} waterOptions={vermontWaterTypeOptions} noProfile={[...noProfile]}
      footnote={"Listings link to operator official websites, public marketplace listings and tourism directory listings. Inclusion is not an endorsement or verification, and a listed locality is not a confirmed departure point."} />
  );
}
