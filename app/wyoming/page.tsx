import type { Metadata } from 'next';
import { catalogDescription } from '@/lib/state-page';
import StatePage from '@/components/StatePage';
import { wyomingPublicListings, wyomingRegions, wyomingSpeciesLabels, wyomingSpeciesOptions, wyomingWaterTypeLabels, wyomingWaterTypeOptions } from './catalog';

const description = catalogDescription('Wyoming', wyomingRegions, wyomingPublicListings);

export const metadata: Metadata = {
  title: 'Wyoming fishing guides and charters | Rate Your Guide',
  description,
  alternates: { canonical: '/wyoming' },
  openGraph: { type: 'website', url: '/wyoming', title: 'Wyoming fishing guides and charters | Rate Your Guide', description, siteName: 'Rate Your Guide', images: [{ url: '/share-card.png?v=2', width: 1200, height: 630, alt: 'Rate Your Guide fishing guide directory' }] },
  robots: { index: true, follow: true },
};

// Cards with no profile page yet (held back for owner review); every other card links to /wyoming/<id>.
const noProfile = new Set<string>([]);

export default function WyomingPage() {
  return (
    <StatePage slug="wyoming" state="Wyoming" macro={{ slug: "mountain-west", name: "Mountain West" }}
      regions={wyomingRegions} listings={wyomingPublicListings} speciesLabels={wyomingSpeciesLabels} speciesOptions={wyomingSpeciesOptions}
      waterLabels={wyomingWaterTypeLabels} waterOptions={wyomingWaterTypeOptions} noProfile={[...noProfile]}
      footnote={"Listings link to operator official websites. Inclusion is not an endorsement or verification, and a listed locality is not a confirmed departure point."} />
  );
}
