import type { Metadata } from 'next';
import StatePage from '@/components/StatePage';
import { oklahomaPublicListings, oklahomaRegions, oklahomaSpeciesLabels, oklahomaSpeciesOptions, oklahomaWaterTypeLabels, oklahomaWaterTypeOptions } from './catalog';

export const metadata: Metadata = {
  title: 'Oklahoma fishing guides and charters | Rate Your Guide',
  description: 'Browse Oklahoma fishing guide and charter operators by region. Trip departures, operator bases, service areas and listed localities are labeled separately.',
  alternates: { canonical: '/oklahoma' },
  openGraph: { type: 'website', url: '/oklahoma', title: 'Oklahoma fishing guides and charters | Rate Your Guide', description: 'Browse Oklahoma fishing guide and charter operators by region. Trip departures, operator bases, service areas and listed localities are labeled separately.', siteName: 'Rate Your Guide', images: [{ url: '/share-card.png', width: 1200, height: 630, alt: 'Rate Your Guide fishing guide directory' }] },
  robots: { index: true, follow: true },
};

// Cards with no profile page yet (held back for owner review); every other card links to /oklahoma/<id>.
const noProfile = new Set<string>([]);

export default function OklahomaPage() {
  return (
    <StatePage slug="oklahoma" state="Oklahoma" macro={{ slug: "great-plains", name: "Great Plains" }}
      regions={oklahomaRegions} listings={oklahomaPublicListings} speciesLabels={oklahomaSpeciesLabels} speciesOptions={oklahomaSpeciesOptions}
      waterLabels={oklahomaWaterTypeLabels} waterOptions={oklahomaWaterTypeOptions} noProfile={[...noProfile]}
      footnote={"Listings link to operator official websites, public marketplace listings and tourism directory listings. Inclusion is not an endorsement or verification, and a listed locality is not a confirmed departure point."} />
  );
}
