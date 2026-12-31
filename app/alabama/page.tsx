import type { Metadata } from 'next';
import { catalogDescription } from '@/lib/state-page';
import StatePage from '@/components/StatePage';
import { alabamaPublicListings, alabamaRegions, alabamaSpeciesLabels, alabamaSpeciesOptions, alabamaWaterTypeLabels, alabamaWaterTypeOptions } from './catalog';

const description = catalogDescription('Alabama', alabamaRegions, alabamaPublicListings);

export const metadata: Metadata = {
  title: 'Alabama fishing guides and charters | Rate Your Guide',
  description,
  alternates: { canonical: '/alabama' },
  openGraph: { type: 'website', url: '/alabama', title: 'Alabama fishing guides and charters | Rate Your Guide', description, siteName: 'Rate Your Guide', images: [{ url: '/share-card.png?v=2', width: 1200, height: 630, alt: 'Rate Your Guide fishing guide directory' }] },
  robots: { index: true, follow: true },
};

// Cards with no profile page yet (held back for owner review); every other card links to /alabama/<id>.
const noProfile = new Set<string>(["al-cool-change-charters","al-cool-change-inshore-fishing"]);

export default function AlabamaPage() {
  return (
    <StatePage slug="alabama" state="Alabama" macro={{ slug: "gulf-coast", name: "Gulf Coast" }}
      regions={alabamaRegions} listings={alabamaPublicListings} speciesLabels={alabamaSpeciesLabels} speciesOptions={alabamaSpeciesOptions}
      waterLabels={alabamaWaterTypeLabels} waterOptions={alabamaWaterTypeOptions} noProfile={[...noProfile]}
      footnote={"Listings link to operator official websites, public marketplace listings and tourism directory listings. Inclusion is not an endorsement or verification, and a listed locality is not a confirmed departure point."} />
  );
}
