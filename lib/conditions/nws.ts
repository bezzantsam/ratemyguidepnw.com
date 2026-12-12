// Patch 55: the short NWS forecast for a point. api.weather.gov needs two steps: /points/{lat},{lon} names the forecast office grid
// (cached for a day; it does not move), then that grid's /forecast gives 12-hour periods. Only the first two periods are kept.
import { getJson, isRecord, type HttpOptions } from './http';

export const NWS_URL = 'https://api.weather.gov';
export const POINTS_REVALIDATE_SECONDS = 86400;
const GEOJSON = 'application/geo+json';

export type ForecastPeriod = Readonly<{ name: string; short: string; temperature?: number; unit?: string; wind?: string }>;
export type Forecast = Readonly<{ updated?: string; periods: ForecastPeriod[] }>;

const text = (value: unknown, max = 80): string | undefined => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : undefined);

/** The forecast URL from a /points answer, only if it is on api.weather.gov. */
export function parsePoint(json: unknown): string | undefined {
  const url = isRecord(json) && isRecord(json.properties) ? json.properties.forecast : undefined;
  return typeof url === 'string' && /^https:\/\/api\.weather\.gov\/gridpoints\/[A-Z]{3}\/\d+,\d+\/forecast$/.test(url) ? url : undefined;
}

export function parseForecast(json: unknown, count = 2): Forecast | undefined {
  const props = isRecord(json) && isRecord(json.properties) ? json.properties : undefined;
  if (!props || !Array.isArray(props.periods)) return undefined;
  const periods = props.periods.flatMap((p): ForecastPeriod[] => {
    if (!isRecord(p)) return [];
    const name = text(p.name, 40), short = text(p.shortForecast);
    if (!name || !short) return [];
    const temperature = typeof p.temperature === 'number' && Number.isFinite(p.temperature) ? p.temperature : undefined;
    const wind = [text(p.windDirection, 4), text(p.windSpeed, 20)].filter(Boolean).join(' ') || undefined;
    return [{ name, short, temperature, unit: temperature === undefined ? undefined : text(p.temperatureUnit, 1), wind }];
  }).slice(0, count);
  if (!periods.length) return undefined;
  const updated = typeof props.updateTime === 'string' && !Number.isNaN(Date.parse(props.updateTime)) ? new Date(props.updateTime).toISOString() : undefined;
  return { updated, periods };
}

export const pointsUrl = (lat: number, lon: number) => `${NWS_URL}/points/${lat.toFixed(4).replace(/\.?0+$/, '')},${lon.toFixed(4).replace(/\.?0+$/, '')}`;

export async function getForecast(lat: number, lon: number, options: HttpOptions = {}): Promise<Forecast | undefined> {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return undefined;
  const url = parsePoint(await getJson(pointsUrl(lat, lon), GEOJSON, { ...options, revalidate: POINTS_REVALIDATE_SECONDS }));
  return url ? parseForecast(await getJson(url, GEOJSON, options)) : undefined;
}
