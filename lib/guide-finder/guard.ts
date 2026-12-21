// Output guard. The model's prose is treated as untrusted too: before any of
// it reaches the browser, links, contact details and prices are removed,
// species claims are reduced to "lists X on its linked page", and citation refs
// that do not point at a retrieved card are dropped.
//
// Listing links are shown only on cards, which are built from index rows, so a
// URL in prose can never be legitimate. Listings publish no phone numbers,
// emails or prices, so those cannot be legitimate either.

interface Pattern { re: RegExp; replacement: string }

const PATTERNS: readonly Pattern[] = [
  { re: /\b(?:https?:\/\/|www\.)\S*/gi, replacement: '[link removed]' },
  // A site path to the search: the site adds the one link, built from the validated query (scoped.ts).
  { re: /(?<![\w.])\/search\?\S*/g, replacement: '[link removed]' },
  { re: /\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, replacement: '[contact removed]' },
  { re: /\b[a-z0-9][a-z0-9-]*\.(?:com|net|org|us|co|io|fish|biz|info)\b(?:\/\S*)?/gi, replacement: '[link removed]' },
  { re: /(?:\+?1[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]?\d{3}[\s.-]?\d{4}\b/g, replacement: '[contact removed]' },
  { re: /(?:US)?\$\s?\d[\d,]*(?:\.\d+)?|\b\d[\d,]*(?:\.\d+)?\s?(?:dollars|usd)\b/gi, replacement: '[price removed]' },
  // Review figures and review-quality wording are shown only on cards, from the published summary.
  // Prose may say that a card shows a summary; it may not restate, round or characterise it.
  { re: /\b[0-5](?:\.\d)?\s*(?:out\s+of\s+(?:5|five)|\/\s*5(?![\d.])|[\s-]?stars?\b)|\b(?:one|two|three|four|five)[\s-]stars?\b/gi, replacement: '[see the card]' },
  { re: /\b(?:highly|top|best|well|poorly|badly)[\s-]+(?:rated|reviewed)\b|\b(?:great|excellent|glowing|rave|stellar|outstanding|perfect|strong|good|bad|poor|mixed)\s+(?:reviews?|ratings?)\b/gi, replacement: '[see the card]' },
];

// Phrases that would turn "the linked page lists it" into a claim by Rate Your Guide.
const CLAIM = '(?:(?:is|are|was|were)\\s+)?(?:(?:a|an|the)\\s+)?(?:verified\\s+for|certified\\s+for|experts?\\s+(?:in|at|on)|speciali[sz](?:es?|ing|ed|ts?)\\s+(?:in|for)|(?:the\\s+)?best\\s+(?:for|at)|known\\s+for|famous\\s+for)';
const CLAIM_TRIGGER = new RegExp(`\\b${CLAIM}\\s+`, 'gi');
/** Longest vocabulary term is 42 characters; a claim phrase waits this long for its term to arrive. */
const CLAIM_LOOKAHEAD = 48;

export interface SpeciesClaimGuard { re: RegExp }

/**
 * Build the claim pattern from the index vocabulary (normalised terms, longest first).
 * "specialises in tarpon" -> "lists tarpon on its linked page".
 */
export function buildClaimGuard(terms: readonly string[]): SpeciesClaimGuard | undefined {
  const usable = terms.filter((term) => /^[a-z0-9 ]+$/.test(term) && term.length >= 3);
  if (usable.length === 0) return undefined;
  const alternatives = [...usable].sort((a, b) => b.length - a.length).map((term) => term.replace(/ /g, '[\\s-]+')).join('|');
  return { re: new RegExp(`\\b${CLAIM}\\s+((?:${alternatives})(?:e?s)?)(?![a-z0-9])`, 'gi') };
}

// A citation as models actually write it: "[L1]", "[ L1 ]", "[L 1]", "[L1, L3]", "(L2)", "【L4】".
// Every form is rewritten to the one form the panel links, "[L1]"; an id that was not retrieved is dropped.
const REF = /[\[(\u3010]\s*(L\s?\d{1,6}(?:\s*(?:,|;|&|and)\s*L\s?\d{1,6})*)\s*[\])\u3011]/gi;
const REF_ID = /L\s?(\d{1,6})/gi;
/** The start of a citation whose end has not arrived yet ("[ L", "[L1, "). */
const REF_OPEN = /[\[(\u3010]\s*(?:L\s?\d{0,6}(?:\s*(?:,|;|&|and)\s*L?\s?\d{0,6})*\s*)?$/i;
const refIds = (inner: string): string[] => [...inner.matchAll(REF_ID)].map((match) => `L${match[1]}`);
// Longest text that could still grow into a match once more characters arrive
// (a phone number split across deltas). URLs are handled by the open-token rule below.
const HOLD = 24;

export function scrub(text: string, isKnownRef: (ref: string) => boolean, claims?: SpeciesClaimGuard): string {
  let out = text;
  for (const { re, replacement } of PATTERNS) out = out.replace(re, replacement);
  if (claims) out = out.replace(claims.re, (_match, term: string) => `lists ${term} on its linked page`);
  return out.replace(REF, (_match, inner: string) => refIds(inner).filter((ref) => isKnownRef(ref)).map((ref) => `[${ref}]`).join(''));
}

/** Refs cited in the text, in order of first appearance. */
export function citedRefs(text: string): string[] {
  const seen = new Set<string>();
  for (const match of text.matchAll(REF)) for (const ref of refIds(match[1] ?? '')) seen.add(ref);
  return [...seen];
}

/**
 * Streaming wrapper around scrub(). It releases text only up to a point that
 * later characters cannot change: never inside the last HOLD characters, never
 * inside an unfinished whitespace-delimited token, and never past a claim
 * phrase whose species term may not have arrived yet.
 */
export class StreamGuard {
  private pending = '';
  private released = '';

  constructor(private readonly isKnownRef: (ref: string) => boolean, private readonly emit: (delta: string) => void, private readonly claims?: SpeciesClaimGuard) {}

  push(delta: string): void {
    this.pending += delta;
    const limit = this.pending.length - HOLD;
    if (limit <= 0) return;
    // Cut at the last whitespace at or before the limit so no token is split.
    let cut = -1;
    for (let at = limit; at >= 0; at -= 1) {
      if (/\s/.test(this.pending.charAt(at))) { cut = at + 1; break; }
    }
    // A match that contains whitespace (a spaced phone number, a claim phrase) may straddle the cut.
    // Anything that starts before the cut is complete within the held text, so move the cut to the match start.
    const straddling = [...PATTERNS.map((pattern) => pattern.re), REF, ...(this.claims ? [this.claims.re] : [])];
    for (const re of straddling) {
      for (const match of this.pending.matchAll(re)) {
        const start = match.index ?? 0;
        if (start < cut && start + match[0].length > cut) cut = start;
      }
    }
    if (this.claims) {
      // "specialises in " released before "tarpon" has arrived could no longer be rewritten: hold the phrase.
      for (const match of this.pending.matchAll(CLAIM_TRIGGER)) {
        const start = match.index ?? 0;
        if (start < cut && start + match[0].length + CLAIM_LOOKAHEAD > this.pending.length) cut = start;
      }
    }
    // A citation written with inner spaces ("[ L1 ]") must not be released in pieces: hold from its bracket.
    const open = REF_OPEN.exec(this.pending);
    if (open && open.index < cut && this.pending.length - open.index <= 40) cut = open.index;
    if (cut <= 0) return;
    this.release(this.pending.slice(0, cut));
    this.pending = this.pending.slice(cut);
  }

  /** Flush what is left. Call once when the model has finished. */
  end(): string {
    if (this.pending) this.release(this.pending);
    this.pending = '';
    return this.released;
  }

  /** Everything released so far, after scrubbing. */
  get text(): string { return this.released; }

  private release(chunk: string): void {
    const clean = scrub(chunk, this.isKnownRef, this.claims);
    if (!clean) return;
    this.released += clean;
    this.emit(clean);
  }
}
