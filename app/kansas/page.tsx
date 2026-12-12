import type { Metadata } from 'next';
import StatePage from '@/components/StatePage';
import { kansasPublicListings, kansasRegions, kansasSpeciesLabels, kansasSpeciesOptions, kansasWaterTypeLabels, kansasWaterTypeOptions } from './catalog';

export const metadata: Metadata = {
  title: 'Kansas fishing guides and charters | Rate Your Guide',
  description: 'Browse Kansas fishing guide and charter operators by region. Operator bases, service areas and listed localities are labeled separately.',
  alternates: { canonical: '/kansas' },
  openGraph: { type: 'website', url: '/kansas', title: 'Kansas fishing guides and charters | Rate Your Guide', description: 'Browse Kansas fishing guide and charter operators by region. Operator bases, service areas and listed localities are labeled separately.', siteName: 'Rate Your Guide', images: [{ url: '/share-card.png', width: 1200, height: 630, alt: 'Rate Your Guide fishing guide directory' }] },
  robots: { index: true, follow: true },
};

// Cards with no profile page yet (held back for owner review); every other card links to /kansas/<id>.
const noProfile = new Set<string>([]);

export default function KansasPage() {
  return (
    <StatePage slug="kansas" state="Kansas" macro={{ slug: "great-plains", name: "Great Plains" }}
      regions={kansasRegions} listings={kansasPublicListings} speciesLabels={kansasSpeciesLabels} speciesOptions={kansasSpeciesOptions}
      waterLabels={kansasWaterTypeLabels} waterOptions={kansasWaterTypeOptions} noProfile={[...noProfile]}
      footnote={"Listings link to operator official websites and public marketplace listings. Inclusion is not an endorsement or verification, and a listed locality is not a confirmed departure point."} />
  );
}
