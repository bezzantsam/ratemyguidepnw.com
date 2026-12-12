import type { Metadata } from 'next';
import StatePage from '@/components/StatePage';
import { newHampshirePublicListings, newHampshireRegions, newHampshireSpeciesLabels, newHampshireSpeciesOptions, newHampshireWaterTypeLabels, newHampshireWaterTypeOptions } from './catalog';

export const metadata: Metadata = {
  title: 'New Hampshire fishing guides and charters | Rate Your Guide',
  description: 'Browse New Hampshire fishing guide and charter operators by region. Trip departures, operator bases, service areas and listed localities are labeled separately.',
  alternates: { canonical: '/new-hampshire' },
  openGraph: { type: 'website', url: '/new-hampshire', title: 'New Hampshire fishing guides and charters | Rate Your Guide', description: 'Browse New Hampshire fishing guide and charter operators by region. Trip departures, operator bases, service areas and listed localities are labeled separately.', siteName: 'Rate Your Guide', images: [{ url: '/share-card.png', width: 1200, height: 630, alt: 'Rate Your Guide fishing guide directory' }] },
  robots: { index: true, follow: true },
};

// Cards with no profile page yet (held back for owner review); every other card links to /new-hampshire/<id>.
const noProfile = new Set<string>([]);

export default function NewHampshirePage() {
  return (
    <StatePage slug="new-hampshire" state="New Hampshire" macro={{ slug: "new-england", name: "New England" }}
      regions={newHampshireRegions} listings={newHampshirePublicListings} speciesLabels={newHampshireSpeciesLabels} speciesOptions={newHampshireSpeciesOptions}
      waterLabels={newHampshireWaterTypeLabels} waterOptions={newHampshireWaterTypeOptions} noProfile={[...noProfile]}
      footnote={"Listings link to operator official websites and public marketplace listings. Inclusion is not an endorsement or verification, and a listed locality is not a confirmed departure point."} />
  );
}
