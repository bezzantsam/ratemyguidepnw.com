import type { Metadata } from 'next';
import { catalogDescription } from '@/lib/state-page';
import StatePage from '@/components/StatePage';
import { texasPublicListings, texasRegions, texasSpeciesLabels, texasSpeciesOptions, texasWaterTypeLabels, texasWaterTypeOptions } from './catalog';

const description = catalogDescription('Texas', texasRegions, texasPublicListings);

export const metadata: Metadata = {
  title: 'Texas fishing guides and charters | Rate Your Guide',
  description,
  alternates: { canonical: '/texas' },
  openGraph: { type: 'website', url: '/texas', title: 'Texas fishing guides and charters | Rate Your Guide', description, siteName: 'Rate Your Guide', images: [{ url: '/share-card.png?v=2', width: 1200, height: 630, alt: 'Rate Your Guide fishing guide directory' }] },
  robots: { index: true, follow: true },
};

// Cards with no profile page yet (held back for owner review); every other card links to /texas/<id>.
const noProfile = new Set<string>(["tx-reel-madness-sport-fishing-charters","tx-reel-madness-charters"]);

export default function TexasPage() {
  return (
    <StatePage slug="texas" state="Texas" macro={{ slug: "gulf-coast", name: "Gulf Coast" }}
      regions={texasRegions} listings={texasPublicListings} speciesLabels={texasSpeciesLabels} speciesOptions={texasSpeciesOptions}
      waterLabels={texasWaterTypeLabels} waterOptions={texasWaterTypeOptions} noProfile={[...noProfile]}
      footnote={"Listings link to operator official websites, public marketplace listings and tourism directory listings. Inclusion is not an endorsement or verification, and a listed locality is not a confirmed departure point."} />
  );
}
