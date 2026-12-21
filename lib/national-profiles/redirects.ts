// Retired national profile ids (patch 11). Read by middleware.ts so a permanent redirect answers with a real 301 status
// (next.config permanent redirects answer 308). Data: profile-redirects.json. An id with no keeper is not listed: it 404s.
import data from './profile-redirects.json';

export const PROFILE_REDIRECT_STATUS = 301;

type Entry = { from: string; to: string; status: number };

const table = new Map<string, string>((data.redirects as readonly Entry[]).map((entry) => [entry.from, entry.to]));

/** The path a retired profile URL moves to, or null when the path is not a redirected profile. Exact match, no query. */
export function profileRedirectTarget(pathname: string): string | null {
  return table.get(pathname) ?? null;
}
