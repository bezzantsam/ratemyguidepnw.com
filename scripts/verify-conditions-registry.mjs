// Patch 55: re-checks every id in lib/conditions/waters.ts against the live agencies (needs network; NOT part of the test suite).
// USGS site numbers: monitoring-locations name + a current 00060/00065 reading. NOAA CO-OPS stations: metadata + today's hi/lo predictions.
// NWS forecast points: /points answers with a forecast grid (the town it names is printed next to our label). Regulation links and the
// agency pages the card links to: HTTP 200 after redirects. Prints one line per id and exits 1 if anything failed.
// Run from the application root with Node 22: node scripts/verify-conditions-registry.mjs
import {readFileSync} from 'node:fs';
import ts from 'typescript';

const src = ts.transpileModule(readFileSync('lib/conditions/waters.ts', 'utf8'), {compilerOptions: {module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022}}).outputText;
const w = await import('data:text/javascript;base64,' + Buffer.from(src).toString('base64'));
const UA = {'User-Agent': 'RateYourGuide conditions (contact via site)'};
let failed = 0;
const line = (ok, ...parts) => { if (!ok) failed++; console.log(ok ? 'ok  ' : 'FAIL', ...parts); };
const get = async (url, accept = 'application/json') => { const r = await fetch(url, {headers: {...UA, Accept: accept}, signal: AbortSignal.timeout(30000)}); return {status: r.status, json: r.ok ? await r.json().catch(() => null) : null}; };

const sites = Object.keys(w.GAUGES);
const q = sites.map(s => 'USGS-' + s).join(',');
const names = new Map((await get(`https://api.waterdata.usgs.gov/ogcapi/v0/collections/monitoring-locations/items?f=json&limit=500&skipGeometry=true&properties=monitoring_location_name&id=${q}`)).json?.features?.map(f => [f.id, f.properties.monitoring_location_name]) ?? []);
const latest = new Map();
for (const f of (await get(`https://api.waterdata.usgs.gov/ogcapi/v0/collections/latest-continuous/items?f=json&limit=500&skipGeometry=true&parameter_code=00060,00065&properties=monitoring_location_id,parameter_code,time,value&monitoring_location_id=${q}`)).json?.features ?? []) {
  const p = f.properties; latest.set(p.monitoring_location_id, [...(latest.get(p.monitoring_location_id) ?? []), `${p.parameter_code}=${p.value}@${p.time.slice(0, 16)}`]);
}
for (const s of sites) line(names.has('USGS-' + s) && latest.has('USGS-' + s), 'usgs', s, w.GAUGES[s].name, '|', names.get('USGS-' + s), '|', (latest.get('USGS-' + s) ?? ['no reading']).join(' '));

const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
for (const [id, st] of Object.entries(w.TIDE_STATIONS)) {
  const meta = (await get(`https://api.tidesandcurrents.noaa.gov/mdapi/prod/webapi/stations/${id}.json`)).json?.stations?.[0];
  const pred = (await get(`https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?product=predictions&application=RateYourGuide&datum=MLLW&interval=hilo&units=english&time_zone=lst_ldt&format=json&station=${id}&begin_date=${today}&range=24`)).json;
  line(Boolean(meta && pred?.predictions?.length), 'tide', id, st.name, '|', meta?.name, meta?.state, '|', pred?.predictions?.length ?? 0, 'events');
}

const points = new Map();
for (const p of w.PLACES) if (p.forecast) points.set(`${p.forecast.lat},${p.forecast.lon}`, p.forecast.label);
for (const [ll, label] of points) {
  const r = await get(`https://api.weather.gov/points/${ll}`, 'application/geo+json');
  const pr = r.json?.properties;
  line(Boolean(pr?.forecast), 'nws ', ll, label, '|', pr?.relativeLocation?.properties?.city, pr?.relativeLocation?.properties?.state, pr?.gridId, pr?.gridX, pr?.gridY);
}

for (const p of w.PLACES) {
  for (const g of p.gauges) if (!w.GAUGES[g]) line(false, 'place', p.key, 'unknown gauge', g);
  for (const t of p.tides) if (!w.TIDE_STATIONS[t]) line(false, 'place', p.key, 'unknown tide station', t);
}
const pages = [...Object.values(w.REGULATIONS).flat().map(r => r.url), w.usgsPageUrl(sites[0]), w.tideStationUrl(Object.keys(w.TIDE_STATIONS)[0]), w.forecastPageUrl(w.PLACES[0].forecast), 'https://waterdata.usgs.gov/', 'https://tidesandcurrents.noaa.gov/'];
for (const url of pages) {
  // Some agency sites refuse unknown agents; the check asks as a browser would, the way a reader's click does.
  const r = await fetch(url, {headers: {'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15', Accept: 'text/html'}, redirect: 'follow', signal: AbortSignal.timeout(30000)}).catch(e => ({status: e.message}));
  line(r.status === 200, 'link', r.status, url);
}
console.log(failed ? `${failed} check(s) failed` : 'all registry ids verified');
process.exit(failed ? 1 : 0);
