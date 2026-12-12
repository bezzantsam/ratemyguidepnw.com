import type { Metadata } from 'next';
import StatePage from '@/components/StatePage';
import { rhodeIslandPublicListings, rhodeIslandRegions, rhodeIslandSpeciesLabels, rhodeIslandSpeciesOptions, rhodeIslandWaterTypeLabels, rhodeIslandWaterTypeOptions } from './catalog';

export const metadata: Metadata = {
  title: 'Rhode Island fishing guides and charters | Rate Your Guide',
  description: 'Browse Rhode Island fishing guide and charter operators by region. Trip departures, operator bases, service areas and listed localities are labeled separately.',
  alternates: { canonical: '/rhode-island' },
  openGraph: { type: 'website', url: '/rhode-island', title: 'Rhode Island fishing guides and charters | Rate Your Guide', description: 'Browse Rhode Island fishing guide and charter operators by region. Trip departures, operator bases, service areas and listed localities are labeled separately.', siteName: 'Rate Your Guide', images: [{ url: '/share-card.png', width: 1200, height: 630, alt: 'Rate Your Guide fishing guide directory' }] },
  robots: { index: true, follow: true },
};

// Cards with no profile page yet (held back for owner review); every other card links to /rhode-island/<id>.
const noProfile = new Set<string>([]);

export default function RhodeIslandPage() {
  return (
    <StatePage slug="rhode-island" state="Rhode Island" macro={{ slug: "new-england", name: "New England" }}
      regions={rhodeIslandRegions} listings={rhodeIslandPublicListings} speciesLabels={rhodeIslandSpeciesLabels} speciesOptions={rhodeIslandSpeciesOptions}
      waterLabels={rhodeIslandWaterTypeLabels} waterOptions={rhodeIslandWaterTypeOptions} noProfile={[...noProfile]}
      footnote={"Listings link to operator official websites, public marketplace listings and tourism directory listings. Inclusion is not an endorsement or verification, and a listed locality is not a confirmed departure point."} />
  );
}
