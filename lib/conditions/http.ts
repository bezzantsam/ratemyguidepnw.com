// Patch 55: one JSON GET for the conditions clients. Never throws: a timeout, a network error, a non-2xx answer or a body that is not JSON
// all come back as null, so a source that is down only hides its part of the card. Responses go through Next's data cache
// (`next.revalidate`), so a page or the /api/conditions route asks each agency at most once per window, whatever the traffic.
// No keys, no cookies; the User-Agent names the site without any personal contact (api.weather.gov asks for an identifying agent).

export const USER_AGENT = 'RateYourGuide conditions (contact via site)';
/** Gauges and forecasts: 20 minutes. Tide predictions only change by the day, but the window is the same so one card shares one age. */
export const REVALIDATE_SECONDS = 1200;
export const TIMEOUT_MS = 5000;

export type FetchLike = (input: string, init?: RequestInit & { next?: { revalidate?: number } }) => Promise<Pick<Response, 'ok' | 'status' | 'json'>>;

export type HttpOptions = Readonly<{
  /** Injected in tests (recorded fixtures); the platform fetch otherwise. */
  fetchImpl?: FetchLike;
  timeoutMs?: number;
  revalidate?: number;
}>;

export async function getJson(url: string, accept: string, options: HttpOptions = {}): Promise<unknown | null> {
  const fetchImpl = options.fetchImpl ?? (globalThis.fetch as unknown as FetchLike | undefined);
  if (!fetchImpl) return null;
  try {
    const response = await fetchImpl(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: accept },
      signal: AbortSignal.timeout(options.timeoutMs ?? TIMEOUT_MS),
      next: { revalidate: options.revalidate ?? REVALIDATE_SECONDS },
    });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}

export const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
