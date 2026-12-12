import type { Metadata } from 'next';
import StatePage from '@/components/StatePage';
import { kentuckyPublicListings, kentuckyRegions, kentuckySpeciesLabels, kentuckySpeciesOptions, kentuckyWaterTypeLabels, kentuckyWaterTypeOptions } from './catalog';

export const metadata: Metadata = {
  title: 'Kentucky fishing guides and charters | Rate Your Guide',
  description: 'Browse Kentucky fishing guide and charter operators by region. Trip departures, operator bases, service areas and listed localities are labeled separately.',
  alternates: { canonical: '/kentucky' },
  openGraph: { type: 'website', url: '/kentucky', title: 'Kentucky fishing guides and charters | Rate Your Guide', description: 'Browse Kentucky fishing guide and charter operators by region. Trip departures, operator bases, service areas and listed localities are labeled separately.', siteName: 'Rate Your Guide', images: [{ url: '/share-card.png', width: 1200, height: 630, alt: 'Rate Your Guide fishing guide directory' }] },
  robots: { index: true, follow: true },
};

// Cards with no profile page yet (held back for owner review); every other card links to /kentucky/<id>.
const noProfile = new Set<string>([]);

export default function KentuckyPage() {
  return (
    <StatePage slug="kentucky" state="Kentucky" macro={{ slug: "southeast-atlantic", name: "Southeast Atlantic" }}
      regions={kentuckyRegions} listings={kentuckyPublicListings} speciesLabels={kentuckySpeciesLabels} speciesOptions={kentuckySpeciesOptions}
      waterLabels={kentuckyWaterTypeLabels} waterOptions={kentuckyWaterTypeOptions} noProfile={[...noProfile]}
      footnote={"Listings link to operator official websites, public marketplace listings and tourism directory listings. Inclusion is not an endorsement or verification, and a listed locality is not a confirmed departure point."} />
  );
}
