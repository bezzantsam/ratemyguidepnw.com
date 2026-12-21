import {publicPageMetadata} from '@/lib/canonical-share';
import Link from 'next/link';
import DockReviews from '@/components/DockReviews';
import styles from '@/components/DockReviews.module.css';
import {getPublishedDockReviews} from '@/lib/dock-talk';

const reviewsHeading = 'Fishing guide reviews';

export const metadata = publicPageMetadata(
  '/reviews', reviewsHeading + ' | Rate Your Guide',
  'Read angler ratings and trip reviews of fishing guides and charters across the United States. Dock Talk links each published review to the guide’s profile.',
);

export default async function ReviewsPage({searchParams}:{searchParams:Promise<{after?:string|string[]}>}) {
  const heading = <><p className="eyebrow">Dock Talk</p><h1>{reviewsHeading}</h1></>;
  if (process.env.RMG_LAUNCH_ENABLED !== 'true') return <main>{heading}
    <section className="card" role="status"><h2>Reviews are currently unavailable</h2>
      <p>Review data and submissions are unavailable while the review and publication process is being prepared.</p>
      <Link className="button" href="/guides">Browse guide listings</Link>
    </section>
  </main>;
  const {after}=await searchParams;
  const cursor=typeof after === 'string' ? after : undefined;
  const {reviews,nextCursor,status,total}=await getPublishedDockReviews(20,cursor,true);
  return <main>
    {heading}
    <p className="lead">{total===null?'Recent angler reviews of fishing guides and charters across the United States.':
      `${total.toLocaleString('en-US')} published angler ${total===1?'review':'reviews'} across the United States.`}</p>
    {reviews.length ? <DockReviews reviews={reviews}/> : <p role="status">{status === 'unavailable' ? 'Recent reviews are temporarily unavailable.' : cursor?'No more reviews on this page.':'No recent reviews to show.'}</p>}
    {(cursor || nextCursor || !reviews.length) && <nav className={styles.pageLinks} aria-label="Review pages">
      {cursor && <Link href="/reviews">Latest reviews</Link>}
      {nextCursor && <Link href={{pathname:'/reviews', query:{after:nextCursor}}}>Older reviews</Link>}
      {!reviews.length && <Link href="/guides">Browse guide listings</Link>}
    </nav>}
  </main>;
}
