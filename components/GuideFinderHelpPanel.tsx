'use client';

// Patch 53: the help bot's panel, loaded only when the "Ask" button is first clicked (GuideFinderLauncher).
//
// It is a compact chat on top of the Guide Finder API: the same POST /api/guide-finder, the same request shape
// ({ question, history }) plus the page it was asked on ({ context: { path } }), so the same limits, budgets, output
// guard and grounded cards apply. Answers about the site itself come back as site facts (the site's own wording).
//
// A modal dialog: focus moves into it, Tab stays inside it, Escape and the close button close it, and the launcher
// takes focus back. Full-screen sheet on phones (640 px and narrower), a 380 x 560 card above the button otherwise.
// The conversation lives in React state only, like the Guide Finder panel: gone when the panel closes.
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { FormEvent, KeyboardEvent } from 'react';
import type { CitedCard, FinderLink, FinderMode, FollowupChip, ReviewQuote, SiteFactCard, StreamEvent } from '../lib/guide-finder/types';
import { MAX_QUESTION_CHARS, SPECIES_FOOTNOTE } from '../lib/guide-finder/types';
import { Card, renderAnswer, resultSummary } from './GuideFinder';
import type { TripOffer } from './GuideFinder';
import GuideFinderSiteFacts from './GuideFinderSiteFacts';
import ReviewQuotes from './ReviewQuotes';
import styles from './GuideFinderHelpPanel.module.css';

interface Turn {
  id: number;
  question: string;
  answer: string;
  cards: CitedCard[];
  total: number;
  facts: SiteFactCard[];
  /** Patch 54: exact passages of published angler reviews. */
  quotes?: ReviewQuote[];
  quotesNote?: string;
  links: FinderLink[];
  followups: FollowupChip[];
  speciesShown: boolean;
  mode: FinderMode;
  notice?: string;
  /** Cards that take trip requests, and the trip details already given in the conversation. */
  trip?: TripOffer;
  pending: boolean;
  error?: string;
}

function emptyTurn(id: number, question: string): Turn {
  return { id, question, answer: '', cards: [], total: 0, facts: [], links: [], followups: [], speciesShown: false, mode: 'search', pending: true };
}

export const HELP_PANEL_ID = 'gf-help-panel';
export const HELP_TITLE = 'Ask Rate Your Guide';
export const HELP_INTRO = 'Ask about the fishing guides and charters listed here, or about the site itself: rating a guide, claiming a listing, plans and privacy.';
export const HELP_NOTE = 'Answers come only from what Rate Your Guide publishes. It cannot check prices, dates or licences, and it cannot book a guide for you. A trip request is sent only when you press Send on it yourself.';
const FAILED = 'The assistant could not answer just now. Try again in a moment.';
const TOO_MANY = 'Too many questions in a short time. Give it a minute and try again.';
const KEPT_TURNS = 8;

/** The request body: the Guide Finder shape, plus the page the visitor is on. The server works out the state or guide from the path. */
export function helpRequestBody(question: string, history: readonly { role: string; text: string }[], path: string, conversation?: string) {
  return { question, history, context: { path }, ...(conversation ? { conversation } : {}) };
}

// First path segments that are site pages, not a state or a profile.
const SITE_PAGES = new Set(['about', 'privacy', 'terms', 'for-guides', 'states', 'search', 'saved', 'reviews', 'explore', 'claim', 'listings', 'suggest-guide', 'website-checkout', 'write-review', 'intel', 'waterways']);

/** Starting questions for the page: about this listing on a profile, about this state on a state page, about the site elsewhere. */
export function suggestionsFor(path: string): string[] {
  const [first, second, third] = path.split('/').filter(Boolean);
  const site = !first || SITE_PAGES.has(first);
  if (!site && second && !third) return ['What does this listing publish?', 'Find other guides here', 'How do I rate a guide?'];
  if (!site && !second) return ['Which guides are listed here?', 'How do I rate a guide?', 'How do I claim my listing?'];
  return ['How do I rate a guide?', 'How do I claim my listing?', 'What do website plans cost?'];
}

/** Where Tab goes at the edges of the dialog: wrap around, or undefined to let the browser move focus. */
export function nextFocus<T>(items: readonly T[], active: T | null, back: boolean): T | undefined {
  if (items.length === 0) return undefined;
  const at = active === null ? -1 : items.indexOf(active);
  if (back) return at <= 0 ? items[items.length - 1] : undefined;
  return at === -1 || at === items.length - 1 ? items[0] : undefined;
}

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),textarea:not([disabled]),select:not([disabled]),[tabindex]:not([tabindex="-1"])';

export interface GuideFinderHelpPanelProps {
  /** The page the panel was opened on (sent as context). */
  path: string;
  onClose: () => void;
  endpoint?: string;
  /** Words typed in a search box before "Ask AI" was pressed: asked straight away, or put in the box when too short to ask. */
  first?: string;
}

export default function GuideFinderHelpPanel({ path, onClose, endpoint = '/api/guide-finder', first = '' }: GuideFinderHelpPanelProps) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const titleId = `gf-help-${uid}-title`;
  const introId = `gf-help-${uid}-intro`;
  const inputId = `gf-help-${uid}-q`;
  const anchor = (turnId: number, ref: string): string => `gf-help-${uid}-${turnId}-${ref}`;
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const abort = useRef<AbortController | null>(null);
  // The id the server saves this conversation under (when it saves conversations); sent back with each question.
  const conversation = useRef<string | undefined>(undefined);
  const nextId = useRef(1);
  const [question, setQuestion] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);

  // Focus moves into the dialog; on a phone the page behind the sheet stops scrolling. Both are undone on close.
  useEffect(() => {
    const panel = dialog.current;
    panel?.showModal();
    input.current?.focus();
    const root = document.documentElement;
    const before = root.style.overflow;
    if (window.matchMedia('(max-width: 640px)').matches) root.style.overflow = 'hidden';
    return () => { panel?.close(); root.style.overflow = before; abort.current?.abort(); };
  }, []);

  // Position the new question once. Later chunks must not move the reader.
  const latestId = turns.at(-1)?.id;
  useEffect(() => {
    const box = log.current;
    const article = box?.lastElementChild;
    if (latestId && box && article) {
      box.scrollTop += article.getBoundingClientRect().top - box.getBoundingClientRect().top;
    }
  }, [latestId]);

  const update = useCallback((id: number, change: (turn: Turn) => Turn) => {
    setTurns((all) => all.map((turn) => (turn.id === id ? change(turn) : turn)));
  }, []);

  const ask = useCallback(async (asked: string) => {
    const text = asked.trim();
    if (text.length < 2 || busy) return;
    const id = nextId.current++;
    // Only finished assistant answers go back as history, as plain text, like the Guide Finder panel.
    const history = turns
      .filter((turn) => !turn.pending && !turn.error && turn.answer)
      .slice(-3)
      .flatMap((turn) => [{ role: 'user', text: turn.question }, { role: 'assistant', text: turn.answer }]);
    // Suggestions disappear and Send becomes disabled when a turn starts.
    input.current?.focus();
    setTurns((all) => [...all, emptyTurn(id, text)].slice(-KEPT_TURNS));
    setQuestion('');
    setBusy(true);
    const controller = new AbortController();
    abort.current = controller;
    const fail = (message: string) => update(id, () => ({ ...emptyTurn(id, text), pending: false, error: message }));
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(helpRequestBody(text, history, path, conversation.current)),
        signal: controller.signal,
      });
      if (!response.ok || !response.body) { fail(response.status === 429 ? TOO_MANY : FAILED); return; }
      const reader = response.body.getReader();
      const decoder = new TextDecoder('utf-8', { fatal: true });
      let buffer = '';
      let hasText = false, hasCards = false, finished = false;
      const handle = (line: string) => {
        if (!line.trim()) return;
        if (finished) throw new Error('Unexpected event after done');
        const event = JSON.parse(line) as StreamEvent;
        if (event.type === 'meta') { const { mode, notice } = event; if (typeof event.conversation === 'string') conversation.current = event.conversation; update(id, (turn) => ({ ...turn, mode, ...(notice ? { notice } : {}) })); }
        else if (event.type === 'text') {
          const { delta } = event;
          if (typeof delta !== 'string') throw new Error('Invalid text');
          if (delta.trim()) hasText = true;
          update(id, (turn) => ({ ...turn, answer: turn.answer + delta }));
        }
        else if (event.type === 'reset') {
          hasText = hasCards = false;
          update(id, () => ({ ...emptyTurn(id, text), notice: event.notice }));
        }
        else if (event.type === 'site') {
          if (!Array.isArray(event.facts)) throw new Error('Invalid facts');
          const facts = event.facts.slice(0, 3);
          update(id, (turn) => ({ ...turn, facts }));
        }
        else if (event.type === 'quotes') {
          const { quotes, note } = event;
          if (!Array.isArray(quotes)) throw new Error('Invalid quotes');
          update(id, (turn) => ({ ...turn, quotes: quotes.slice(0, 6), ...(note ? { quotesNote: note } : {}) }));
        }
        else if (event.type === 'cards') {
          const { cards, total, links, speciesShown } = event;
          if (!Array.isArray(cards) || !Array.isArray(links) || !Number.isSafeInteger(total) || total < 0) throw new Error('Invalid results');
          hasCards = true; // An explicit empty list is a valid result.
          update(id, (turn) => ({ ...turn, cards: cards.slice(0, 5), total, links, speciesShown }));
        }
        else if (event.type === 'trip') {
          const { refs, draft, open } = event;
          if (!Array.isArray(refs) || typeof draft !== 'object' || draft === null) throw new Error('Invalid trip offer');
          update(id, (turn) => ({ ...turn, trip: { refs, draft, open: open === true } }));
        }
        else if (event.type === 'extras') {
          if (!Array.isArray(event.followups)) throw new Error('Invalid followups');
          const followups = event.followups.slice(0, 3);
          update(id, (turn) => ({ ...turn, followups }));
        }
        else if (event.type === 'done') finished = true;
      };
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        lines.forEach(handle);
      }
      handle(buffer + decoder.decode());
      if (!finished || !hasText || !hasCards) { fail(FAILED); return; }
      update(id, (turn) => ({ ...turn, pending: false }));
    } catch {
      if (!controller.signal.aborted) { controller.abort(); fail(FAILED); }
    } finally {
      setBusy(false);
    }
  }, [busy, endpoint, path, turns, update]);

  // Opened from a search box: ask what was typed there, once. The timer is cleared if the panel goes away first.
  const askFirst = useRef(ask);
  askFirst.current = ask;
  useEffect(() => {
    const words = first.trim();
    if (!words) return;
    const timer = setTimeout(() => { if (words.length >= 2) void askFirst.current(words); else setQuestion(words); }, 0);
    return () => clearTimeout(timer);
  }, [first]);


  const onSubmit = (event: FormEvent<HTMLFormElement>) => { event.preventDefault(); void ask(question); };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === 'Escape') { event.stopPropagation(); onClose(); return; }
    if (event.key !== 'Tab' || !dialog.current) return;
    const items = [...dialog.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((node) => node.offsetParent !== null || node === document.activeElement);
    const target = nextFocus(items, document.activeElement as HTMLElement | null, event.shiftKey);
    if (target) { event.preventDefault(); target.focus(); }
  };

  const latest = turns[turns.length - 1];
  return (
    <dialog ref={dialog} onCancel={(event) => { event.preventDefault(); onClose(); }} id={HELP_PANEL_ID} className={styles.panel} role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={introId} onKeyDown={onKeyDown}>
      <header className={styles.header}>
        <h2 id={titleId} className={styles.title}>{HELP_TITLE}</h2>
        <button type="button" className={styles.close} aria-label="Close" onClick={onClose}>
          <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" width="20" height="20"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
        </button>
      </header>
      <div ref={log} className={styles.log}>
        <p id={introId} className={styles.intro}>{HELP_INTRO}</p>
        {turns.length === 0 && (
          <div className={styles.chips} role="group" aria-label="Suggested questions">
            {suggestionsFor(path).map((suggestion) => <button key={suggestion} type="button" className={styles.chip} onClick={() => void ask(suggestion)}>{suggestion}</button>)}
          </div>
        )}
        {turns.map((turn, position) => (
          <article key={turn.id} className={styles.turn} aria-label={`Answer to ${turn.question}`}>
            <p className={styles.asked}><span className={styles.srOnly}>You asked: </span>{turn.question}</p>
            {turn.notice && <p className={styles.notice}>{turn.notice}</p>}
            {turn.error ? <p className={styles.error} role="alert">{turn.error}</p> : (
              <p className={styles.answer} {...(position === turns.length - 1 ? { 'aria-live': 'polite' as const, 'aria-busy': turn.pending } : {})}>
                {renderAnswer(turn.answer, turn.cards, (ref) => anchor(turn.id, ref))}
                {turn.pending && !turn.answer && <span className={styles.typing}>Thinking…</span>}
              </p>
            )}
            {turn.facts.length > 0 && <GuideFinderSiteFacts facts={turn.facts} />}
            {((turn.quotes?.length ?? 0) > 0 || turn.quotesNote) && <ReviewQuotes quotes={turn.quotes ?? []} {...(turn.quotesNote ? { note: turn.quotesNote } : {})} />}
            {turn.cards.length > 0 && <ol className={styles.cards}>{turn.cards.map((card) => <Card key={card.key} card={card} id={anchor(turn.id, card.ref)} {...(turn.trip ? { trip: turn.trip } : {})} {...(conversation.current ? { conversation: conversation.current } : {})} />)}</ol>}
            {turn.cards.length > 0 && turn.speciesShown && <p className={styles.footnote}>{SPECIES_FOOTNOTE}</p>}
            {!turn.pending && turn.links.length > 0 && <ul className={styles.links}>{turn.links.slice(0, 3).map((link) => <li key={link.href}><a href={link.href}>{link.label}</a></li>)}</ul>}
            {!turn.pending && position === turns.length - 1 && turn.followups.length > 0 && (
              <div className={styles.chips} role="group" aria-label="Ask next">
                {turn.followups.map((chip) => <button key={chip.question} type="button" className={styles.chip} onClick={() => void ask(chip.question)}>{chip.label}</button>)}
              </div>
            )}
          </article>
        ))}
      </div>
      <p className={styles.srOnly} role="status" aria-live="polite" aria-atomic="true">{latest ? resultSummary(latest) : ''}</p>
      <form className={styles.form} onSubmit={onSubmit}>
        <label htmlFor={inputId} className={styles.label}>Your question</label>
        <div className={styles.row}>
          <input id={inputId} ref={input} className={styles.input} type="text" value={question} required minLength={2} maxLength={MAX_QUESTION_CHARS}
            autoComplete="off" enterKeyHint="send" placeholder="Steelhead guides near here?" onChange={(event) => setQuestion(event.target.value)} />
          <button type="submit" className={styles.send} disabled={busy}>{busy ? 'Wait…' : 'Send'}</button>
        </div>
      </form>
      <p className={styles.note}>{HELP_NOTE}</p>
    </dialog>
  );
}
