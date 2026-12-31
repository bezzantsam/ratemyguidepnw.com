import type { Metadata } from 'next';
import { catalogDescription } from '@/lib/state-page';
import StatePage from '@/components/StatePage';
import { pennsylvaniaPublicListings, pennsylvaniaRegions, pennsylvaniaSpeciesLabels, pennsylvaniaSpeciesOptions, pennsylvaniaWaterTypeLabels, pennsylvaniaWaterTypeOptions } from './catalog';

const description = catalogDescription('Pennsylvania', pennsylvaniaRegions, pennsylvaniaPublicListings);

export const metadata: Metadata = {
  title: 'Pennsylvania fishing guides and charters | Rate Your Guide',
  description,
  alternates: { canonical: '/pennsylvania' },
  openGraph: { type: 'website', url: '/pennsylvania', title: 'Pennsylvania fishing guides and charters | Rate Your Guide', description, siteName: 'Rate Your Guide', images: [{ url: '/share-card.png?v=2', width: 1200, height: 630, alt: 'Rate Your Guide fishing guide directory' }] },
  robots: { index: true, follow: true },
};

// Cards with no profile page yet (held back for owner review); every other card links to /pennsylvania/<id>.
const noProfile = new Set<string>([]);

export default function PennsylvaniaPage() {
  return (
    <StatePage slug="pennsylvania" state="Pennsylvania" macro={{ slug: "mid-atlantic", name: "Mid-Atlantic" }}
      regions={pennsylvaniaRegions} listings={pennsylvaniaPublicListings} speciesLabels={pennsylvaniaSpeciesLabels} speciesOptions={pennsylvaniaSpeciesOptions}
      waterLabels={pennsylvaniaWaterTypeLabels} waterOptions={pennsylvaniaWaterTypeOptions} noProfile={[...noProfile]}
      footnote={"Listings link to operator official websites, public marketplace listings and state directory listings. Inclusion is not an endorsement or verification, and a listed locality is not a confirmed departure point."} />
  );
}
