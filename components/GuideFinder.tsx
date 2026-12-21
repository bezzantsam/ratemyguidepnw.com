'use client';

// Guide Finder panel.
//
// Works in three situations with the same markup:
//   - No JavaScript: the form is a plain GET to /guide-finder?q=..., which
//     renders this component on the server with the answer in `initial`.
//   - JavaScript, search mode: the form posts to /api/guide-finder and shows the
//     deterministic search result in place.
//   - JavaScript, assistant mode: the same request streams a short answer first.
//
// The conversation lives in React state only: it is gone on reload and is
// never written to localStorage, cookies or the server. Answer text is rendered
// as text (no HTML injection); links come only from the cards the server builds
// out of index rows.
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { FormEvent, MouseEvent, ReactNode } from 'react';
import type { CitedCard, FinderLink, FinderMode, FinderResult, FollowupChip, ReviewQuote, SiteFactCard, StreamEvent, TripDraft } from '../lib/guide-finder/types';
import { MAX_QUESTION_CHARS, SPECIES_FOOTNOTE, SPECIES_LINE_LABEL, WATER_LINE_LABEL } from '../lib/guide-finder/types';
import styles from './GuideFinder.module.css';
import GuideFinderSiteFacts from './GuideFinderSiteFacts';
import ReviewQuotes from './ReviewQuotes';
import TripRequestForm from './TripRequestForm';

interface Exchange {
  id: number;
  question: string;
  answer: string;
  cards: CitedCard[];
  total: number;
  links: FinderLink[];
  speciesShown: boolean;
  mode: FinderMode;
  notice?: string;
  /** The same question as a /search view, built by the site. */
  searchLink?: FinderLink;
  /** Questions to ask next; the site checked that each has results. */
  followups: FollowupChip[];
  /** Patch 53: the site's own wording for a question about the site. */
  facts?: SiteFactCard[];
  /** Patch 54: exact passages of published angler reviews, and why part of the question was not searched. */
  quotes?: ReviewQuote[];
  quotesNote?: string;
  /** Cards that take trip requests, and the trip details already given in the conversation. */
  trip?: TripOffer;
  pending: boolean;
  error?: string;
}

/** The server's `trip` event, as the panels keep it. */
export interface TripOffer { refs: string[]; draft: TripDraft; open: boolean }

export interface GuideFinderProps {
  /** Streaming endpoint used when JavaScript is available. */
  endpoint?: string;
  /** Where the form goes as a plain GET when JavaScript is not available. */
  action?: string;
  /** A finished answer rendered on the server (the /guide-finder page). */
  initial?: FinderResult;
  initialError?: string;
  /**
   * The assistant may answer (flag on, key present, within budget). The server-rendered `initial` answer is deterministic;
   * with this set and JavaScript running, the question is asked once through the streaming endpoint so the assistant's answer
   * replaces it. Without it nothing is requested: the server-rendered result stands.
   */
  autoRun?: boolean;
  /** "h2" (default) renders the panel's own heading; "none" when the page already has one. */
  headingLevel?: 'h2' | 'none';
}

const EXAMPLES = ['Tarpon near Islamorada', 'Walleye on Devils Lake', 'Offshore charters in Orange Beach', 'Fly fishing in Montana'] as const;
const NOTE = 'Guide Finder uses published listings, operator websites and angler reviews. Confirm current prices, availability and licensing requirements with the operator.';
const FAILED = 'Guide Finder could not answer just now.';
const TOO_MANY = 'Too many searches in a short time. Give it a minute and try again.';
const KEPT_EXCHANGES = 6;

/** What a screen reader hears when an answer has finished. */
export function resultSummary(exchange: Pick<Exchange, 'cards' | 'total' | 'question' | 'pending' | 'error'> & { facts?: readonly SiteFactCard[] }): string {
  if (exchange.pending) return `Searching for ${exchange.question}`;
  if (exchange.error) return exchange.error;
  const shown = exchange.cards.length;
  if (shown === 0 && exchange.facts?.length) return `Answer from Rate Your Guide’s own pages shown for ${exchange.question}.`;
  if (shown === 0) return `No listings shown for ${exchange.question}.`;
  const of = exchange.total > shown ? ` of ${exchange.total.toLocaleString('en-US')} matching` : '';
  return `${shown}${of} listing${shown === 1 && !of ? '' : 's'} shown for ${exchange.question}.`;
}

/** Turn [L2] refs into in-panel links to the matching card. Everything else stays plain text. */
export function renderAnswer(text: string, cards: readonly CitedCard[], anchor: (ref: string) => string): ReactNode[] {
  const known = new Set(cards.map((card) => card.ref));
  return text.split(/(\[L\d{1,6}\])/g).map((part, position) => {
    const ref = /^\[(L\d{1,6})\]$/.exec(part)?.[1];
    if (!ref) return <span key={position}>{part}</span>;
    if (!known.has(ref)) return null;
    return <a key={position} href={`#${anchor(ref)}`} className={styles.ref} aria-label={`Listing ${ref.slice(1)} below`}>{ref.slice(1)}</a>;
  });
}

export function Card({ card, id, trip, conversation }: { card: CitedCard; id: string; trip?: TripOffer; conversation?: string }) {
  return (
    <li id={id} className={styles.card}>
      <h3 className={styles.cardName}><a href={card.href}>{card.name}</a></h3>
      {card.business && <p className={styles.cardWhere}>{card.business}</p>}
      <p className={styles.cardWhere}><a href={card.region.href}>{card.region.title}</a>, {card.state}</p>
      {card.reasons && card.reasons.length > 0 && (
        <div className={styles.reasons}>
          <p className={styles.reasonsTitle}>Why this listing</p>
          <ul>{card.reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul>
        </div>
      )}
      <dl className={styles.facts}>
        {card.origin === 'directory' && <div><dt>Source</dt><dd>{card.originLabel}{card.directoryKind === 'charter-offering' ? ' (charter offering, no profile page)' : ''}</dd></div>}
        {card.rating && <div><dt>Published reviews</dt><dd>{card.rating.text}</dd></div>}
        {card.details?.map((line, position) => <div key={`detail-${position}`} data-unverified={line.unverified ? 'true' : undefined}><dt>{line.label}</dt><dd>{line.value}</dd></div>)}
        {card.vessel && <div><dt>Vessel</dt><dd>{card.vessel}</dd></div>}
        {card.locations.map((location, position) => (
          <div key={`${location.kind}-${position}`}>
            <dt>{location.label}{location.caveat ? ` (${location.caveat})` : ''}</dt>
            <dd>{location.value}</dd>
          </div>
        ))}
        {card.species && card.species.length > 0 && <div><dt>{SPECIES_LINE_LABEL}</dt><dd>{card.species.join(', ')}</dd></div>}
        {card.waterTypes && card.waterTypes.length > 0 && <div><dt>{WATER_LINE_LABEL}</dt><dd>{card.waterTypes.join(', ')}</dd></div>}
      </dl>
      {card.operatorEvidence && (
        <details className={styles.operatorEvidence}>
          <summary>Trip details from the operator</summary>
          <ul>{card.operatorEvidence.details.map((detail) => <li key={detail}>{detail}</li>)}</ul>
          <a href={card.operatorEvidence.url} rel="noreferrer">Operator website · checked {card.operatorEvidence.checked}</a>
        </details>
      )}
      <ul className={styles.cardLinks}>
        <li><a href={card.href}>{card.origin === 'directory' ? (card.directoryKind === 'charter-offering' ? 'See it in the guide directory' : 'Open the directory profile') : `See it on the ${card.state} page`}</a></li>
        {card.sources.map((source) => (
          <li key={source.url}>
            <a href={source.url} rel="noreferrer">{source.label}<span className={styles.srOnly}>: {card.name}</span></a>
          </li>
        ))}
      </ul>
      {card.tripRequest && (
        <TripRequestForm card={card} {...(trip?.draft ? { draft: trip.draft } : {})} startOpen={Boolean(trip?.open && trip.refs[0] === card.ref)} {...(conversation ? { conversation } : {})} />
      )}
    </li>
  );
}

function fromResult(result: FinderResult, id: number): Exchange {
  return {
    id, question: result.question, answer: result.text, cards: result.cards, total: result.total, links: result.links,
    speciesShown: result.speciesShown, mode: result.mode, pending: false, followups: result.followups ?? [],
    ...(result.searchLink ? { searchLink: result.searchLink } : {}), ...(result.notice ? { notice: result.notice } : {}),
    ...(result.facts?.length ? { facts: result.facts } : {}),
    ...(result.quotes?.length ? { quotes: result.quotes } : {}),
    ...(result.quotesNote ? { quotesNote: result.quotesNote } : {}),
    ...(result.trip ? { trip: result.trip } : {}),
  };
}

export default function GuideFinder({ endpoint = '/api/guide-finder', action = '/guide-finder', initial, initialError, autoRun = false, headingLevel = 'h2' }: GuideFinderProps) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const headingId = `gf-${uid}-heading`;
  const inputId = `gf-${uid}-q`;
  const noteId = `gf-${uid}-note`;
  const anchor = (exchangeId: number, ref: string): string => `gf-${uid}-${exchangeId}-${ref}`;

  const [question, setQuestion] = useState(initial?.question ?? '');
  const [exchanges, setExchanges] = useState<Exchange[]>(() => (
    initial ? [fromResult(initial, 0)]
      : initialError ? [{ id: 0, question: '', answer: '', cards: [], total: 0, links: [], speciesShown: false, mode: 'search', followups: [], pending: false, error: initialError }]
        : []
  ));
  const [busy, setBusy] = useState(false);
  const nextId = useRef(1);
  const abort = useRef<AbortController | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  // After an answer is started from a chip or the form, keyboard and screen-reader focus moves to the new question heading.
  const focusExchange = useRef<number | null>(null);
  const autoStarted = useRef(false);
  // The id the server saves this conversation under (when it saves conversations); sent back with each question.
  const conversation = useRef<string | undefined>(undefined);

  const update = useCallback((id: number, change: (exchange: Exchange) => Exchange) => {
    setExchanges((all) => all.map((exchange) => (exchange.id === id ? change(exchange) : exchange)));
  }, []);

  const run = useCallback(async (asked: string, options: { replace?: boolean; moveFocus?: boolean } = {}) => {
    if (asked.length < 2 || busy) return;
    const id = nextId.current++;
    if (options.moveFocus !== false) focusExchange.current = id;
    // Keep successful search answers as context too, including operator facts returned without a model.
    const history = exchanges
      .slice(options.replace ? 1 : 0)
      .filter((exchange) => !exchange.pending && !exchange.error && exchange.answer)
      .slice(0, 3)
      .reverse()
      .flatMap((exchange) => [{ role: 'user', text: exchange.question }, { role: 'assistant', text: exchange.answer }]);
    // Newest first, so the answer appears directly under the form.
    // A replacing run (the page's own question, asked again through the streaming endpoint) keeps the server-rendered cards on screen until the new ones arrive.
    const carried = options.replace ? exchanges[0] : undefined;
    const fresh: Exchange = {
      id, question: asked, answer: '', cards: carried?.cards ?? [], total: carried?.total ?? 0, links: carried?.links ?? [], speciesShown: carried?.speciesShown ?? false,
      mode: 'search', followups: [], pending: true,
    };
    setExchanges((all) => [fresh, ...(options.replace ? [] : all)].slice(0, KEPT_EXCHANGES));
    setBusy(true);
    const controller = new AbortController();
    abort.current = controller;
    const fail = (message: string) => update(id, (exchange) => ({ ...exchange, pending: false, error: message }));
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ question: asked, history, ...(conversation.current ? { conversation: conversation.current } : {}) }),
        signal: controller.signal,
      });
      if (!response.ok || !response.body) {
        fail(response.status === 429 ? TOO_MANY : FAILED);
        return;
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      const handle = (line: string) => {
        if (!line.trim()) return;
        let parsed: StreamEvent;
        try {
          parsed = JSON.parse(line) as StreamEvent;
        } catch {
          return;
        }
        if (parsed.type === 'meta') {
          const { mode, notice } = parsed;
          if (parsed.conversation) conversation.current = parsed.conversation;
          update(id, (exchange) => ({ ...exchange, mode, ...(notice ? { notice } : {}) }));
        } else if (parsed.type === 'text') {
          const { delta } = parsed;
          update(id, (exchange) => ({ ...exchange, answer: exchange.answer + delta }));
        } else if (parsed.type === 'reset') {
          const { notice } = parsed;
          update(id, (exchange) => { const { trip: _trip, ...rest } = exchange; return { ...rest, answer: '', cards: [], total: 0, links: [], followups: [], facts: [], quotes: [], mode: 'search', notice }; });
        } else if (parsed.type === 'site') {
          const { facts } = parsed;
          update(id, (exchange) => ({ ...exchange, facts: facts.slice(0, 3) }));
        } else if (parsed.type === 'quotes') {
          const { quotes, note } = parsed;
          update(id, (exchange) => ({ ...exchange, quotes: quotes.slice(0, 6), ...(note ? { quotesNote: note } : {}) }));
        } else if (parsed.type === 'cards') {
          const { cards, total, links, speciesShown } = parsed;
          update(id, (exchange) => ({ ...exchange, cards: cards.slice(0, 8), total, links, speciesShown }));
        } else if (parsed.type === 'trip') {
          const { refs, draft, open } = parsed;
          update(id, (exchange) => ({ ...exchange, trip: { refs, draft, open } }));
        } else if (parsed.type === 'extras') {
          const { searchLink, followups } = parsed;
          update(id, (exchange) => ({ ...exchange, followups, ...(searchLink ? { searchLink } : {}) }));
        } else if (parsed.type === 'done') {
          update(id, (exchange) => ({ ...exchange, pending: false }));
        }
      };
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        lines.forEach(handle);
      }
      handle(buffer);
      update(id, (exchange) => ({ ...exchange, pending: false }));
    } catch {
      if (!controller.signal.aborted) fail(FAILED);
    } finally {
      setBusy(false);
    }
  }, [busy, endpoint, exchanges, update]);

  // With JavaScript the form is answered in place; without it, the browser submits the GET form.
  const onSubmit = useCallback((event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void run(question.trim());
  }, [question, run]);

  const onExample = useCallback((event: MouseEvent<HTMLAnchorElement>, example: string) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    setQuestion(example);
    void run(example);
  }, [run]);

  // The page's own question, answered by the assistant when it is available (see autoRun). Once, even under React strict mode.
  useEffect(() => {
    if (!autoRun || autoStarted.current || !initial?.question) return;
    autoStarted.current = true;
    void run(initial.question, { replace: true, moveFocus: false });
  }, [autoRun, initial, run]);

  // Move focus to the heading of the newest question once it is on screen.
  useEffect(() => {
    const id = focusExchange.current;
    if (id === null || exchanges[0]?.id !== id) return;
    focusExchange.current = null;
    document.getElementById(`gf-${uid}-asked-${id}`)?.focus({ preventScroll: false });
  }, [exchanges, uid]);

  const clear = useCallback(() => {
    abort.current?.abort();
    setExchanges([]);
    setQuestion('');
    setBusy(false);
    inputRef.current?.focus();
  }, []);

  const latest = exchanges[0];
  const fallbackHref = (asked: string): string => `${action}?q=${encodeURIComponent(asked)}`;

  return (
    <section className={`${styles.panel} surface-glow`} {...(headingLevel === 'h2' ? { 'aria-labelledby': headingId } : { 'aria-label': 'Guide Finder' })}>
      {headingLevel === 'h2' && <h2 id={headingId} className={styles.heading}>Guide Finder</h2>}
      <form className={styles.form} action={action} method="get" role="search" onSubmit={onSubmit}>
        <label htmlFor={inputId} className={styles.label}>Where do you want to fish, and for what?</label>
        <div className={styles.row}>
          <input
            id={inputId}
            ref={inputRef}
            className={styles.input}
            name="q"
            type="search"
            value={question}
            required
            minLength={2}
            maxLength={MAX_QUESTION_CHARS}
            autoComplete="off"
            enterKeyHint="search"
            placeholder="Tarpon near Islamorada"
            aria-describedby={noteId}
            onChange={(event) => setQuestion(event.target.value)}
          />
          <button type="submit" className={styles.submit} disabled={busy}>{busy ? 'Searching…' : 'Find guides'}</button>
        </div>
      </form>
      <p className={styles.examples}>
        <span className={styles.examplesLabel}>Try:</span>{' '}
        {EXAMPLES.map((example) => (
          <a key={example} className={styles.example} href={fallbackHref(example)} rel="nofollow" onClick={(event) => onExample(event, example)}>{example}</a>
        ))}
      </p>

      {/* Result count, announced once per answer. Kept in the DOM while empty so the live region is registered. */}
      <p className={styles.status} role="status" aria-live="polite" aria-atomic="true">{latest ? resultSummary(latest) : ''}</p>

      <div className={styles.log}>
        {exchanges.map((exchange, position) => (
          <article key={exchange.id} className={styles.exchange} aria-label={exchange.question ? `Results for ${exchange.question}` : 'Result'}>
            {exchange.question && <p id={`gf-${uid}-asked-${exchange.id}`} className={styles.asked} tabIndex={-1}><span className={styles.askedLabel}>You asked</span> {exchange.question}</p>}
            {exchange.notice && <p className={styles.notice}>{exchange.notice}</p>}
            {exchange.error ? (
              <p className={styles.error} role="alert">
                {exchange.error}{' '}
                {exchange.question && exchange.error === FAILED && <><a href={fallbackHref(exchange.question)}>Open the search results page</a> or </>}
                <a href="/states">browse listings by state</a>.
              </p>
            ) : (
              // The newest answer is a live region: streamed text is read as it settles, not letter by letter (aria-busy).
              <p className={styles.answer} {...(position === 0 ? { 'aria-live': 'polite' as const, 'aria-busy': exchange.pending } : {})}>
                {renderAnswer(exchange.answer, exchange.cards, (ref) => anchor(exchange.id, ref))}
                {exchange.pending && <span className={styles.cursor} aria-hidden="true" />}
              </p>
            )}
            {exchange.facts && exchange.facts.length > 0 && <GuideFinderSiteFacts facts={exchange.facts} />}
            {((exchange.quotes?.length ?? 0) > 0 || exchange.quotesNote) && <ReviewQuotes quotes={exchange.quotes ?? []} {...(exchange.quotesNote ? { note: exchange.quotesNote } : {})} />}
            {exchange.cards.length > 0 && (
              <ol className={styles.cards}>
                {exchange.cards.map((card) => <Card key={card.key} card={card} id={anchor(exchange.id, card.ref)} {...(exchange.trip ? { trip: exchange.trip } : {})} {...(conversation.current ? { conversation: conversation.current } : {})} />)}
              </ol>
            )}
            {exchange.cards.length > 0 && exchange.speciesShown && <p className={styles.footnote}>{SPECIES_FOOTNOTE}</p>}
            {!exchange.pending && exchange.searchLink && (
              <p className={styles.searchLink}><a href={exchange.searchLink.href}>{exchange.searchLink.label}</a></p>
            )}
            {!exchange.pending && exchange.followups.length > 0 && (
              <div className={styles.chips} role="group" aria-label="Ask next">
                <span className={styles.chipsLabel}>Ask next</span>
                {exchange.followups.map((chip) => (
                  <a key={chip.question} className={styles.chip} href={fallbackHref(chip.question)} rel="nofollow" onClick={(event) => onExample(event, chip.question)}>{chip.label}</a>
                ))}
              </div>
            )}
            {!exchange.pending && exchange.links.length > 0 && (
              <ul className={styles.more}>
                {exchange.links.map((link) => <li key={link.href}><a href={link.href}>{link.label}</a></li>)}
              </ul>
            )}
          </article>
        ))}
      </div>

      <p id={noteId} className={styles.note}>{NOTE}</p>
      {exchanges.length > 0 && (
        <p className={styles.tools}>
          {/* A link, so it also works without JavaScript (it reloads the empty panel page). */}
          <a className={styles.clear} href={action} onClick={(event) => { event.preventDefault(); clear(); }}>Clear results</a>
        </p>
      )}
    </section>
  );
}
