import type { Metadata } from 'next';
import StatePage from '@/components/StatePage';
import { marylandPublicListings, marylandRegions, marylandSpeciesLabels, marylandSpeciesOptions, marylandWaterTypeLabels, marylandWaterTypeOptions } from './catalog';

export const metadata: Metadata = {
  title: 'Maryland fishing guides and charters | Rate Your Guide',
  description: 'Browse Maryland fishing guide and charter operators by region. Trip departures, operator bases, service areas and listed localities are labeled separately.',
  alternates: { canonical: '/maryland' },
  openGraph: { type: 'website', url: '/maryland', title: 'Maryland fishing guides and charters | Rate Your Guide', description: 'Browse Maryland fishing guide and charter operators by region. Trip departures, operator bases, service areas and listed localities are labeled separately.', siteName: 'Rate Your Guide', images: [{ url: '/share-card.png', width: 1200, height: 630, alt: 'Rate Your Guide fishing guide directory' }] },
  robots: { index: true, follow: true },
};

// Cards with no profile page yet (held back for owner review); every other card links to /maryland/<id>.
const noProfile = new Set<string>([]);

export default function MarylandPage() {
  return (
    <StatePage slug="maryland" state="Maryland" macro={{ slug: "mid-atlantic", name: "Mid-Atlantic" }}
      regions={marylandRegions} listings={marylandPublicListings} speciesLabels={marylandSpeciesLabels} speciesOptions={marylandSpeciesOptions}
      waterLabels={marylandWaterTypeLabels} waterOptions={marylandWaterTypeOptions} noProfile={[...noProfile]}
      footnote={"Listings link to operator official websites and tourism directory listings. Inclusion is not an endorsement or verification, and a listed locality is not a confirmed departure point."} />
  );
}
