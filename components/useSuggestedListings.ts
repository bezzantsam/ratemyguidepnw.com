'use client';

import {useEffect, useState} from 'react';
import type {DirectoryEntry} from '@/lib/directory';

type PublicListing = {id:string; name:string; state:'OR'|'WA'; area:string|null};
const empty: DirectoryEntry[] = [];

export default function useSuggestedListings(enabled: boolean) {
  const [listings, setListings] = useState<DirectoryEntry[]>(empty);
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let pending: AbortController | undefined;
    async function refresh() {
      pending?.abort();
      const controller = new AbortController();
      pending = controller;
      try {
        const entries: DirectoryEntry[] = [];
        let cursor: string | null = null;
        do {
          const res = await fetch('/api/listing-suggestions' + (cursor ? '?after='+encodeURIComponent(cursor) : ''), {
            credentials:'omit', cache:'no-store', signal:controller.signal,
          });
          if (!res.ok) throw new Error();
          const page:{items:PublicListing[]; nextCursor:string|null} = await res.json();
          if (!Array.isArray(page.items) || page.items.length > 100 ||
              (page.nextCursor !== null && (typeof page.nextCursor !== 'string' || page.nextCursor <= (cursor ?? '') || page.nextCursor !== page.items.at(-1)?.id))) throw new Error();
          entries.push(...page.items.map((item): DirectoryEntry => ({
            id:'community-'+item.id, name:item.name, business:null, states:[item.state==='OR'?'Oregon':'Washington'],
            areas:item.area?[item.area]:[], advertisedWaters:[], searchAliases:[],
            href:'/listings/'+item.id, source:'Community suggestion', communityListing:true,
          })));
          cursor = page.nextCursor;
        } while(cursor);
        if (!controller.signal.aborted) { setListings(entries); setUnavailable(false); }
      } catch {
        if (!controller.signal.aborted) { setListings(empty); setUnavailable(true); }
      }
    }
    void refresh();
    window.addEventListener('focus', refresh);
    return () => { pending?.abort(); window.removeEventListener('focus', refresh); };
  }, [enabled]);
  return {listings:enabled?listings:empty, unavailable:enabled&&unavailable};
}
