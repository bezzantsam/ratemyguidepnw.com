import type { Metadata } from 'next';
import { catalogDescription } from '@/lib/state-page';
import StatePage from '@/components/StatePage';
import { southDakotaPublicListings, southDakotaRegions, southDakotaSpeciesLabels, southDakotaSpeciesOptions, southDakotaWaterTypeLabels, southDakotaWaterTypeOptions } from './catalog';

const description = catalogDescription('South Dakota', southDakotaRegions, southDakotaPublicListings);

export const metadata: Metadata = {
  title: 'South Dakota fishing guides and charters | Rate Your Guide',
  description,
  alternates: { canonical: '/south-dakota' },
  openGraph: { type: 'website', url: '/south-dakota', title: 'South Dakota fishing guides and charters | Rate Your Guide', description, siteName: 'Rate Your Guide', images: [{ url: '/share-card.png?v=2', width: 1200, height: 630, alt: 'Rate Your Guide fishing guide directory' }] },
  robots: { index: true, follow: true },
};

// Cards with no profile page yet (held back for owner review); every other card links to /south-dakota/<id>.
const noProfile = new Set<string>([]);

export default function SouthDakotaPage() {
  return (
    <StatePage slug="south-dakota" state="South Dakota" macro={{ slug: "great-plains", name: "Great Plains" }}
      regions={southDakotaRegions} listings={southDakotaPublicListings} speciesLabels={southDakotaSpeciesLabels} speciesOptions={southDakotaSpeciesOptions}
      waterLabels={southDakotaWaterTypeLabels} waterOptions={southDakotaWaterTypeOptions} noProfile={[...noProfile]}
      footnote={"Listings link to operator official websites, public marketplace listings, tourism directory listings and state directory listings. Inclusion is not an endorsement or verification, and a listed locality is not a confirmed departure point."} />
  );
}
