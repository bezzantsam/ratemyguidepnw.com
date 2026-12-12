import Link from 'next/link';
import type {DockReview} from '@/lib/dock-talk';
import styles from './DockReviews.module.css';

const publicationDay = new Intl.DateTimeFormat('en-US', {
  month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/Los_Angeles',
});

export default function DockReviews({reviews, preview = false}: {reviews:DockReview[]; preview?:boolean}) {
  return <ul className={preview ? styles.preview : styles.full} aria-label="Recent angler reviews">
    {reviews.map(review => <li key={review.id}>
      <Link href={review.reviewPath} prefetch={false} className={preview ? styles.review : `${styles.review} surface-glow-subtle`}>
        <span className={styles.summary}>
          <span className={styles.stars} role="img" aria-label={review.score + ' out of 5 stars'}>
            <span aria-hidden="true">{'★'.repeat(review.score)}<span className={styles.unfilled}>{'☆'.repeat(5 - review.score)}</span></span>
          </span>
          <strong>{review.guideName}</strong>
          <span className={styles.view}><span className={styles.viewLabel}>View review </span><span aria-hidden="true">›</span></span>
        </span>
        {!preview && <span className={styles.context}>
          {review.jurisdiction === 'WA' ? 'Washington' : review.jurisdiction === 'US' ? review.stateName ?? 'United States' : 'Oregon'} · <time dateTime={review.publishedAt}>{publicationDay.format(new Date(review.publishedAt))}</time>
        </span>}
        {review.body && <q className={styles.body}>{review.body}</q>}
      </Link>
    </li>)}
  </ul>;
}
