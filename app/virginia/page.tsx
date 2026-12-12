import type { Metadata } from 'next';
import StatePage from '@/components/StatePage';
import { virginiaPublicListings, virginiaRegions, virginiaSpeciesLabels, virginiaSpeciesOptions, virginiaWaterTypeLabels, virginiaWaterTypeOptions } from './catalog';

export const metadata: Metadata = {
  title: 'Virginia fishing guides and charters | Rate Your Guide',
  description: 'Browse Virginia fishing guide and charter operators by region. Trip departures, operator bases, service areas and listed localities are labeled separately.',
  alternates: { canonical: '/virginia' },
  openGraph: { type: 'website', url: '/virginia', title: 'Virginia fishing guides and charters | Rate Your Guide', description: 'Browse Virginia fishing guide and charter operators by region. Trip departures, operator bases, service areas and listed localities are labeled separately.', siteName: 'Rate Your Guide', images: [{ url: '/share-card.png', width: 1200, height: 630, alt: 'Rate Your Guide fishing guide directory' }] },
  robots: { index: true, follow: true },
};

// Cards with no profile page yet (held back for owner review); every other card links to /virginia/<id>.
const noProfile = new Set<string>([]);

export default function VirginiaPage() {
  return (
    <StatePage slug="virginia" state="Virginia" macro={{ slug: "mid-atlantic", name: "Mid-Atlantic" }}
      regions={virginiaRegions} listings={virginiaPublicListings} speciesLabels={virginiaSpeciesLabels} speciesOptions={virginiaSpeciesOptions}
      waterLabels={virginiaWaterTypeLabels} waterOptions={virginiaWaterTypeOptions} noProfile={[...noProfile]}
      footnote={"Listings link to operator official websites, public marketplace listings and tourism directory listings. Inclusion is not an endorsement or verification, and a listed locality is not a confirmed departure point."} />
  );
}
