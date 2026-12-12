import type { Metadata } from 'next';
import StatePage from '@/components/StatePage';
import { pennsylvaniaPublicListings, pennsylvaniaRegions, pennsylvaniaSpeciesLabels, pennsylvaniaSpeciesOptions, pennsylvaniaWaterTypeLabels, pennsylvaniaWaterTypeOptions } from './catalog';

export const metadata: Metadata = {
  title: 'Pennsylvania fishing guides and charters | Rate Your Guide',
  description: 'Browse Pennsylvania fishing guide and charter operators by region. Trip departures, operator bases, service areas and listed localities are labeled separately.',
  alternates: { canonical: '/pennsylvania' },
  openGraph: { type: 'website', url: '/pennsylvania', title: 'Pennsylvania fishing guides and charters | Rate Your Guide', description: 'Browse Pennsylvania fishing guide and charter operators by region. Trip departures, operator bases, service areas and listed localities are labeled separately.', siteName: 'Rate Your Guide', images: [{ url: '/share-card.png', width: 1200, height: 630, alt: 'Rate Your Guide fishing guide directory' }] },
  robots: { index: true, follow: true },
};

// Cards with no profile page yet (held back for owner review); every other card links to /pennsylvania/<id>.
const noProfile = new Set<string>([]);

export default function PennsylvaniaPage() {
  return (
    <StatePage slug="pennsylvania" state="Pennsylvania" macro={{ slug: "mid-atlantic", name: "Mid-Atlantic" }}
      regions={pennsylvaniaRegions} listings={pennsylvaniaPublicListings} speciesLabels={pennsylvaniaSpeciesLabels} speciesOptions={pennsylvaniaSpeciesOptions}
      waterLabels={pennsylvaniaWaterTypeLabels} waterOptions={pennsylvaniaWaterTypeOptions} noProfile={[...noProfile]}
      footnote={"Listings link to operator official websites and public marketplace listings. Inclusion is not an endorsement or verification, and a listed locality is not a confirmed departure point."} />
  );
}
