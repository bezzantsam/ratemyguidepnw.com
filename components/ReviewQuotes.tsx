// Patch 54: exact passages of published angler reviews, each in quotation marks with the guide and a link to the whole review.
// Server-safe and client-safe (no hooks): used by the ask-anything answer on /search, the Guide Finder panels and a profile's
// "What anglers say". The text is built by the site from the review row (an exact substring), never by a model.
import type { ReviewQuote } from '../lib/guide-finder/types';
import styles from './ReviewQuotes.module.css';

export const QUOTES_FOOTNOTE = 'Quotes are the exact words of published angler reviews, each about one trip. Rate Your Guide does not verify them.';

export function QuoteText({ text, truncated }: { text: string; truncated?: boolean }) {
  return <q className={styles.text}>{text}{truncated ? '…' : ''}</q>;
}

export default function ReviewQuotes({ quotes, note, showGuide = true, label = 'From published angler reviews' }: { quotes: readonly ReviewQuote[]; note?: string; showGuide?: boolean; label?: string }) {
  if (quotes.length === 0 && !note) return null;
  return (
    <div data-review-quotes="">
      {quotes.length > 0 && (
        <ul className={styles.quotes} aria-label={label}>
          {quotes.map((quote) => (
            <li key={quote.reviewId} className={styles.quote}>
              <blockquote className={styles.block} cite={quote.reviewHref}><QuoteText text={quote.text} truncated={quote.truncated} /></blockquote>
              <p className={styles.by}>
                {`${quote.rating} of 5 stars`}
                {showGuide ? <> · review of <a href={quote.profileHref}>{quote.guideName}</a>{quote.state ? ` (${quote.state})` : ''}</> : null}
                {' · '}<a href={quote.reviewHref}>Read the full review</a>
              </p>
            </li>
          ))}
        </ul>
      )}
      {quotes.length > 0 && <p className={styles.note}>{QUOTES_FOOTNOTE}</p>}
      {note && <p className={styles.note} role="note">{note}</p>}
    </div>
  );
}
