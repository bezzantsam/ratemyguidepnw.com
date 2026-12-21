'use client';
// Patch 54: the ask-anything answer, upgraded by the assistant when it is on. The server renders the deterministic answer
// (search mode: listings + review passages); with JavaScript running and the assistant available, the question is asked once
// through /api/guide-finder with the page as context, and the assistant's answer and the passages it cites replace it. If the
// assistant is not used (limit, error, search mode), the server's answer stays. Refs ([L2]) become the guide's name.
import { useEffect, useRef, useState } from 'react';
import type { CitedCard, ReviewQuote, StreamEvent } from '../lib/guide-finder/types';
import ReviewQuotes from './ReviewQuotes';
import styles from './AskAnswer.module.css';

export function withNames(text: string, cards: readonly CitedCard[]): string {
  return text.replace(/\s*\[(L\d{1,3})\]/gi, (whole, ref: string) => {
    const card = cards.find((candidate) => candidate.ref.toUpperCase() === ref.toUpperCase());
    return card ? ` (${card.name})` : '';
  }).replace(/\s+([.,;:])/g, '$1');
}

export default function AskAssistant({ question, path, text, quotes, note }: { question: string; path: string; text: string; quotes: readonly ReviewQuote[]; note?: string }) {
  const [state, setState] = useState<{ text: string; quotes: readonly ReviewQuote[]; assistant: boolean; pending: boolean }>({ text, quotes, assistant: false, pending: false });
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch('/api/guide-finder', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ question, history: [], context: { path } }), signal: controller.signal });
        if (!response.ok || !response.body) return;
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let assistant = false;
        let answer = '';
        let cards: CitedCard[] = [];
        let shown: ReviewQuote[] = [];
        const handle = (line: string): void => {
          if (!line.trim()) return;
          let event: StreamEvent;
          try { event = JSON.parse(line) as StreamEvent; } catch { return; }
          if (event.type === 'meta') { assistant = event.mode === 'assistant'; if (assistant) setState((now) => ({ ...now, pending: true })); }
          else if (!assistant) return;
          else if (event.type === 'text') { answer += event.delta; setState((now) => ({ ...now, text: withNames(answer, cards), assistant: true })); }
          else if (event.type === 'reset') { assistant = false; setState({ text, quotes, assistant: false, pending: false }); }
          else if (event.type === 'quotes') { shown = event.quotes; }
          else if (event.type === 'cards') { cards = event.cards; }
          else if (event.type === 'done') { setState({ text: withNames(answer, cards), quotes: shown, assistant: true, pending: false }); }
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
      } catch { /* the server's answer stays */ }
    })();
    return () => controller.abort();
  }, [question, path, text, quotes]);
  return (
    <>
      <p className={styles.text} aria-live="polite" aria-busy={state.pending}>{state.text}</p>
      <ReviewQuotes quotes={state.quotes} {...(note ? { note } : {})} />
      {state.assistant && <p className={styles.mode}>Answered by Guide Finder from the listings and published reviews shown on this site.</p>}
    </>
  );
}
