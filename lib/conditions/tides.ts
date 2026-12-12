// Patch 55: the next high and low tides from NOAA CO-OPS predictions (product=predictions, interval=hilo, MLLW datum, feet).
// One request per station per local day: today and tomorrow (range=48 hours from local midnight, station local time), so the URL, and
// with it the cache entry, only changes at midnight; the "next" events are picked from it at render time.
import { getJson, isRecord, type HttpOptions } from './http';

export const COOPS_URL = 'https://api.tidesandcurrents.noaa.gov/api/prod/datagetter';
export const TIDES_SHOWN = 4;

/** `local` is the station's local wall time, "YYYY-MM-DD HH:mm". */
export type TideEvent = Readonly<{ type: 'high' | 'low'; local: string; feet: number }>;

const STATION = /^\d{7}$/;
const LOCAL = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/;

/** Wall-clock "YYYY-MM-DD HH:mm" of an instant in an IANA zone. */
export function localStamp(instant: number, tz: string): string {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(instant)).map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
}

export function parseTides(json: unknown): TideEvent[] {
  const list = isRecord(json) && Array.isArray(json.predictions) ? json.predictions : [];
  return list.flatMap((p): TideEvent[] => {
    if (!isRecord(p) || typeof p.t !== 'string' || !LOCAL.test(p.t) || (p.type !== 'H' && p.type !== 'L')) return [];
    const feet = Number(p.v);
    return Number.isFinite(feet) ? [{ type: p.type === 'H' ? 'high' : 'low', local: p.t, feet }] : [];
  }).sort((a, b) => a.local.localeCompare(b.local));
}

/** The events at or after `now` (station local time), at most `count`, within the next 24 hours. */
export function nextTides(events: readonly TideEvent[], now: number, tz: string, count = TIDES_SHOWN): TideEvent[] {
  const from = localStamp(now, tz), until = localStamp(now + 24 * 3600_000, tz);
  return events.filter((e) => e.local >= from && e.local <= until).slice(0, count);
}

export const tidesUrl = (station: string, localDay: string) =>
  `${COOPS_URL}?product=predictions&application=RateYourGuide&datum=MLLW&interval=hilo&units=english&time_zone=lst_ldt&format=json&station=${station}&begin_date=${localDay}&range=48`;

export async function getTides(station: string, tz: string, options: HttpOptions & { now?: number } = {}): Promise<TideEvent[]> {
  if (!STATION.test(station)) return [];
  const now = options.now ?? Date.now();
  const day = localStamp(now, tz).slice(0, 10).replace(/-/g, '');
  return nextTides(parseTides(await getJson(tidesUrl(station, day), 'application/json', options)), now, tz);
}
