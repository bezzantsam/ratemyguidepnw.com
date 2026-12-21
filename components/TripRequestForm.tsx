'use client';

// Trip request form, shown on a Guide Finder card whose owner switched on "Receive trip requests".
//
// Three steps, all in place: the details, a summary to review, then the result. Nothing leaves the browser until the
// visitor presses "Send to <guide>" on the summary; that press is the permission, and the request goes to that one
// guide only (POST /api/trip-requests). The guide's contact details never reach the browser: they reply by email.
import { useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { CitedCard, TripDraft } from '../lib/guide-finder/types';
import { EXPERIENCE, LIMITS, detailLines, parseTripRequest } from '../lib/trip-requests/core.mjs';

type Parsed =
  | { ok: true; value: { details: Record<string, unknown>; customer: { name: string; email: string } } }
  | { ok: false; error: string; field?: string };
const parse = (body: unknown): Parsed => parseTripRequest(body) as Parsed;
import styles from './TripRequestForm.module.css';

export interface TripRequestFormProps {
  card: CitedCard;
  /** Trip details the visitor already gave in the conversation. */
  draft?: TripDraft;
  /** Start with the form open (the visitor asked to book or contact this guide). */
  startOpen?: boolean;
  /** The saved conversation this request came from, when conversations are saved. */
  conversation?: string;
  endpoint?: string;
}

type Step = 'closed' | 'form' | 'review' | 'sending' | 'sent' | 'held';
const FIELD_LABEL: Record<string, string> = { dates: 'your dates', partySize: 'your group size', experience: 'your experience level', name: 'your name', email: 'a valid email address' };
const MESSAGE: Record<string, string> = {
  not_accepting: 'This guide is not taking trip requests right now. Use the links on the card to reach them directly.',
  rate_limited: 'That is the limit for trip requests today. Please try again tomorrow.',
  delivery_failed: 'Your request is saved but the email did not go out. Press Send again to retry.',
};
const FAILED = 'The request could not be sent. Check your connection and press Send again.';

export default function TripRequestForm({ card, draft, startOpen = false, conversation, endpoint = '/api/trip-requests' }: TripRequestFormProps) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const [step, setStep] = useState<Step>(startOpen ? 'form' : 'closed');
  const [values, setValues] = useState({
    dates: draft?.dates ?? '', partySize: draft?.partySize ? String(draft.partySize) : '', experience: draft?.experience ?? '',
    species: draft?.species ?? '', tripType: draft?.tripType ?? '', budget: '', notes: '', name: '', email: '', website: '',
  });
  const [error, setError] = useState<{ text: string; field?: string } | null>(null);
  const requestId = useRef('');
  const statusRef = useRef<HTMLDivElement | null>(null);
  if (!card.tripRequest) return null;
  const { listing, profilePath } = card.tripRequest;
  const set = (key: keyof typeof values) => (event: { target: { value: string } }) => setValues((all) => ({ ...all, [key]: event.target.value }));
  const body = () => ({
    requestId: requestId.current, listing, guideName: card.name, profilePath, consent: true as const,
    details: { dates: values.dates, partySize: Number.parseInt(values.partySize, 10), experience: values.experience, species: values.species, tripType: values.tripType, budget: values.budget, notes: values.notes },
    customer: { name: values.name, email: values.email }, ...(conversation ? { conversationId: conversation } : {}),
  });
  const focusStatus = () => requestAnimationFrame(() => statusRef.current?.focus());

  const review = (event: FormEvent) => {
    event.preventDefault();
    // A new summary is a new request; a retry of the same summary keeps its id, so it can never be delivered twice.
    requestId.current = crypto.randomUUID();
    const parsed = parse(body());
    if (!parsed.ok) {
      setError({ text: `Please add ${FIELD_LABEL[parsed.field ?? ''] ?? 'the missing details'}.`, ...(parsed.field ? { field: parsed.field } : {}) });
      return;
    }
    setError(null);
    setStep('review');
    focusStatus();
  };
  const send = async () => {
    setStep('sending');
    setError(null);
    try {
      const response = await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...body(), website: values.website }) });
      const reply = (await response.json().catch(() => ({}))) as { ok?: boolean; status?: string; error?: string };
      if (response.ok && reply.ok) { setStep(reply.status === 'held' ? 'held' : 'sent'); focusStatus(); return; }
      setError({ text: MESSAGE[reply.error ?? ''] ?? FAILED });
    } catch {
      setError({ text: FAILED });
    }
    setStep('review');
    focusStatus();
  };

  const parsedForSummary = step === 'review' || step === 'sending' ? parse(body()) : null;
  const id = (name: string) => `tr-${uid}-${name}`;
  const invalid = (name: string) => (error?.field === name ? { 'aria-invalid': true as const, 'aria-describedby': id('error') } : {});

  return (
    <div className={styles.wrap} data-trip-request={step}>
      {step === 'closed' && (
        <>
          <button type="button" className={styles.open} onClick={() => setStep('form')}>Request a trip with {card.name}</button>
          <p className={styles.note}>Free. You review everything before it is sent, and it goes to this guide only.</p>
        </>
      )}
      {step === 'form' && (
        <form onSubmit={review} noValidate aria-labelledby={id('title')}>
          <h4 id={id('title')} className={styles.title}>Request a trip with {card.name}</h4>
          <p className={styles.note}>Tell the guide what you have in mind. Nothing is sent until you review it and press Send.</p>
          <div className={styles.grid}>
            <div className={styles.field}>
              <label htmlFor={id('dates')}>Dates</label>
              <input id={id('dates')} value={values.dates} onChange={set('dates')} maxLength={LIMITS.dates} placeholder="July 12 to 14, or any weekend in August" required {...invalid('dates')} />
            </div>
            <div className={styles.field}>
              <label htmlFor={id('party')}>Group size</label>
              <input id={id('party')} value={values.partySize} onChange={set('partySize')} type="number" inputMode="numeric" min={1} max={LIMITS.party} required {...invalid('partySize')} />
            </div>
            <div className={`${styles.field} ${styles.wide}`}>
              <label htmlFor={id('experience')}>Experience</label>
              <select id={id('experience')} value={values.experience} onChange={set('experience')} required {...invalid('experience')}>
                <option value="">Choose one</option>
                {Object.entries(EXPERIENCE).map(([value, label]) => <option key={value} value={value}>{label as string}</option>)}
              </select>
            </div>
            <div className={styles.field}>
              <label htmlFor={id('species')}>Fishing for <span className={styles.hint}>(optional)</span></label>
              <input id={id('species')} value={values.species} onChange={set('species')} maxLength={LIMITS.species} />
            </div>
            <div className={styles.field}>
              <label htmlFor={id('type')}>Trip type <span className={styles.hint}>(optional)</span></label>
              <input id={id('type')} value={values.tripType} onChange={set('tripType')} maxLength={LIMITS.tripType} placeholder="Half day, full day, fly fishing" />
            </div>
            <div className={`${styles.field} ${styles.wide}`}>
              <label htmlFor={id('budget')}>Budget <span className={styles.hint}>(optional)</span></label>
              <input id={id('budget')} value={values.budget} onChange={set('budget')} maxLength={LIMITS.budget} />
            </div>
            <div className={`${styles.field} ${styles.wide}`}>
              <label htmlFor={id('notes')}>Anything else <span className={styles.hint}>(optional)</span></label>
              <textarea id={id('notes')} value={values.notes} onChange={set('notes')} maxLength={LIMITS.notes} rows={3} />
            </div>
            <div className={styles.field}>
              <label htmlFor={id('name')}>Your name</label>
              <input id={id('name')} value={values.name} onChange={set('name')} maxLength={LIMITS.name} autoComplete="name" required {...invalid('name')} />
            </div>
            <div className={styles.field}>
              <label htmlFor={id('email')}>Your email</label>
              <input id={id('email')} value={values.email} onChange={set('email')} type="email" inputMode="email" maxLength={LIMITS.email} autoComplete="email" required {...invalid('email')} />
            </div>
            <div className={styles.trap} aria-hidden="true">
              <label htmlFor={id('website')}>Website</label>
              <input id={id('website')} value={values.website} onChange={set('website')} tabIndex={-1} autoComplete="off" />
            </div>
          </div>
          {error && <p id={id('error')} className={styles.error} role="alert">{error.text}</p>}
          <div className={styles.actions}>
            <button type="submit" className={styles.send}>Review request</button>
            <button type="button" className={styles.secondary} onClick={() => { setStep('closed'); setError(null); }}>Cancel</button>
          </div>
        </form>
      )}
      {(step === 'review' || step === 'sending') && parsedForSummary?.ok && (
        <div ref={statusRef} tabIndex={-1} aria-labelledby={id('review')}>
          <h4 id={id('review')} className={styles.title}>Send this to {card.name}?</h4>
          <dl className={styles.summary}>
            {detailLines(parsedForSummary.value.details).map((item: { label: string; value: string }) => <div key={item.label} style={{ display: 'contents' }}><dt>{item.label}</dt><dd>{item.value}</dd></div>)}
            <div style={{ display: 'contents' }}><dt>Your name</dt><dd>{parsedForSummary.value.customer.name}</dd></div>
            <div style={{ display: 'contents' }}><dt>Your email</dt><dd>{parsedForSummary.value.customer.email}</dd></div>
          </dl>
          <p className={styles.note}>
            Pressing Send emails these details, with your name and email, to {card.name} and no one else. They reply to you by email.
            Rate Your Guide does not book trips or take payment. See the <a href="/privacy">privacy policy</a>.
          </p>
          {error && <p className={styles.error} role="alert">{error.text}</p>}
          <div className={styles.actions}>
            <button type="button" className={styles.send} onClick={send} disabled={step === 'sending'}>{step === 'sending' ? 'Sending…' : `Send to ${card.name}`}</button>
            <button type="button" className={styles.secondary} onClick={() => { setStep('form'); setError(null); }} disabled={step === 'sending'}>Edit</button>
          </div>
        </div>
      )}
      {(step === 'sent' || step === 'held') && (
        <div ref={statusRef} tabIndex={-1} role="status">
          <p className={styles.done}>{step === 'sent' ? `Sent to ${card.name}.` : `Saved for ${card.name}.`}</p>
          <p className={styles.note}>
            {step === 'sent'
              ? `They will reply to ${values.email} if they can take the trip. You arrange dates, price and payment with the guide directly.`
              : 'Email delivery is switched off on this test site, so the guide was not emailed.'}
          </p>
        </div>
      )}
    </div>
  );
}
