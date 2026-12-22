'use client';

// Patch 53: the floating "Ask" button. This file is all that ships with a page: the panel (GuideFinderHelpPanel)
// is a separate chunk, fetched only on the first click. Rendered only when the server says the assistant is on
// (GuideFinderLauncherMount); hidden on /admin, /api, /site-preview and /guide-finder, and while it would sit on top
// of the home page's search box or anything marked data-help-avoid.
import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { ASK_EVENT, helpHiddenOn } from '../lib/guide-finder/page-context';
import styles from './GuideFinderLauncher.module.css';

export const loadHelpPanel = () => import('./GuideFinderHelpPanel');
const HelpPanel = lazy(loadHelpPanel);
const AVOID = '[data-help-avoid],.hero [role="search"],body > footer';

export default function GuideFinderLauncher({ hideOnHome = false }: { hideOnHome?: boolean }) {
  const path = usePathname() || '/';
  const [open, setOpen] = useState(false);
  const [covered, setCovered] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const opened = useRef(false);
  const from = useRef<HTMLElement | null>(null);
  const [first, setFirst] = useState('');
  const off = helpHiddenOn(path) || (hideOnHome && path === '/');

  // Focus goes back to the button when the panel closes.
  useEffect(() => {
    if (opened.current && !open) { (from.current ?? button.current)?.focus(); from.current = null; }
    opened.current = open;
  }, [open]);

  // An "Ask AI" button beside a search box opens the panel with the words typed there; cancelling tells it not to leave the page.
  useEffect(() => {
    if (off) return;
    const ask = (event: Event) => {
      event.preventDefault();
      from.current = document.activeElement as HTMLElement;
      setFirst((event as CustomEvent<string>).detail);
      setOpen(true);
    };
    addEventListener(ASK_EVENT, ask);
    return () => removeEventListener(ASK_EVENT, ask);
  }, [off]);

  useEffect(() => {
    let frame = 0;
    const check = () => {
      frame = 0;
      const own = button.current?.getBoundingClientRect();
      if (!own || !own.width) return;
      setCovered([...document.querySelectorAll(AVOID)].some((node) => {
        const box = node.getBoundingClientRect();
        return box.right > own.left && box.left < own.right && box.bottom > own.top && box.top < own.bottom;
      }));
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(check); };
    schedule();
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule);
    resize?.observe(document.body);
    addEventListener('scroll', schedule, { passive: true });
    addEventListener('resize', schedule);
    return () => { resize?.disconnect(); cancelAnimationFrame(frame); removeEventListener('scroll', schedule); removeEventListener('resize', schedule); };
  }, [path, open]);

  if (off) return null;
  return (
    <>
      <button ref={button} type="button" className={styles.launcher} hidden={open} data-covered={covered ? '' : undefined}
        aria-label="Ask a question about guides or Rate Your Guide" aria-haspopup="dialog" aria-expanded={open} onClick={() => { setFirst(''); setOpen(true); }}>
        <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" width="20" height="20"><path d="M4 5h16v11H9l-5 4z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" /></svg>
        <span>Ask</span>
      </button>
      {open && <Suspense fallback={null}><HelpPanel path={path} first={first} onClose={() => setOpen(false)} /></Suspense>}
    </>
  );
}
