import type { Metadata } from 'next';
import StatePage from '@/components/StatePage';
import { nevadaPublicListings, nevadaRegions, nevadaSpeciesLabels, nevadaSpeciesOptions, nevadaWaterTypeLabels, nevadaWaterTypeOptions } from './catalog';

export const metadata: Metadata = {
  title: 'Nevada fishing guides and charters | Rate Your Guide',
  description: 'Browse Nevada fishing guide and charter operators by region. Trip departures, operator bases, service areas and listed localities are labeled separately.',
  alternates: { canonical: '/nevada' },
  openGraph: { type: 'website', url: '/nevada', title: 'Nevada fishing guides and charters | Rate Your Guide', description: 'Browse Nevada fishing guide and charter operators by region. Trip departures, operator bases, service areas and listed localities are labeled separately.', siteName: 'Rate Your Guide', images: [{ url: '/share-card.png', width: 1200, height: 630, alt: 'Rate Your Guide fishing guide directory' }] },
  robots: { index: true, follow: true },
};

// Cards with no profile page yet (held back for owner review); every other card links to /nevada/<id>.
const noProfile = new Set<string>([]);

export default function NevadaPage() {
  return (
    <StatePage slug="nevada" state="Nevada" macro={{ slug: "mountain-west", name: "Mountain West" }}
      regions={nevadaRegions} listings={nevadaPublicListings} speciesLabels={nevadaSpeciesLabels} speciesOptions={nevadaSpeciesOptions}
      waterLabels={nevadaWaterTypeLabels} waterOptions={nevadaWaterTypeOptions} noProfile={[...noProfile]}
      footnote={"Listings link to operator official websites, public marketplace listings and tourism directory listings. Inclusion is not an endorsement or verification, and a listed locality is not a confirmed departure point."} />
  );
}
