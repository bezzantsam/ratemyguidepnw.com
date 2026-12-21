// Patch 55: "Conditions now" for one registry place: river gauges (USGS), next tides (NOAA CO-OPS), a short forecast (NWS) and the
// state's official regulation links. getConditionsForPlace never throws and never guesses: an unknown place is null, and each source
// that fails or answers nothing is simply absent (`available` is false when every source came back empty, and the card is not shown).
// Free public services only, no keys. Used by components/ConditionsNow.tsx and /api/conditions.
import type { HttpOptions } from './http';
import { getForecast, type ForecastPeriod } from './nws';
import { getTides, type TideEvent } from './tides';
import { getGaugeReadings } from './usgs';
import { forecastPageUrl, GAUGES, REGULATIONS, resolvePlace, TIDE_STATIONS, tideStationUrl, usgsPageUrl, type RegulationLink, type StateCode } from './waters';

export { resolvePlace, placeKeys } from './waters';

export type RiverNow = Readonly<{ site: string; name: string; url: string; cfs?: number; feet?: number; time: string }>;
export type TidesNow = Readonly<{ station: string; name: string; url: string; events: TideEvent[] }>;
export type ForecastNow = Readonly<{ label: string; url: string; updated?: string; periods: ForecastPeriod[] }>;

export type PlaceConditions = Readonly<{
  place: Readonly<{ key: string; label: string; state: StateCode; kind: 'state' | 'water' | 'coast' }>;
  tz: string;
  /** When this answer was put together (ISO). */
  generatedAt: string;
  available: boolean;
  rivers: RiverNow[];
  tides: TidesNow[];
  forecast?: ForecastNow;
  regulations: readonly RegulationLink[];
}>;

export type ConditionsOptions = HttpOptions & { now?: number };

export async function getConditionsForPlace(input: string, options: ConditionsOptions = {}): Promise<PlaceConditions | null> {
  const place = resolvePlace(input);
  if (!place) return null;
  const now = options.now ?? Date.now();
  const [readings, tideLists, forecast] = await Promise.all([
    getGaugeReadings(place.gauges, { ...options, now }).catch(() => []),
    Promise.all(place.tides.map((id) => getTides(id, TIDE_STATIONS[id]?.tz ?? place.tz, { ...options, now }).catch(() => []))),
    place.forecast ? getForecast(place.forecast.lat, place.forecast.lon, options).catch(() => undefined) : Promise.resolve(undefined),
  ]);
  const rivers = readings.flatMap((r): RiverNow[] => (GAUGES[r.site] ? [{ ...r, name: GAUGES[r.site].name, url: usgsPageUrl(r.site) }] : []));
  const tides = place.tides.flatMap((id, i): TidesNow[] => {
    const station = TIDE_STATIONS[id];
    return station && tideLists[i].length ? [{ station: id, name: station.name, url: tideStationUrl(id), events: tideLists[i] }] : [];
  });
  const forecastNow = place.forecast && forecast ? { label: place.forecast.label, url: forecastPageUrl(place.forecast), updated: forecast.updated, periods: forecast.periods } : undefined;
  return {
    place: { key: place.key, label: place.label, state: place.state, kind: place.kind },
    tz: place.tz,
    generatedAt: new Date(now).toISOString(),
    available: rivers.length > 0 || tides.length > 0 || forecastNow !== undefined,
    rivers,
    tides,
    ...(forecastNow ? { forecast: forecastNow } : {}),
    regulations: REGULATIONS[place.state] ?? [],
  };
}

// Formatting for the card (pure; the zone is the place's own, so a Vercel server in UTC shows local times).
export const clockTime = (iso: string, tz: string): string =>
  new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(new Date(iso));

/** "2026-12-09 13:21" (station local) → "1:21 PM". */
export function localClock(local: string): string {
  const [h, m] = local.slice(11, 16).split(':').map(Number);
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

export const flow = (cfs: number): string => `${Math.round(cfs).toLocaleString('en-US')} cfs`;
export const stage = (feet: number): string => `${feet.toFixed(2)} ft`;
export const tideHeight = (feet: number): string => `${feet.toFixed(1)} ft`;

/** The newest time any source reports (gauge reading or forecast update), for the card's "Updated" line; generatedAt otherwise. */
export function lastUpdated(c: PlaceConditions): string {
  const times = [...c.rivers.map((r) => r.time), ...(c.forecast?.updated ? [c.forecast.updated] : [])];
  return times.length ? times.reduce((a, b) => (a > b ? a : b)) : c.generatedAt;
}
