// Patch 53: the page a help-bot question was asked on. Imports nothing, so the launcher (which ships on every
// public page) can use it without pulling any server code into the browser bundle.
//
// The browser sends only the path it is on ({ context: { path } } in the POST body). The server works out the
// state or the guide from that path against its own records (context.ts); nothing else the browser could send
// is trusted, so a question can only be scoped to a page that exists.

/** No launcher on these paths: admin, API, the preview tool, and the Guide Finder page itself. */
export const HELP_HIDDEN_PREFIXES: readonly string[] = ['/admin', '/api', '/site-preview', '/guide-finder'];

export const helpHiddenOn = (path: string): boolean =>
  HELP_HIDDEN_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));

/** Sent on window by an "Ask AI" button beside a search box (detail: the words typed so far). The launcher cancels it when it opens the panel. */
export const ASK_EVENT = 'ryg-ask-open';

export const MAX_PATH_CHARS = 200;

/** A site path as the browser reports it, or undefined when it is not one (query, hash, odd characters, too long). */
export function cleanPagePath(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > MAX_PATH_CHARS || !/^\/[A-Za-z0-9._~%\-/]*$/.test(value) || value.includes('//') || value.includes('..')) return undefined;
  const trimmed = value.length > 1 ? value.replace(/\/+$/, '') : value;
  return trimmed || '/';
}
