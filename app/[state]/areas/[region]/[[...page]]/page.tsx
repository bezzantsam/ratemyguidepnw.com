import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import StateAreaPage from '@/components/StateAreaPage';
import { areaPath } from '@/lib/state-areas';
import { allAreaPages, findAreaPage } from '@/lib/state-areas-data';

// /<state>/areas/<region>[/<page>] for the states in SPLIT_MARKET_SLUGS. All of them are built with the site; anything else is a 404.
// A state's own page and its profiles keep their fixed routes (app/<state>/page.tsx, app/<state>/[id]/page.tsx).
export const dynamicParams = false;
export const generateStaticParams = () => allAreaPages().map(({ slug, region, page }) => ({ state: slug, region, page: page > 1 ? [String(page)] : [] }));

type Props = { params: Promise<{ state: string; region: string; page?: string[] }> };
const find = async ({ params }: Props) => {
  const { state, region, page } = await params;
  return findAreaPage(state, region, page) ?? notFound();
};

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { state, region, cards, page, pages } = await find(props);
  const place = region.title.includes(state.state) ? region.title : `${region.title}, ${state.state}`;
  const title = `${place} fishing guides and charters${page > 1 ? `, page ${page}` : ''} | Rate Your Guide`;
  const description = `Browse ${cards.length} fishing guide and charter ${cards.length === 1 ? 'listing' : 'listings'} for ${place}, A to Z${pages > 1 ? ` (page ${page} of ${pages})` : ''}.`;
  const url = areaPath(state.slug, region.id, page);
  return {
    title, description,
    alternates: { canonical: url },
    openGraph: { type: 'website', url, title, description, siteName: 'Rate Your Guide', images: [{ url: '/share-card.png?v=2', width: 1200, height: 630, alt: 'Rate Your Guide fishing guide directory' }] },
    robots: { index: true, follow: true },
  };
}

export default async function Page(props: Props) {
  return <StateAreaPage {...await find(props)} />;
}
