import type { Metadata } from 'next';
import { catalogDescription } from '@/lib/state-page';
import StatePage from '@/components/StatePage';
import { marylandPublicListings, marylandRegions, marylandSpeciesLabels, marylandSpeciesOptions, marylandWaterTypeLabels, marylandWaterTypeOptions } from './catalog';

const description = catalogDescription('Maryland', marylandRegions, marylandPublicListings);

export const metadata: Metadata = {
  title: 'Maryland fishing guides and charters | Rate Your Guide',
  description,
  alternates: { canonical: '/maryland' },
  openGraph: { type: 'website', url: '/maryland', title: 'Maryland fishing guides and charters | Rate Your Guide', description, siteName: 'Rate Your Guide', images: [{ url: '/share-card.png?v=2', width: 1200, height: 630, alt: 'Rate Your Guide fishing guide directory' }] },
  robots: { index: true, follow: true },
};

// Cards with no profile page yet (held back for owner review); every other card links to /maryland/<id>.
const noProfile = new Set<string>([]);

export default function MarylandPage() {
  return (
    <StatePage slug="maryland" state="Maryland" macro={{ slug: "mid-atlantic", name: "Mid-Atlantic" }}
      regions={marylandRegions} listings={marylandPublicListings} speciesLabels={marylandSpeciesLabels} speciesOptions={marylandSpeciesOptions}
      waterLabels={marylandWaterTypeLabels} waterOptions={marylandWaterTypeOptions} noProfile={[...noProfile]}
      footnote={"Listings link to operator official websites, tourism directory listings and state directory listings. Inclusion is not an endorsement or verification, and a listed locality is not a confirmed departure point."} />
  );
}
