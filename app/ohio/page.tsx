import type { Metadata } from 'next';
import StatePage from '@/components/StatePage';
import { ohioPublicListings, ohioRegions, ohioSpeciesLabels, ohioSpeciesOptions, ohioWaterTypeLabels, ohioWaterTypeOptions } from './catalog';

export const metadata: Metadata = {
  title: 'Ohio fishing guides and charters | Rate Your Guide',
  description: 'Browse Ohio fishing guide and charter operators by region. Trip departures, operator bases, service areas and listed localities are labeled separately.',
  alternates: { canonical: '/ohio' },
  openGraph: { type: 'website', url: '/ohio', title: 'Ohio fishing guides and charters | Rate Your Guide', description: 'Browse Ohio fishing guide and charter operators by region. Trip departures, operator bases, service areas and listed localities are labeled separately.', siteName: 'Rate Your Guide', images: [{ url: '/share-card.png', width: 1200, height: 630, alt: 'Rate Your Guide fishing guide directory' }] },
  robots: { index: true, follow: true },
};

// Cards with no profile page yet (held back for owner review); every other card links to /ohio/<id>.
const noProfile = new Set<string>([]);

export default function OhioPage() {
  return (
    <StatePage slug="ohio" state="Ohio" macro={{ slug: "great-lakes-midwest", name: "Great Lakes & Midwest" }}
      regions={ohioRegions} listings={ohioPublicListings} speciesLabels={ohioSpeciesLabels} speciesOptions={ohioSpeciesOptions}
      waterLabels={ohioWaterTypeLabels} waterOptions={ohioWaterTypeOptions} noProfile={[...noProfile]}
      footnote={"Listings link to operator official websites, public marketplace listings and tourism directory listings. Inclusion is not an endorsement or verification, and a listed locality is not a confirmed departure point."} />
  );
}
