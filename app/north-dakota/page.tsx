import type { Metadata } from 'next';
import StatePage from '@/components/StatePage';
import { northDakotaPublicListings, northDakotaRegions, northDakotaSpeciesLabels, northDakotaSpeciesOptions, northDakotaWaterTypeLabels, northDakotaWaterTypeOptions } from './catalog';

export const metadata: Metadata = {
  title: 'North Dakota fishing guides and charters | Rate Your Guide',
  description: 'Browse North Dakota fishing guide and charter operators by region. Operator bases, service areas and listed localities are labeled separately.',
  alternates: { canonical: '/north-dakota' },
  openGraph: { type: 'website', url: '/north-dakota', title: 'North Dakota fishing guides and charters | Rate Your Guide', description: 'Browse North Dakota fishing guide and charter operators by region. Operator bases, service areas and listed localities are labeled separately.', siteName: 'Rate Your Guide', images: [{ url: '/share-card.png', width: 1200, height: 630, alt: 'Rate Your Guide fishing guide directory' }] },
  robots: { index: true, follow: true },
};

// Cards with no profile page yet (held back for owner review); every other card links to /north-dakota/<id>.
const noProfile = new Set<string>([]);

export default function NorthDakotaPage() {
  return (
    <StatePage slug="north-dakota" state="North Dakota" macro={{ slug: "great-plains", name: "Great Plains" }}
      regions={northDakotaRegions} listings={northDakotaPublicListings} speciesLabels={northDakotaSpeciesLabels} speciesOptions={northDakotaSpeciesOptions}
      waterLabels={northDakotaWaterTypeLabels} waterOptions={northDakotaWaterTypeOptions} noProfile={[...noProfile]}
      footnote={"Listings link to operator official websites, tourism directory listings and state directory listings. Inclusion is not an endorsement or verification, and a listed locality is not a confirmed departure point."} />
  );
}
