'use client';

// The "Ask AI" button to the right of a search box. A click opens the chat panel on the same page (the floating
// launcher listens for ASK_EVENT and takes the words already typed in the box as the first question). If nothing
// answers the event (script not loaded yet, or the launcher is not on this page) the button is an ordinary submit
// to /guide-finder?q=..., so it still works.
import { ASK_EVENT } from '../lib/guide-finder/page-context';

export default function AskBesideSearch({ className }: { className?: string }) {
  return (
    <button type="submit" formAction="/guide-finder" className={className} aria-haspopup="dialog" aria-label="Ask AI a question about fishing guides"
      onClick={(event) => {
        const box = event.currentTarget.form?.elements.namedItem('q');
        const detail = box instanceof HTMLInputElement ? box.value : '';
        if (!window.dispatchEvent(new CustomEvent(ASK_EVENT, { detail, cancelable: true }))) event.preventDefault();
      }}>
      <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" width="18" height="18"><path d="M4 5h16v11H9l-5 4z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" /></svg>
      <span>Ask AI</span>
    </button>
  );
}
