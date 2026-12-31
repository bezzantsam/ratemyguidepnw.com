import type { Metadata } from 'next';
import { catalogDescription } from '@/lib/state-page';
import StatePage from '@/components/StatePage';
import { nebraskaPublicListings, nebraskaRegions, nebraskaSpeciesLabels, nebraskaSpeciesOptions, nebraskaWaterTypeLabels, nebraskaWaterTypeOptions } from './catalog';

const description = catalogDescription('Nebraska', nebraskaRegions, nebraskaPublicListings);

export const metadata: Metadata = {
  title: 'Nebraska fishing guides and charters | Rate Your Guide',
  description,
  alternates: { canonical: '/nebraska' },
  openGraph: { type: 'website', url: '/nebraska', title: 'Nebraska fishing guides and charters | Rate Your Guide', description, siteName: 'Rate Your Guide', images: [{ url: '/share-card.png?v=2', width: 1200, height: 630, alt: 'Rate Your Guide fishing guide directory' }] },
  robots: { index: true, follow: true },
};

// Cards with no profile page yet (held back for owner review); every other card links to /nebraska/<id>.
const noProfile = new Set<string>(["ne-tom-toms-guide-service"]);

export default function NebraskaPage() {
  return (
    <StatePage slug="nebraska" state="Nebraska" macro={{ slug: "great-plains", name: "Great Plains" }}
      regions={nebraskaRegions} listings={nebraskaPublicListings} speciesLabels={nebraskaSpeciesLabels} speciesOptions={nebraskaSpeciesOptions}
      waterLabels={nebraskaWaterTypeLabels} waterOptions={nebraskaWaterTypeOptions} noProfile={[...noProfile]}
      footnote={"Listings link to operator official websites, public marketplace listings, tourism directory listings and state directory listings. Inclusion is not an endorsement or verification, and a listed locality is not a confirmed departure point."} />
  );
}
