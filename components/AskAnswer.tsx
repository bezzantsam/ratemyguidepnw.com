// Patch 54: the answer to a plain-words question typed in the main search line, shown on /search above the guide cards.
// Server-rendered from the Guide Finder engine's deterministic answer (listings + exact review passages), so it works with no
// API key and no JavaScript. With the assistant available, AskAssistant asks it once in the browser and shows its answer instead.
// Patch 56: one plain line (no directory wording), a browse link when nothing was found, and the agency sources of a conditions answer.
import { conditionsGroups, conditionsQuestion, conditionsSources } from '../lib/conditions/ask';
import type { FinderResult } from '../lib/guide-finder/types';
import AskAssistant from './AskAssistant';
import ReviewQuotes from './ReviewQuotes';
import styles from './AskAnswer.module.css';

export default function AskAnswer({ result, assistant, path }: { result: FinderResult; assistant: boolean; path: string }) {
  const quotes = result.quotes ?? [];
  const groups = result.conditions ? conditionsGroups(result.conditions, conditionsQuestion(result.question)) : [];
  return (
    <section className={`${styles.answer} surface-glow-subtle`} aria-labelledby="ask-answer-heading" data-ask-answer="">
      <h2 id="ask-answer-heading" className={styles.heading}>Answer</h2>
      <p className={styles.asked}><span className={styles.askedLabel}>You asked</span>{result.question}</p>
      {groups.length > 0 ? (
        <ul className={styles.conditions} aria-label="Current conditions">
          {groups.map(({ label, text }) => <li key={label}><strong>{label}</strong> — {text}</li>)}
        </ul>
      ) : assistant
        ? <AskAssistant question={result.question} path={path} text={result.text} quotes={quotes} {...(result.quotesNote ? { note: result.quotesNote } : {})} />
        : <><p className={styles.text}>{result.text}</p><ReviewQuotes quotes={quotes} {...(result.quotesNote ? { note: result.quotesNote } : {})} /></>}
      {result.operatorMatched && <ul aria-label="Guide website evidence">{result.links.map(link=><li key={link.href + link.label}><a href={link.href} rel="noreferrer">{link.label}</a></li>)}</ul>}
      {result.fisheryMatched && <ul aria-label="Agency sources and regulations">{result.links.map((link) => <li key={link.href + link.label}><a href={link.href} rel="noreferrer">{link.label}</a></li>)}</ul>}
      {/* Patch 56: nothing found at all -> where to browse instead. */}
      {result.browse && <p className={styles.browse}><a href={result.browse.href}>{result.browse.label}</a></p>}
      {/* Patch 56: a conditions answer names each agency and time in its text; these are the pages the numbers come from. */}
      {result.conditions && (
        <p className={styles.sources} data-conditions-sources="">
          Sources: {conditionsSources(result.conditions).map((link, i) => <span key={link.href}>{i > 0 ? ' · ' : ''}<a href={link.href} rel="noreferrer">{link.label}</a></span>)}.{result.conditions.rivers.length > 0 ? ' River readings are provisional.' : ''}{result.conditions.tides.length > 0 ? ' Tides are predictions.' : ''}
        </p>
      )}
      {groups.length > 0 && result.total > 0 && result.conditions && (
        <p className={styles.text}>Guides for {result.conditions.place.kind === 'water' ? 'the ' : ''}{result.conditions.place.label}:</p>
      )}
    </section>
  );
}
