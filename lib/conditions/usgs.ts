// Patch 55: current streamflow (00060, cubic feet per second) and gage height (00065, feet) for curated USGS gauges.
// Primary source: the USGS Water Data OGC API, collection latest-continuous (one request for all of a place's gauges). If that answers
// nothing usable, the legacy NWIS instantaneous-values service is asked once instead. Readings older than MAX_AGE_HOURS are dropped, so a
// gauge that stopped reporting never shows an old number as "now". Values are provisional, as USGS labels them.
import { getJson, isRecord, type HttpOptions } from './http';

export const USGS_OGC_URL = 'https://api.waterdata.usgs.gov/ogcapi/v0/collections/latest-continuous/items';
export const USGS_NWIS_URL = 'https://waterservices.usgs.gov/nwis/iv/';
export const MAX_AGE_HOURS = 6;

export type GaugeReading = Readonly<{ site: string; cfs?: number; feet?: number; time: string }>;

const SITE = /^\d{8,15}$/;
const num = (value: unknown): number | undefined => {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  return Number.isFinite(n) && n > -999990 ? n : undefined;
};
const iso = (value: unknown): string | undefined => (typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? new Date(value).toISOString() : undefined);

type Acc = { cfs?: number; feet?: number; time?: string };
function put(map: Map<string, Acc>, site: string, code: unknown, value: number | undefined, time: string | undefined, now: number) {
  if (!SITE.test(site) || value === undefined || !time || now - Date.parse(time) > MAX_AGE_HOURS * 3600_000) return;
  const entry = map.get(site) ?? {};
  if (code === '00060') entry.cfs = value; else if (code === '00065') entry.feet = value; else return;
  if (!entry.time || time > entry.time) entry.time = time;
  map.set(site, entry);
}
const finish = (map: Map<string, Acc>, sites: readonly string[]): GaugeReading[] =>
  sites.flatMap((site) => { const e = map.get(site); return e?.time && (e.cfs !== undefined || e.feet !== undefined) ? [{ site, ...e, time: e.time }] : []; });

/** Parses a latest-continuous FeatureCollection into one reading per requested site (in the order asked). */
export function parseUsgsOgc(json: unknown, sites: readonly string[], now = Date.now()): GaugeReading[] {
  const map = new Map<string, Acc>();
  const features = isRecord(json) && Array.isArray(json.features) ? json.features : [];
  for (const feature of features) {
    const p = isRecord(feature) && isRecord(feature.properties) ? feature.properties : undefined;
    if (!p || typeof p.monitoring_location_id !== 'string') continue;
    put(map, p.monitoring_location_id.replace(/^USGS-/, ''), p.parameter_code, num(p.value), iso(p.time), now);
  }
  return finish(map, sites);
}

/** Parses a legacy NWIS IV (WaterML JSON) answer the same way. */
export function parseUsgsNwis(json: unknown, sites: readonly string[], now = Date.now()): GaugeReading[] {
  const map = new Map<string, Acc>();
  const value = isRecord(json) && isRecord(json.value) ? json.value : undefined;
  for (const series of Array.isArray(value?.timeSeries) ? value.timeSeries : []) {
    if (!isRecord(series) || !isRecord(series.sourceInfo) || !isRecord(series.variable)) continue;
    const code = Array.isArray(series.sourceInfo.siteCode) && isRecord(series.sourceInfo.siteCode[0]) ? series.sourceInfo.siteCode[0].value : undefined;
    const param = Array.isArray(series.variable.variableCode) && isRecord(series.variable.variableCode[0]) ? series.variable.variableCode[0].value : undefined;
    const block = Array.isArray(series.values) && isRecord(series.values[0]) && Array.isArray(series.values[0].value) ? series.values[0].value : [];
    const last = block[block.length - 1];
    if (typeof code !== 'string' || !isRecord(last)) continue;
    put(map, code, param, num(last.value), iso(last.dateTime), now);
  }
  return finish(map, sites);
}

export const usgsOgcUrl = (sites: readonly string[]) =>
  `${USGS_OGC_URL}?f=json&skipGeometry=true&limit=200&parameter_code=00060,00065&properties=monitoring_location_id,parameter_code,time,value&monitoring_location_id=${sites.map((s) => `USGS-${s}`).join(',')}`;
export const usgsNwisUrl = (sites: readonly string[]) => `${USGS_NWIS_URL}?format=json&parameterCd=00060,00065&siteStatus=active&sites=${sites.join(',')}`;

export async function getGaugeReadings(sites: readonly string[], options: HttpOptions & { now?: number } = {}): Promise<GaugeReading[]> {
  const valid = sites.filter((site) => SITE.test(site));
  if (!valid.length) return [];
  const now = options.now ?? Date.now();
  const primary = parseUsgsOgc(await getJson(usgsOgcUrl(valid), 'application/geo+json, application/json', options), valid, now);
  if (primary.length) return primary;
  return parseUsgsNwis(await getJson(usgsNwisUrl(valid), 'application/json', options), valid, now);
}
