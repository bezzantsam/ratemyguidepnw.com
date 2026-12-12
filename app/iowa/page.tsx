import type { Metadata } from 'next';
import StatePage from '@/components/StatePage';
import { iowaPublicListings, iowaRegions, iowaSpeciesLabels, iowaSpeciesOptions, iowaWaterTypeLabels, iowaWaterTypeOptions } from './catalog';

export const metadata: Metadata = {
  title: 'Iowa fishing guides and charters | Rate Your Guide',
  description: 'Browse Iowa fishing guide and charter operators by region. Operator bases, service areas and listed localities are labeled separately.',
  alternates: { canonical: '/iowa' },
  openGraph: { type: 'website', url: '/iowa', title: 'Iowa fishing guides and charters | Rate Your Guide', description: 'Browse Iowa fishing guide and charter operators by region. Operator bases, service areas and listed localities are labeled separately.', siteName: 'Rate Your Guide', images: [{ url: '/share-card.png', width: 1200, height: 630, alt: 'Rate Your Guide fishing guide directory' }] },
  robots: { index: true, follow: true },
};

// Cards with no profile page yet (held back for owner review); every other card links to /iowa/<id>.
const noProfile = new Set<string>([]);

export default function IowaPage() {
  return (
    <StatePage slug="iowa" state="Iowa" macro={{ slug: "great-lakes-midwest", name: "Great Lakes & Midwest" }}
      regions={iowaRegions} listings={iowaPublicListings} speciesLabels={iowaSpeciesLabels} speciesOptions={iowaSpeciesOptions}
      waterLabels={iowaWaterTypeLabels} waterOptions={iowaWaterTypeOptions} noProfile={[...noProfile]}
      footnote={"Listings link to operator official websites, public marketplace listings and tourism directory listings. Inclusion is not an endorsement or verification, and a listed locality is not a confirmed departure point."} />
  );
}
