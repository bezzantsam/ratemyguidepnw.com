// Patch 55: "Conditions now" (USGS gauges, NOAA CO-OPS tides, NWS forecast) from recorded agency answers only: the parsers, the fallback
// from the USGS OGC API to legacy NWIS, failure of any or every source (the card hides, nothing throws), the registry's ids and links, the
// /api/conditions input check, and the page mounts. No network: the platform fetch is replaced by a thrower for the whole file, and every
// client gets a fixture fetch. Fixtures (tests/fixtures/conditions) were recorded from the live services on 2026-12-09.
// Run from the application root: node --test tests/conditions.test.mjs   (needs `typescript`, `react`, `react-dom`)
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import test from 'node:test';
import {collect, expandingRuntime, loadGraph} from './helpers/ts-load.mjs';

const require = createRequire(`${process.cwd()}/`);
const React = require('react');
const jsxRuntime = require('react/jsx-runtime');
const {renderToStaticMarkup} = require('react-dom/server');
const read = path => readFileSync(path, 'utf8');
const fixture = name => JSON.parse(read(`tests/fixtures/conditions/${name}`));

let platformCalls = 0;
globalThis.fetch = async () => { platformCalls += 1; throw new Error('network is not allowed in tests'); };

const cssStub = new Proxy({}, {get: (_, key) => (key === '__esModule' ? false : String(key))});
const lib = loadGraph('lib/conditions/index.ts');
const usgs = loadGraph('lib/conditions/usgs.ts');
const tides = loadGraph('lib/conditions/tides.ts');
const nws = loadGraph('lib/conditions/nws.ts');
const waters = loadGraph('lib/conditions/waters.ts');
const http = loadGraph('lib/conditions/http.ts');
const view = loadGraph('components/ConditionsNow.tsx', {externals: {'react/jsx-runtime': jsxRuntime, './ConditionsNow.module.css': cssStub}});
const plain = value => JSON.parse(JSON.stringify(value));

// 2026-12-09 22:20 in Oregon: the Wilson and Nestucca readings (05:30Z, 05:45Z) are under an hour old.
const NOW = Date.parse('2026-12-10T06:20:00Z');

/** A fetch that answers from the recorded fixtures; `overrides` maps a URL test to a failure ('throw', 'hang', a status, or a body). */
function fixtureFetch(overrides = []) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({url, init});
    for (const [match, outcome] of overrides) {
      if (!match.test(url)) continue;
      if (outcome === 'throw') throw new TypeError('fetch failed');
      if (outcome === 'hang') return new Promise((_, reject) => { const alive = setTimeout(() => {}, 5000); // AbortSignal.timeout does not hold the event loop open
        init.signal.addEventListener('abort', () => { clearTimeout(alive); reject(init.signal.reason); }); });
      if (typeof outcome === 'number') return {ok: outcome < 300, status: outcome, json: async () => ({})};
      return {ok: true, status: 200, json: async () => outcome};
    }
    const answer = body => ({ok: true, status: 200, json: async () => structuredClone(body)});
    if (url.startsWith('https://api.waterdata.usgs.gov/ogcapi/v0/collections/latest-continuous/items?')) return answer(fixture('usgs-ogc-wilson-nestucca.json'));
    if (url.startsWith('https://waterservices.usgs.gov/nwis/iv/?')) return answer(fixture('usgs-nwis-wilson.json'));
    if (url.startsWith('https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?') && url.includes('station=9437540')) return answer(fixture('coops-9437540-20261209.json'));
    if (url.startsWith('https://api.tidesandcurrents.noaa.gov/')) return answer(fixture('coops-error.json'));
    if (url.startsWith('https://api.weather.gov/points/')) return answer(fixture('nws-points-tillamook.json'));
    if (url === 'https://api.weather.gov/gridpoints/PQR/75,109/forecast') return answer(fixture('nws-forecast-pqr-75-109.json'));
    return {ok: false, status: 404, json: async () => ({})};
  };
  return {fetchImpl, calls};
}

test('USGS: the OGC latest-continuous answer gives flow and gage height per site, in the order asked; old readings are dropped', () => {
  const json = fixture('usgs-ogc-wilson-nestucca.json');
  assert.deepEqual(plain(usgs.parseUsgsOgc(json, ['14303600', '14301500'], NOW).map(r => [r.site, r.cfs, r.feet, r.time])), [
    ['14303600', 3180, 8.08, '2026-12-10T05:45:00.000Z'],
    ['14301500', 3910, 6.99, '2026-12-10T05:30:00.000Z'],
  ]);
  const [wilson] = usgs.parseUsgsOgc(json, ['14301500'], NOW);
  assert.equal(wilson.cfs, 3910); assert.equal(wilson.feet, 6.99); assert.equal(wilson.time, '2026-12-10T05:30:00.000Z');
  assert.deepEqual(plain(usgs.parseUsgsOgc(json, ['14301500'], NOW + 7 * 3600_000)), [], 'a reading over six hours old is not "now"');
  assert.deepEqual(plain(usgs.parseUsgsOgc(json, ['12345678'], NOW)), [], 'a site that was not asked for is ignored');
  for (const bad of [null, {}, {features: 'x'}, {features: [{properties: {monitoring_location_id: 'USGS-14301500', parameter_code: '00060', value: 'n/a', time: 'x'}}]}]) {
    assert.deepEqual(plain(usgs.parseUsgsOgc(bad, ['14301500'], NOW)), []);
  }
});

test('USGS: the legacy NWIS WaterML answer parses to the same reading, and is used only when the OGC API fails', async () => {
  const [legacy] = usgs.parseUsgsNwis(fixture('usgs-nwis-wilson.json'), ['14301500'], NOW);
  assert.deepEqual(plain(legacy), {site: '14301500', cfs: 3910, time: '2026-12-10T05:30:00.000Z', feet: 6.99});
  const ok = fixtureFetch();
  await usgs.getGaugeReadings(['14301500'], {fetchImpl: ok.fetchImpl, now: NOW});
  assert.equal(ok.calls.length, 1, 'OGC answered: no second request');
  const down = fixtureFetch([[/api\.waterdata\.usgs\.gov/, 503]]);
  assert.deepEqual(plain(await usgs.getGaugeReadings(['14301500'], {fetchImpl: down.fetchImpl, now: NOW})), plain([legacy]));
  assert.deepEqual(down.calls.map(c => new URL(c.url).host), ['api.waterdata.usgs.gov', 'waterservices.usgs.gov']);
  assert.deepEqual(plain(await usgs.getGaugeReadings(['not-a-site'], {fetchImpl: down.fetchImpl, now: NOW})), []);
});

test('tides: high/low predictions parse in station local time; the next four within 24 hours are picked at render time', () => {
  const events = tides.parseTides(fixture('coops-9437540-20261209.json'));
  assert.equal(events.length, 8);
  assert.deepEqual(plain(events[0]), {type: 'high', local: '2026-12-09 01:24', feet: 7.24});
  assert.equal(tides.localStamp(NOW, 'America/Los_Angeles'), '2026-12-09 22:20');
  assert.deepEqual(plain(tides.nextTides(events, NOW, 'America/Los_Angeles')).map(e => `${e.type} ${e.local}`),
    ['high 2026-12-10 02:01', 'low 2026-12-10 06:49', 'high 2026-12-10 12:45', 'low 2026-12-10 19:36']);
  assert.deepEqual(plain(tides.parseTides(fixture('coops-error.json'))), [], 'a CO-OPS error object is no tides');
  assert.match(tides.tidesUrl('9437540', '20261209'), /datum=MLLW&interval=hilo&units=english&time_zone=lst_ldt&format=json&station=9437540&begin_date=20261209&range=48$/);
});

test('NWS: /points gives the grid forecast URL (api.weather.gov only); the forecast keeps two periods', () => {
  assert.equal(nws.parsePoint(fixture('nws-points-tillamook.json')), 'https://api.weather.gov/gridpoints/PQR/75,109/forecast');
  assert.equal(nws.parsePoint({properties: {forecast: 'https://evil.example/gridpoints/PQR/75,109/forecast'}}), undefined);
  const forecast = nws.parseForecast(fixture('nws-forecast-pqr-75-109.json'));
  assert.deepEqual(plain(forecast), {updated: '2026-12-10T05:40:49.000Z', periods: [
    {name: 'Tonight', short: 'Rain Showers Likely', temperature: 49, unit: 'F', wind: 'S 16 mph'},
    {name: 'Thursday', short: 'Rain then Showers And Thunderstorms', temperature: 55, unit: 'F', wind: 'WSW 20 mph'},
  ]});
  assert.equal(nws.parseForecast({properties: {periods: []}}), undefined);
  assert.equal(nws.pointsUrl(45.456, -123.844), 'https://api.weather.gov/points/45.456,-123.844');
});

test('getConditionsForPlace: all three sources for the Wilson River, sent with the site agent, cached 20 minutes (the NWS grid lookup a day)', async () => {
  const {fetchImpl, calls} = fixtureFetch();
  const c = await lib.getConditionsForPlace('wilson-river', {fetchImpl, now: NOW});
  assert.equal(c.available, true);
  assert.deepEqual(plain(c.place), {key: 'wilson-river', label: 'Wilson River', state: 'OR', kind: 'water'});
  assert.deepEqual(plain(c.rivers.map(r => [r.name, r.cfs, r.feet, r.url])), [['Wilson River near Tillamook', 3910, 6.99, 'https://waterdata.usgs.gov/monitoring-location/USGS-14301500/']]);
  assert.equal(c.tides.length, 1); assert.equal(c.tides[0].name, 'Garibaldi, Tillamook Bay'); assert.equal(c.tides[0].events.length, 4);
  assert.equal(c.forecast.label, 'Tillamook'); assert.equal(c.forecast.periods[0].short, 'Rain Showers Likely');
  assert.deepEqual(plain(c.regulations.map(r => r.url)), ['https://myodfw.com/articles/oregon-fishing-hunting-regulations-and-updates']);
  assert.equal(platformCalls, 0);
  for (const {url, init} of calls) {
    assert.equal(init.headers['User-Agent'], 'RateYourGuide conditions (contact via site)');
    assert.doesNotMatch(JSON.stringify(init.headers), /@|key|token|authorization/i, 'no email, key or token is sent');
    assert.ok(init.signal instanceof AbortSignal, 'every request has a timeout');
    const expected = url.includes('/points/') ? 86400 : 1200;
    assert.equal(init.next.revalidate, expected, url);
    assert.ok(expected === 86400 || (expected >= 900 && expected <= 1800));
  }
  assert.equal(http.TIMEOUT_MS <= 5000, true);
  assert.equal(await lib.getConditionsForPlace('nowhere', {fetchImpl, now: NOW}), null);
});

test('failure: every source down (error, 5xx, junk or a hang past the timeout) → not available, the card renders nothing, nothing throws', async () => {
  for (const outcome of ['throw', 503, {unexpected: true}, 'hang']) {
    const {fetchImpl} = fixtureFetch([[/./, outcome]]);
    const c = await lib.getConditionsForPlace('oregon', {fetchImpl, now: NOW, timeoutMs: 20});
    assert.equal(c.available, false, String(outcome));
    assert.deepEqual(plain([c.rivers, c.tides]), [[], []]); assert.equal(c.forecast, undefined);
    assert.equal(renderToStaticMarkup(React.createElement(view.ConditionsCard, {c})), '', String(outcome));
  }
  // One source down: the others still show, and the failed section is simply absent.
  const {fetchImpl} = fixtureFetch([[/api\.weather\.gov/, 'throw']]);
  const c = await lib.getConditionsForPlace('wilson-river', {fetchImpl, now: NOW});
  const html = renderToStaticMarkup(React.createElement(view.ConditionsCard, {c}));
  assert.match(html, /River levels/); assert.match(html, /Next tides/); assert.doesNotMatch(html, /Forecast/);
  // The mounted component with a slug that is not in the registry renders nothing and asks nothing.
  assert.equal(await view.default({place: 'ohio'}), null);
  assert.equal(platformCalls, 0);
});

test('card: server markup only, on the shared surface, with values, local "Updated" time, sources and the regulation link', async () => {
  const {fetchImpl} = fixtureFetch();
  const c = await lib.getConditionsForPlace('wilson-river', {fetchImpl, now: NOW});
  const html = renderToStaticMarkup(React.createElement(view.ConditionsCard, {c}));
  assert.match(html, /^<section class="card surface-glow-subtle" aria-labelledby="conditions-wilson-river"><div class="head"><h2 id="conditions-wilson-river">Conditions now<\/h2>/);
  assert.match(html, /Wilson River · Updated <time dateTime="2026-12-10T05:40:49.000Z">9:40 PM PST<\/time>/);
  assert.match(html, /Wilson River near Tillamook<\/a> <span>3,910 cfs · 6.99 ft<\/span>/);
  assert.match(html, /Tomorrow high 2:01 AM 7\.3 ft · low 6:49 AM 4\.3 ft · high 12:45 PM 8\.8 ft/);
  assert.equal(view.tideLine([{type: 'low', local: '2026-12-09 23:10', feet: 1.04}, {type: 'high', local: '2026-12-10 05:02', feet: 7.31}], '2026-12-09'), 'Low 11:10 PM 1.0 ft; tomorrow high 5:02 AM 7.3 ft');
  assert.match(html, /<strong>Tonight:<\/strong> <span>Rain Showers Likely, 49°F, wind S 16 mph<\/span>/);
  for (const href of ['https://waterdata.usgs.gov/', 'https://tidesandcurrents.noaa.gov/', 'https://forecast.weather.gov/MapClick.php?lat=45.456&amp;lon=-123.844', 'https://myodfw.com/articles/oregon-fishing-hunting-regulations-and-updates']) {
    assert.ok(html.includes(`href="${href}"`), href);
  }
  assert.doesNotMatch(html, /<script|<img|<form|<button|style=/);
  const source = read('components/ConditionsNow.tsx');
  assert.doesNotMatch(source, /'use client'|useState|useEffect|process\.env/);
  const css = read('components/ConditionsNow.module.css');
  assert.doesNotMatch(css.replace(/\/\*[\s\S]*?\*\//g, ''), /#[0-9a-f]{3,6}\b|rgba?\(|hsla?\(/i, 'theme tokens only');
});

test('registry: well-formed USGS and CO-OPS ids, real zones, unique slugs, every reference resolves, official regulation links', () => {
  const {GAUGES, TIDE_STATIONS, PLACES, REGULATIONS, PLACE_KEY} = waters;
  for (const [site, g] of Object.entries(GAUGES)) { assert.match(site, /^\d{8,15}$/); assert.equal(g.site, site); assert.ok(g.name.length > 3); }
  for (const [id, t] of Object.entries(TIDE_STATIONS)) { assert.match(id, /^\d{7}$/); assert.equal(t.id, id); assert.doesNotThrow(() => new Intl.DateTimeFormat('en-US', {timeZone: t.tz})); }
  const seen = new Set();
  for (const p of PLACES) {
    for (const key of [p.key, ...(p.aliases ?? [])]) { assert.match(key, PLACE_KEY, key); assert.ok(key.length <= 60); assert.ok(!seen.has(key), `duplicate ${key}`); seen.add(key); }
    assert.doesNotThrow(() => new Intl.DateTimeFormat('en-US', {timeZone: p.tz}));
    for (const g of p.gauges) assert.ok(GAUGES[g], `${p.key}: gauge ${g}`);
    for (const t of p.tides) assert.ok(TIDE_STATIONS[t], `${p.key}: tide ${t}`);
    assert.ok(p.gauges.length + p.tides.length + (p.forecast ? 1 : 0) > 0, `${p.key} has a source`);
    if (p.forecast) { assert.ok(p.forecast.lat > 18 && p.forecast.lat < 72 && p.forecast.lon > -180 && p.forecast.lon < -64, p.key); assert.ok(p.forecast.label); }
    assert.ok(REGULATIONS[p.state]?.length, `${p.key}: ${p.state} has a regulation link`);
  }
  const official = /^https:\/\/(myodfw\.com|wdfw\.wa\.gov|myfwc\.com|tpwd\.texas\.gov|www\.wlf\.louisiana\.gov|www\.adfg\.alaska\.gov|www\.michigan\.gov|www\.ncwildlife\.gov|www\.deq\.nc\.gov)\//;
  for (const link of Object.values(REGULATIONS).flat()) assert.match(link.url, official);
  // The asked-for waters, and the pages that mount the card, resolve.
  for (const key of ['oregon', 'washington', 'florida', 'texas', 'louisiana', 'alaska', 'michigan', 'north-carolina', 'wilson-river', 'nestucca-river', 'trask-river', 'siletz-river', 'rogue-river',
    'umpqua-river', 'deschutes-river', 'mckenzie-river', 'columbia-river-bonneville', 'skagit-river', 'skykomish-river', 'cowlitz-river', 'hoh-river', 'tillamook-bay', 'newport', 'westport', 'seattle', 'astoria',
    'umpqua-river-fishing-guides', 'buoy-10-salmon-guides']) assert.ok(waters.resolvePlace(key), key);
  for (const bad of ['', 'Oregon', 'oregon ', '../etc', 'wilson--river', 'x'.repeat(61), 42, null, 'ohio', 'toString', '__proto__', 'constructor']) assert.equal(waters.resolvePlace(bad), undefined, String(bad));
  assert.equal(waters.usgsPageUrl('14301500'), 'https://waterdata.usgs.gov/monitoring-location/USGS-14301500/');
});

test('/api/conditions: one registry place only; anything else is refused before any outside request', async () => {
  let asked = 0;
  const real = lib;
  const route = loadGraph('app/api/conditions/route.ts', {externals: {'@/lib/conditions': {...real, getConditionsForPlace: async place => { asked += 1; return real.getConditionsForPlace(place, {fetchImpl: fixtureFetch().fetchImpl, now: NOW}); }}}});
  const get = async query => { const r = await route.GET(new Request(`https://www.rateyourguide.com/api/conditions${query}`)); return {status: r.status, cache: r.headers.get('cache-control'), body: await r.json()}; };
  for (const query of ['', '?place=', '?place=Oregon', '?place=../../etc/passwd', '?place=wilson-river&place=oregon', `?place=${'a'.repeat(61)}`, '?other=wilson-river']) {
    const r = await get(query); assert.equal(r.status, 400, query); assert.equal(r.cache, 'no-store');
  }
  for (const query of ['?place=nowhere', '?place=ohio', '?place=constructor']) { const r = await get(query); assert.equal(r.status, 404, query); assert.deepEqual(r.body, {error: 'unknown place'}); }
  assert.equal(asked, 0, 'no lookup for a refused place');
  const ok = await get('?place=buoy-10-salmon-guides');
  assert.equal(ok.status, 200); assert.equal(ok.body.place.key, 'buoy-10'); assert.equal(ok.body.available, true);
  assert.match(ok.cache, /s-maxage=600/);
  assert.equal(platformCalls, 0);
  assert.match(read('app/api/conditions/route.ts'), /export async function GET\(request: Request\)/);
  assert.doesNotMatch(read('app/api/conditions/route.ts'), /POST|process\.env/);
});

test('mounts: one line each on the shared state page, /oregon, /washington and the /explore topic pages', () => {
  assert.equal((read('components/StatePage.tsx').match(/<ConditionsNow place=\{slug\} \/>/g) ?? []).length, 1);
  assert.equal((read('app/oregon/page.tsx').match(/<ConditionsNow place="oregon" \/>/g) ?? []).length, 1);
  assert.equal((read('app/washington/page.tsx').match(/<ConditionsNow place="washington"\/>/g) ?? []).length, 1);
  assert.equal((read('app/explore/[topic]/page.tsx').match(/<ConditionsNow place=\{trip\.slug\} \/>/g) ?? []).length, 1);
  // A market page hands the card its own slug, after the Places tiles and before the listings (other tests load pages with the card stubbed).
  const asked = [];
  const marker = {__esModule: true, default: ({place}) => { asked.push(place); return {type: 'conditions-card', props: {place}}; }};
  const page = loadGraph('app/florida/page.tsx', {externals: {'react/jsx-runtime': expandingRuntime, '@/components/StateCardRatings': {__esModule: true, default: () => null}, '@/components/ConditionsNow': marker}});
  const nodes = collect(page.default());
  assert.deepEqual(asked, ['florida']);
  const at = type => nodes.findIndex(node => node.type === type || node.props?.id === type);
  assert.ok(nodes.findIndex(node => node.props?.['aria-label'] === 'Places in Florida') < at('conditions-card'));
  assert.ok(at('conditions-card') < nodes.findIndex(node => node.type === 'article'));
});
