'use client';

import {useCallback, useEffect, useRef, useState} from 'react';
import {client} from '@/components/AuthPanel';
import FoundingCaptainOffer, {FoundingCaptainBenefits} from './FoundingCaptainOffer';
import type {GuideSource} from '@/lib/launch-client';
import {publicLinks, readOwnerLinks, validBookingUrl, type OwnerLinks, type PremiumLinks} from '@/lib/premium-booking/model.mjs';

const bookingEndpoint = '/api/guide-premium/booking';
const changed = 'rmg-premium-booking-changed';

async function post(endpoint:string, body:object, signal:AbortSignal, token?:string) {
  return fetch(endpoint, {
    method:'POST', body:JSON.stringify(body), cache:'no-store', credentials:'same-origin', redirect:'error', signal,
    headers:{'Content-Type':'application/json', ...(token ? {Authorization:'Bearer ' + token} : {})}
  });
}

export function PublicBookingLink({jurisdiction, sourceId}:GuideSource) {
  const [links, setLinks] = useState<PremiumLinks|null>(null);
  useEffect(() => {
    let pending:AbortController;
    function refresh() {
      pending?.abort();
      const request = pending = new AbortController();
      setLinks(null);
      void post(bookingEndpoint, {action:'public_links', jurisdiction, sourceId}, request.signal)
        .then(async response => response.ok ? publicLinks(await response.json()) : null)
        .then(found => { if (!request.signal.aborted) setLinks(found); })
        .catch(() => { if (!request.signal.aborted) setLinks(null); });
    }
    function onChange(event:Event) {
      const source = (event as CustomEvent<GuideSource>).detail;
      if (source?.jurisdiction === jurisdiction && source.sourceId === sourceId) refresh();
    }
    function onShow(event:PageTransitionEvent) { if (event.persisted) refresh(); }
    refresh();
    window.addEventListener(changed, onChange);
    window.addEventListener('pageshow', onShow);
    return () => {
      pending.abort();
      window.removeEventListener(changed, onChange);
      window.removeEventListener('pageshow', onShow);
    };
  }, [jurisdiction, sourceId]);
  if (!links?.bookingUrl && !links?.websiteUrl) return null;
  const href = bookingEndpoint + '?' + new URLSearchParams({jurisdiction, sourceId});
  return <div>
    {links.bookingUrl && <a className="button" href={href} rel="sponsored nofollow noreferrer">Book a trip</a>}
    {links.websiteUrl && <a href={href + '&destination=website'} rel="sponsored nofollow noreferrer"
      style={{display:'inline-block', padding:'12px 0', textDecoration:'underline'}}>Guide website</a>}
  </div>;
}

function billingDestination(value:unknown, action:'checkout'|'portal'):string|null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    if (url.origin !== (action === 'checkout' ? 'https://checkout.stripe.com' : 'https://billing.stripe.com') ||
        url.username || url.password) return null;
    return url.href;
  } catch { return null; }
}

const statusRetryDelays = [1500, 3000, 6000, 12000];

type CheckoutReturn = ''|'return'|'cancelled';

type LinkKind = 'booking'|'website';
type OwnerAction = 'get_links'|'save_link'|'checkout'|'portal';

function LinkEditor({kind, saved, busy, save}:{kind:LinkKind;saved:string|null;busy:boolean;save:(url:string|null)=>void}) {
  const [draft, setDraft] = useState(saved ?? '');
  const [invalid, setInvalid] = useState(false);
  const booking = kind === 'booking';
  return <form className="launch-form" onSubmit={event => {
    event.preventDefault();
    const url = draft.trim();
    if (!validBookingUrl(url)) { setInvalid(true); return; }
    save(url);
  }}>
    <label>{booking ? 'Booking page URL' : 'Guide website URL (optional)'}
      <input type="url" required maxLength={2048} autoComplete="off" placeholder="https://" value={draft}
        disabled={busy} onChange={event => { setDraft(event.target.value); setInvalid(false); }}/>
    </label>
    <p>{booking ? 'Visitors can use “Book a trip” to open this page while Premium is active.' :
      'Add your business homepage if it differs from your booking page.'}</p>
    <div className="launch-actions">
      <button disabled={busy || !draft.trim() || draft.trim() === saved}>{booking ? 'Save booking link' : 'Save website'}</button>
      {saved && <button type="button" disabled={busy} onClick={() => save(null)}>
        {booking ? 'Remove booking link' : 'Remove website'}</button>}
    </div>
    {invalid && <p role="status">Enter a public HTTPS address.</p>}
  </form>;
}

type PremiumControls = {checkoutEnabled:boolean;portalEnabled:boolean;repliesEnabled:boolean;searchEnabled:boolean};

export function PremiumBookingEditor({jurisdiction, sourceId, checkoutEnabled, portalEnabled,
  repliesEnabled, searchEnabled}:GuideSource & PremiumControls) {
  const [owner, setOwner] = useState<OwnerLinks|null>(null);
  const [busy, setBusy] = useState(true);
  const [hidden, setHidden] = useState(false);
  const [message, setMessage] = useState('');
  const [checkoutReturn, setCheckoutReturn] = useState<CheckoutReturn>('');
  const [checks, setChecks] = useState(0);
  const section = useRef<HTMLElement>(null);
  const positioned = useRef(false);
  const pending = useRef<AbortController|null>(null);

  const run = useCallback(async (action:OwnerAction, change?:{kind:LinkKind;url:string|null}) => {
    pending.current?.abort();
    const request = new AbortController();
    pending.current = request;
    setBusy(true);
    setMessage('');
    try {
      const token = (await client?.auth.getSession())?.data.session?.access_token;
      if (!token) { if (!request.signal.aborted) setHidden(true); return; }
      const billing = action === 'checkout' || action === 'portal';
      const response = await post(billing ? '/api/guide-premium/billing' : bookingEndpoint,
        {action, jurisdiction, sourceId, ...change}, request.signal, token);
      if (request.signal.aborted) return;
      if (response.status === 401 || (response.status === 403 && action === 'get_links')) {
        setOwner(null); setHidden(true);
        window.dispatchEvent(new CustomEvent(changed, {detail:{jurisdiction, sourceId}}));
        return;
      }
      if (response.status === 400 && action === 'save_link') {
        setMessage('Enter a public HTTPS address.'); return;
      }
      if (!response.ok) throw new Error();
      const result = await response.json();
      if (request.signal.aborted) return;
      if (action === 'checkout' || action === 'portal') {
        const url = billingDestination(result?.url, action);
        if (!url) throw new Error();
        window.location.assign(url);
        return;
      }
      const next = readOwnerLinks(result);
      if (!next) throw new Error();
      setOwner(next);
      if (change) {
        const label = change.kind === 'booking' ? 'Booking link' : 'Website';
        setMessage(label + (change.url ? ' saved.' : ' removed.'));
      }
      window.dispatchEvent(new CustomEvent(changed, {detail:{jurisdiction, sourceId}}));
    } catch {
      if (request.signal.aborted) return;
      setOwner(null);
      setMessage(action === 'checkout' || action === 'portal' ?
        'Billing couldn’t open. Check your subscription status to try again.' :
        'We couldn’t confirm your Premium status. Check again before making changes.');
      window.dispatchEvent(new CustomEvent(changed, {detail:{jurisdiction, sourceId}}));
    } finally {
      if (!request.signal.aborted) setBusy(false);
    }
  }, [jurisdiction, sourceId]);
  useEffect(() => {
    const values = new URLSearchParams(window.location.search).getAll('premium');
    const value = values.length === 1 ? values[0] : undefined;
    setCheckoutReturn(value === 'return' || value === 'cancelled' ? value : '');
    setChecks(0);
    positioned.current = false;
    void run('get_links');
    const resume = (event:PageTransitionEvent) => { if (event.persisted) void run('get_links'); };
    window.addEventListener('pageshow', resume);
    return () => { pending.current?.abort(); window.removeEventListener('pageshow', resume); };
  }, [run]);
  useEffect(() => {
    if (!checkoutReturn || !section.current || positioned.current) return;
    positioned.current = true;
    section.current.scrollIntoView({block:'start'});
    const url = new URL(window.location.href);
    url.searchParams.delete('premium');
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
  }, [checkoutReturn, owner, message]);

  const confirming = checkoutReturn === 'return' && owner?.active === false;
  useEffect(() => {
    if (!confirming || hidden || busy || checks >= statusRetryDelays.length) return;
    const timer = window.setTimeout(() => {
      setChecks(previous => previous + 1);
      void run('get_links');
    }, statusRetryDelays[checks]);
    return () => window.clearTimeout(timer);
  }, [confirming, hidden, busy, checks, run]);

  if (hidden || (!owner && !message)) return null;
  const canUpgrade = checkoutEnabled && owner?.checkoutAvailable && !owner.active && !confirming;
  return <section ref={section} id="guide-premium" className="section card launch-controls" aria-label="Guide Premium">
    <h2>Guide Premium</h2>
    {owner && <p role="status">{owner.active ? 'Your Premium subscription is active.'
      : checkoutReturn === 'cancelled' ? 'Checkout cancelled. You can come back anytime.'
      : confirming ? (checks < statusRetryDelays.length || busy ? 'Confirming your Premium subscription…'
        : 'Activation is still pending. Use “Check subscription status” in a moment.')
      : 'Premium is inactive for this listing.'}</p>}
    {owner?.active && <>
      <LinkEditor key={'booking:'+owner.bookingUrl} kind="booking" busy={busy} saved={owner.bookingUrl}
        save={url => void run('save_link', {kind:'booking', url})}/>
      <LinkEditor key={'website:'+owner.websiteUrl} kind="website" busy={busy} saved={owner.websiteUrl}
        save={url => void run('save_link', {kind:'website', url})}/>
    </>}
    {canUpgrade && <div>
      <FoundingCaptainOffer/>
      <FoundingCaptainBenefits repliesEnabled={repliesEnabled && owner.repliesEnabled} searchEnabled={searchEnabled && owner.searchEnabled}/>
    </div>}
    <div className="launch-actions">
      {canUpgrade &&
        <button type="button" disabled={busy} onClick={() => void run('checkout')}>Start Premium checkout</button>}
      {portalEnabled && owner?.canManageBilling &&
        <button type="button" disabled={busy} onClick={() => void run('portal')}>Manage billing</button>}
      <button type="button" disabled={busy} onClick={() => void run('get_links')}>Check subscription status</button>
    </div>
    {message && <p role="status">{message}</p>}
  </section>;
}
