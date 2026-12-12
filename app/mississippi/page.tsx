import type { Metadata } from 'next';
import StatePage from '@/components/StatePage';
import { mississippiPublicListings, mississippiRegions, mississippiSpeciesLabels, mississippiSpeciesOptions, mississippiWaterTypeLabels, mississippiWaterTypeOptions } from './catalog';

export const metadata: Metadata = {
  title: 'Mississippi fishing guides and charters | Rate Your Guide',
  description: 'Browse Mississippi fishing guide and charter operators by region. Trip departures, operator bases, service areas and listed localities are labeled separately.',
  alternates: { canonical: '/mississippi' },
  openGraph: { type: 'website', url: '/mississippi', title: 'Mississippi fishing guides and charters | Rate Your Guide', description: 'Browse Mississippi fishing guide and charter operators by region. Trip departures, operator bases, service areas and listed localities are labeled separately.', siteName: 'Rate Your Guide', images: [{ url: '/share-card.png', width: 1200, height: 630, alt: 'Rate Your Guide fishing guide directory' }] },
  robots: { index: true, follow: true },
};

// Cards with no profile page yet (held back for owner review); every other card links to /mississippi/<id>.
const noProfile = new Set<string>(["ms-spot-on-charters","ms-spot-on-fishing-charters"]);

export default function MississippiPage() {
  return (
    <StatePage slug="mississippi" state="Mississippi" macro={{ slug: "gulf-coast", name: "Gulf Coast" }}
      regions={mississippiRegions} listings={mississippiPublicListings} speciesLabels={mississippiSpeciesLabels} speciesOptions={mississippiSpeciesOptions}
      waterLabels={mississippiWaterTypeLabels} waterOptions={mississippiWaterTypeOptions} noProfile={[...noProfile]}
      footnote={"Listings link to operator official websites, public marketplace listings and tourism directory listings. Inclusion is not an endorsement or verification, and a listed locality is not a confirmed departure point."} />
  );
}
