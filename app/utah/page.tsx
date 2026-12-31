import type { Metadata } from 'next';
import { catalogDescription } from '@/lib/state-page';
import StatePage from '@/components/StatePage';
import { utahPublicListings, utahRegions, utahSpeciesLabels, utahSpeciesOptions, utahWaterTypeLabels, utahWaterTypeOptions } from './catalog';

const description = catalogDescription('Utah', utahRegions, utahPublicListings);

export const metadata: Metadata = {
  title: 'Utah fishing guides and charters | Rate Your Guide',
  description,
  alternates: { canonical: '/utah' },
  openGraph: { type: 'website', url: '/utah', title: 'Utah fishing guides and charters | Rate Your Guide', description, siteName: 'Rate Your Guide', images: [{ url: '/share-card.png?v=2', width: 1200, height: 630, alt: 'Rate Your Guide fishing guide directory' }] },
  robots: { index: true, follow: true },
};

// Cards with no profile page yet (held back for owner review); every other card links to /utah/<id>.
const noProfile = new Set<string>([]);

export default function UtahPage() {
  return (
    <StatePage slug="utah" state="Utah" macro={{ slug: "mountain-west", name: "Mountain West" }}
      regions={utahRegions} listings={utahPublicListings} speciesLabels={utahSpeciesLabels} speciesOptions={utahSpeciesOptions}
      waterLabels={utahWaterTypeLabels} waterOptions={utahWaterTypeOptions} noProfile={[...noProfile]}
      footnote={"Listings link to operator official websites and tourism directory listings. Inclusion is not an endorsement or verification, and a listed locality is not a confirmed departure point."} />
  );
}
