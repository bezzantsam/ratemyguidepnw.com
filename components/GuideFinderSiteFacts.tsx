// Patch 53: answers about Rate Your Guide itself, in the site's own published wording (lib/guide-finder/site-knowledge.ts).
// Built on the server from the pages they quote; rendered as text, with the one internal link each fact carries.
import type { SiteFactCard } from '../lib/guide-finder/types';
import styles from './GuideFinderSiteFacts.module.css';

export default function GuideFinderSiteFacts({ facts, level = 'h3' }: { facts: readonly SiteFactCard[]; level?: 'h2' | 'h3' }) {
  const Title = level;
  return (
    <ul className={styles.facts} aria-label="From Rate Your Guide’s own pages">
      {facts.map((fact) => (
        <li key={fact.id} className={styles.fact}>
          <Title className={styles.title}>{fact.title}</Title>
          {fact.lines.map((line, position) => <p key={position} className={styles.line}>{line}</p>)}
          <a className={styles.link} href={fact.href}>{fact.linkLabel}</a>
        </li>
      ))}
    </ul>
  );
}
