'use client';

import {useEffect, useRef, useState, type FormEvent} from 'react';
import {PUBLIC_ORIGIN} from '@/lib/canonical-share';
import {confirmationEndpoint, readProfileConfirmation, type ConfirmationListing, type ConfirmationSearch} from '@/lib/profile-confirmation-client';

type Session = {epoch: number; getAccessToken: (epoch: number) => Promise<string | null>};

function ConfirmationAction({listing, epoch, getAccessToken, onDenied}: Session & {
  listing: ConfirmationListing; onDenied: () => void;
}) {
  const [confirmed, setConfirmed] = useState<boolean | null>(null);
  const [phase, setPhase] = useState<'loading' | 'ready' | 'saving' | 'error'>('loading');
  const [message, setMessage] = useState('');
  const [refresh, setRefresh] = useState(0);
  const operation = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    operation.current = controller;
    setPhase('loading'); setMessage(''); setConfirmed(null);
    readProfileConfirmation(listing, controller.signal).then(value => {
      if (controller.signal.aborted) return;
      setConfirmed(value); setPhase('ready');
    }).catch(() => {
      if (controller.signal.aborted) return;
      setPhase('error'); setMessage('The current confirmation status could not be loaded.');
    }).finally(() => {if (operation.current === controller) operation.current = null;});
    return () => {operation.current?.abort(); operation.current = null;};
  }, [listing, refresh]);

  async function save() {
    if (phase !== 'ready' || confirmed === null || operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    const next = !confirmed;
    setPhase('saving'); setMessage('');
    try {
      const token = await getAccessToken(epoch);
      controller.signal.throwIfAborted();
      if (!token) {onDenied(); return;}
      const response = await fetch(confirmationEndpoint, {
        method:'POST', headers:{Authorization:'Bearer '+token, 'Content-Type':'application/json'},
        body:JSON.stringify({jurisdiction: listing.jurisdiction, sourceId: listing.sourceId, confirmed: next}),
        cache:'no-store', credentials:'omit', redirect:'error', signal:controller.signal,
      });
      controller.signal.throwIfAborted();
      if ([401,403].includes(response.status)) {onDenied(); return;}
      if (!response.ok || (await response.json())?.confirmed !== next) throw new Error('Unconfirmed save');
      controller.signal.throwIfAborted();
      setConfirmed(next); setPhase('ready');
      setMessage(next ? 'Confirmation saved.' : 'Confirmation removed.');
    } catch {
      if (controller.signal.aborted) return;
      setConfirmed(null); setPhase('error');
      setMessage('The change could not be confirmed. Check the current status before trying again.');
    } finally {
      if (operation.current === controller) operation.current = null;
    }
  }

  return <article className="card" aria-label="Selected profile">
    <h3><a href={listing.href} target="_blank" rel="noopener noreferrer">{listing.name}</a></h3>
    <p>{listing.business && <>{listing.business} · </>}{listing.jurisdiction} · {listing.sourceId}</p>
    <p role="status">{phase === 'loading' ? 'Checking confirmation…' : phase === 'saving' ? 'Saving confirmation…' :
      phase === 'ready' ? (confirmed ? 'Profile confirmed by Sam.' : 'No direct-contact confirmation on this profile.') : ''} {message}</p>
    {phase === 'error' ? <button type="button" onClick={() => setRefresh(value => value+1)}>Check current status</button> :
      <button type="button" disabled={phase !== 'ready'} onClick={save}>
        {confirmed ? 'Undo profile confirmation' : 'Confirm after direct contact'}
      </button>}
  </article>;
}

export default function ProfileConfirmationEditor({search, epoch, getAccessToken}: Session & {search: ConfirmationSearch}) {
  const [access, setAccess] = useState<'loading' | 'allowed' | 'denied' | 'error'>('loading');
  const [retry, setRetry] = useState(0);
  const [selected, setSelected] = useState('');
  const [lookupError, setLookupError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    async function checkAccess() {
      setAccess('loading');
      const token = await getAccessToken(epoch);
      controller.signal.throwIfAborted();
      if (!token) {setAccess('denied'); return;}
      const response = await fetch(confirmationEndpoint + '?capability=1', {
        headers:{Authorization:'Bearer '+token}, cache:'no-store', credentials:'omit', redirect:'error', signal:controller.signal,
      });
      controller.signal.throwIfAborted();
      if ([401,403].includes(response.status)) {setAccess('denied'); return;}
      if (!response.ok) throw new Error('Access check unavailable');
      const data = await response.json();
      if (typeof data?.canVerify !== 'boolean') throw new Error('Invalid access response');
      if (!controller.signal.aborted) setAccess(data.canVerify ? 'allowed' : 'denied');
    }
    checkAccess().catch(() => {if (!controller.signal.aborted) setAccess('error');});
    return () => controller.abort();
  }, [epoch, getAccessToken, retry]);
  if (access === 'loading' || access === 'denied') return null;
  if (access === 'error') return <p role="status">Profile confirmation access is temporarily unavailable.{' '}
    <button type="button" onClick={() => setRetry(value => value+1)}>Check access again</button></p>;

  function lookup(event: FormEvent<HTMLFormElement>) {
    const input = event.currentTarget.elements.namedItem('confirmGuide') as HTMLInputElement;
    const raw = input.value.trim();
    if (!raw.startsWith('/') && !raw.includes('://')) return;
    try {
      const url = new URL(raw, location.origin);
      if (![location.origin, PUBLIC_ORIGIN, 'https://www.rateyourguide.com', 'https://ratemyguidepnw.vercel.app'].includes(url.origin) ||
          url.username || url.password || !/^\/(guides|washington)\/[^/]+$/.test(url.pathname)) throw new Error('Not a guide URL');
      // Submit only the stable directory path, including when copied from filtered results.
      input.value = url.pathname;
    } catch {
      event.preventDefault(); setLookupError('Enter a Rate Your Guide profile URL, listing ID, guide name or business.');
    }
  }

  const listing = search.matches.find(item => item.href === selected);
  return <section className="section" id="guide-confirmation" aria-labelledby="guide-confirmation-title">
    <h2 id="guide-confirmation-title">Profile confirmations</h2>
    <p>Confirm a listing after direct contact with the guide. The public profile will show “Profile confirmed by Sam.”</p>
    <form className="launch-form" method="get" action="/admin#guide-confirmation" onSubmit={lookup}>
      <label>Guide, business, listing ID or profile URL
        <input type="search" name="confirmGuide" defaultValue={search.query} required maxLength={2000}
          onChange={() => setLookupError('')}/></label>
      <button>Find profile</button>
      {lookupError && <p role="alert">{lookupError}</p>}
    </form>
    {search.query && (search.matches.length ? <>
      <label>Matching profiles{' '}
        <select value={selected} onChange={event => setSelected(event.target.value)}>
          <option value="">Choose a listing</option>
          {search.matches.map(item => <option key={item.href} value={item.href}>{item.name}
            {item.business && ' · '+item.business} · {item.jurisdiction} · {item.sourceId}</option>)}
        </select>
      </label>
      {search.total > search.matches.length && <p>Showing {search.matches.length} matches. Enter a more specific name or a profile URL.</p>}
    </> : <p role="status">No matching profile. Check the spelling or paste the guide’s profile URL.</p>)}
    {listing && <ConfirmationAction key={listing.href} listing={listing} epoch={epoch}
      getAccessToken={getAccessToken} onDenied={() => setAccess('denied')}/>}
  </section>;
}
