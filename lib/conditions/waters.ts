// Patch 55: the curated registry behind "Conditions now". Every id below was checked by a live fetch on 2026-12-09 (scripts/verify-conditions-registry.mjs
// re-runs the checks): each USGS site number against the USGS Water Data API (monitoring-locations name + a current 00060/00065 reading), each NOAA
// CO-OPS station id against its metadata and today's high/low predictions, each forecast point against api.weather.gov /points (the town NWS names
// is the label), and each regulation link answered 200 from the state agency's own site. Only places listed here have conditions; nothing is guessed
// at request time. Plain data, no imports, so tests and scripts can load it without the app.

export type StateCode = 'OR' | 'WA' | 'FL' | 'TX' | 'LA' | 'AK' | 'MI' | 'NC';

/** A USGS stream gauge (site number = the monitoring location id without the "USGS-" prefix). */
export type Gauge = Readonly<{ site: string; name: string }>;
/** A NOAA CO-OPS tide prediction station. `tz` is the IANA zone the station's local times (time_zone=lst_ldt) are in. */
export type TideStation = Readonly<{ id: string; name: string; tz: string }>;
/** A point for the NWS forecast; `label` is the town api.weather.gov names for the point. */
export type ForecastPoint = Readonly<{ lat: number; lon: number; label: string }>;
export type RegulationLink = Readonly<{ label: string; url: string }>;

export type ConditionsPlace = Readonly<{
  key: string;
  label: string;
  state: StateCode;
  kind: 'state' | 'water' | 'coast';
  /** IANA zone for times shown on the card. */
  tz: string;
  gauges: readonly string[];
  tides: readonly string[];
  forecast?: ForecastPoint;
  /** Other keys that name this place (site page slugs such as /explore topics, common short names). */
  aliases?: readonly string[];
}>;

const PT = 'America/Los_Angeles', AKT = 'America/Anchorage', ET = 'America/New_York', CT = 'America/Chicago', MIT = 'America/Detroit';

export const GAUGES: Readonly<Record<string, Gauge>> = {
  // Oregon
  '14301500': { site: '14301500', name: 'Wilson River near Tillamook' },
  '14302480': { site: '14302480', name: 'Trask River above Cedar Creek, near Tillamook' },
  '14303600': { site: '14303600', name: 'Nestucca River near Beaver' },
  '14305500': { site: '14305500', name: 'Siletz River at Siletz' },
  '14372300': { site: '14372300', name: 'Rogue River near Agness' },
  '14361500': { site: '14361500', name: 'Rogue River at Grants Pass' },
  '14321000': { site: '14321000', name: 'Umpqua River near Elkton' },
  '14319500': { site: '14319500', name: 'North Umpqua River at Winchester' },
  '14092500': { site: '14092500', name: 'Deschutes River near Madras' },
  '14103000': { site: '14103000', name: 'Deschutes River at Moody, near Biggs' },
  '14162500': { site: '14162500', name: 'McKenzie River near Vida' },
  '14165500': { site: '14165500', name: 'McKenzie River near Coburg' },
  '14128870': { site: '14128870', name: 'Columbia River below Bonneville Dam' },
  '14105700': { site: '14105700', name: 'Columbia River at The Dalles' },
  // Washington
  '12200500': { site: '12200500', name: 'Skagit River near Mount Vernon' },
  '12194000': { site: '12194000', name: 'Skagit River near Concrete' },
  '12134500': { site: '12134500', name: 'Skykomish River near Gold Bar' },
  '12150800': { site: '12150800', name: 'Snohomish River near Monroe' },
  '14243000': { site: '14243000', name: 'Cowlitz River at Castle Rock' },
  '14238000': { site: '14238000', name: 'Cowlitz River below Mayfield Dam' },
  '12041200': { site: '12041200', name: 'Hoh River at US Highway 101 near Forks' },
  // Alaska
  '15266300': { site: '15266300', name: 'Kenai River at Soldotna' },
  '15258000': { site: '15258000', name: 'Kenai River at Cooper Landing' },
  '15242000': { site: '15242000', name: 'Kasilof River near Kasilof' },
  // Texas
  '08167800': { site: '08167800', name: 'Guadalupe River at Sattler' },
  // Florida
  '02236000': { site: '02236000', name: 'St. Johns River near DeLand' },
  // Michigan
  '04136500': { site: '04136500', name: 'Au Sable River at Mio' },
  '04125550': { site: '04125550', name: 'Manistee River near Wellston' },
  '04121500': { site: '04121500', name: 'Muskegon River at Evart' },
  '04122500': { site: '04122500', name: 'Pere Marquette River at Scottville' },
  '04101500': { site: '04101500', name: 'St. Joseph River at Niles' },
  // North Carolina
  '02080500': { site: '02080500', name: 'Roanoke River at Roanoke Rapids' },
};

export const TIDE_STATIONS: Readonly<Record<string, TideStation>> = {
  '9437540': { id: '9437540', name: 'Garibaldi, Tillamook Bay', tz: PT },
  '9435380': { id: '9435380', name: 'South Beach, Yaquina Bay (Newport)', tz: PT },
  '9431647': { id: '9431647', name: 'Port Orford', tz: PT },
  '9439040': { id: '9439040', name: 'Astoria (Tongue Point)', tz: PT },
  '9441102': { id: '9441102', name: 'Westport', tz: PT },
  '9447130': { id: '9447130', name: 'Seattle', tz: PT },
  '9455090': { id: '9455090', name: 'Seward', tz: AKT },
  '9455500': { id: '9455500', name: 'Seldovia, Kachemak Bay', tz: AKT },
  '9450460': { id: '9450460', name: 'Ketchikan', tz: AKT },
  '9452210': { id: '9452210', name: 'Juneau', tz: AKT },
  '9451600': { id: '9451600', name: 'Sitka', tz: AKT },
  '8724580': { id: '8724580', name: 'Key West', tz: ET },
  '8726520': { id: '8726520', name: 'St. Petersburg, Tampa Bay', tz: ET },
  '8720218': { id: '8720218', name: 'Mayport (Bar Pilots Dock)', tz: ET },
  '8723214': { id: '8723214', name: 'Virginia Key, Miami', tz: ET },
  '8729840': { id: '8729840', name: 'Pensacola', tz: CT },
  '8771450': { id: '8771450', name: 'Galveston Pier 21', tz: CT },
  '8775237': { id: '8775237', name: 'Port Aransas', tz: CT },
  '8779770': { id: '8779770', name: 'Port Isabel', tz: CT },
  '8761724': { id: '8761724', name: 'Grand Isle', tz: CT },
  '8760922': { id: '8760922', name: 'Pilots Station East, Southwest Pass', tz: CT },
  '8768094': { id: '8768094', name: 'Calcasieu Pass', tz: CT },
  '8652587': { id: '8652587', name: 'Oregon Inlet Marina', tz: ET },
  '8654467': { id: '8654467', name: 'USCG Station Hatteras', tz: ET },
  '8656483': { id: '8656483', name: 'Beaufort, Duke Marine Lab', tz: ET },
  '8658163': { id: '8658163', name: 'Wrightsville Beach', tz: ET },
};

/** Official state fish and wildlife agency regulation pages (each answered 200 on 2026-12-09). */
export const REGULATIONS: Readonly<Record<StateCode, readonly RegulationLink[]>> = {
  OR: [{ label: 'ODFW fishing regulations', url: 'https://myodfw.com/articles/oregon-fishing-hunting-regulations-and-updates' }],
  WA: [{ label: 'WDFW fishing regulations', url: 'https://wdfw.wa.gov/fishing/regulations' }],
  FL: [
    { label: 'FWC saltwater regulations', url: 'https://myfwc.com/fishing/saltwater/recreational/' },
    { label: 'FWC freshwater regulations', url: 'https://myfwc.com/fishing/freshwater/regulations/' },
  ],
  TX: [{ label: 'TPWD fishing regulations', url: 'https://tpwd.texas.gov/regulations/outdoor-annual/fishing/' }],
  LA: [{ label: 'LDWF seasons and regulations', url: 'https://www.wlf.louisiana.gov/page/seasons-and-regulations' }],
  AK: [{ label: 'ADF&G fishing regulations', url: 'https://www.adfg.alaska.gov/index.cfm?adfg=fishregulations.main' }],
  MI: [{ label: 'Michigan DNR fishing regulations', url: 'https://www.michigan.gov/dnr/things-to-do/fishing/fishing-regulations' }],
  NC: [
    { label: 'NC Wildlife inland fishing regulations', url: 'https://www.ncwildlife.gov/hunt/fishing-hunting-trapping-regulations' },
    { label: 'NC Marine Fisheries size and bag limits', url: 'https://www.deq.nc.gov/about/divisions/marine-fisheries/rules-proclamations-and-size-and-bag-limits' },
  ],
};

const place = (p: ConditionsPlace): ConditionsPlace => p;

export const PLACES: readonly ConditionsPlace[] = [
  // States (the key is the state page slug).
  place({ key: 'oregon', label: 'Oregon', state: 'OR', kind: 'state', tz: PT, gauges: ['14301500', '14303600', '14372300', '14103000'], tides: ['9437540', '9435380'], forecast: { lat: 45.456, lon: -123.844, label: 'Tillamook' }, aliases: ['oregon-steelhead-guides'] }),
  place({ key: 'washington', label: 'Washington', state: 'WA', kind: 'state', tz: PT, gauges: ['12200500', '12134500', '14243000', '12041200'], tides: ['9441102', '9447130'], forecast: { lat: 47.606, lon: -122.332, label: 'Seattle' }, aliases: ['washington-salmon-guides'] }),
  place({ key: 'florida', label: 'Florida', state: 'FL', kind: 'state', tz: ET, gauges: ['02236000'], tides: ['8724580', '8726520', '8720218'], forecast: { lat: 27.771, lon: -82.679, label: 'St. Petersburg' } }),
  place({ key: 'texas', label: 'Texas', state: 'TX', kind: 'state', tz: CT, gauges: ['08167800'], tides: ['8771450', '8775237', '8779770'], forecast: { lat: 27.834, lon: -97.061, label: 'Port Aransas' } }),
  place({ key: 'louisiana', label: 'Louisiana', state: 'LA', kind: 'state', tz: CT, gauges: [], tides: ['8760922', '8761724', '8768094'], forecast: { lat: 29.277, lon: -89.354, label: 'Venice' } }),
  place({ key: 'alaska', label: 'Alaska', state: 'AK', kind: 'state', tz: AKT, gauges: ['15266300', '15258000', '15242000'], tides: ['9455090', '9455500', '9450460'], forecast: { lat: 60.487, lon: -151.058, label: 'Soldotna' } }),
  place({ key: 'michigan', label: 'Michigan', state: 'MI', kind: 'state', tz: MIT, gauges: ['04136500', '04125550', '04121500', '04122500'], tides: [], forecast: { lat: 43.901, lon: -85.851, label: 'Baldwin' } }),
  place({ key: 'north-carolina', label: 'North Carolina', state: 'NC', kind: 'state', tz: ET, gauges: ['02080500'], tides: ['8652587', '8656483', '8658163'], forecast: { lat: 35.908, lon: -75.676, label: 'Manteo' } }),

  // Oregon waters
  place({ key: 'tillamook-bay', label: 'Tillamook Bay', state: 'OR', kind: 'coast', tz: PT, gauges: ['14301500', '14302480'], tides: ['9437540'], forecast: { lat: 45.456, lon: -123.844, label: 'Tillamook' }, aliases: ['tillamook', 'garibaldi'] }),
  place({ key: 'wilson-river', label: 'Wilson River', state: 'OR', kind: 'water', tz: PT, gauges: ['14301500'], tides: ['9437540'], forecast: { lat: 45.456, lon: -123.844, label: 'Tillamook' } }),
  place({ key: 'trask-river', label: 'Trask River', state: 'OR', kind: 'water', tz: PT, gauges: ['14302480'], tides: ['9437540'], forecast: { lat: 45.456, lon: -123.844, label: 'Tillamook' } }),
  place({ key: 'nestucca-river', label: 'Nestucca River', state: 'OR', kind: 'water', tz: PT, gauges: ['14303600'], tides: [], forecast: { lat: 45.208, lon: -123.889, label: 'Cloverdale' } }),
  place({ key: 'siletz-river', label: 'Siletz River', state: 'OR', kind: 'water', tz: PT, gauges: ['14305500'], tides: ['9435380'], forecast: { lat: 44.731, lon: -123.92, label: 'Siletz' } }),
  place({ key: 'newport', label: 'Newport and Yaquina Bay', state: 'OR', kind: 'coast', tz: PT, gauges: [], tides: ['9435380'], forecast: { lat: 44.636, lon: -124.053, label: 'Newport' }, aliases: ['yaquina-bay'] }),
  place({ key: 'rogue-river', label: 'Rogue River', state: 'OR', kind: 'water', tz: PT, gauges: ['14372300', '14361500'], tides: ['9431647'], forecast: { lat: 42.44, lon: -123.33, label: 'Grants Pass' } }),
  place({ key: 'umpqua-river', label: 'Umpqua River', state: 'OR', kind: 'water', tz: PT, gauges: ['14321000', '14319500'], tides: [], forecast: { lat: 43.216, lon: -123.342, label: 'Roseburg' }, aliases: ['umpqua-river-fishing-guides'] }),
  place({ key: 'deschutes-river', label: 'Deschutes River', state: 'OR', kind: 'water', tz: PT, gauges: ['14103000', '14092500'], tides: [], forecast: { lat: 45.175, lon: -121.081, label: 'Maupin' } }),
  place({ key: 'mckenzie-river', label: 'McKenzie River', state: 'OR', kind: 'water', tz: PT, gauges: ['14162500', '14165500'], tides: [], forecast: { lat: 44.12, lon: -122.47, label: 'Cascadia' } }),
  place({ key: 'columbia-river-bonneville', label: 'Columbia River at Bonneville', state: 'OR', kind: 'water', tz: PT, gauges: ['14128870', '14105700'], tides: [], forecast: { lat: 45.645, lon: -121.94, label: 'North Bonneville' }, aliases: ['bonneville'] }),
  place({ key: 'buoy-10', label: 'Buoy 10 and Astoria', state: 'OR', kind: 'coast', tz: PT, gauges: [], tides: ['9439040'], forecast: { lat: 46.188, lon: -123.831, label: 'Astoria' }, aliases: ['astoria', 'buoy-10-salmon-guides'] }),

  // Washington waters
  place({ key: 'skagit-river', label: 'Skagit River', state: 'WA', kind: 'water', tz: PT, gauges: ['12200500', '12194000'], tides: [], forecast: { lat: 48.421, lon: -122.334, label: 'Mount Vernon' } }),
  place({ key: 'skykomish-river', label: 'Skykomish River', state: 'WA', kind: 'water', tz: PT, gauges: ['12134500', '12150800'], tides: [], forecast: { lat: 47.856, lon: -121.816, label: 'Sultan' }, aliases: ['sky-river', 'skykomish'] }),
  place({ key: 'cowlitz-river', label: 'Cowlitz River', state: 'WA', kind: 'water', tz: PT, gauges: ['14243000', '14238000'], tides: [], forecast: { lat: 46.274, lon: -122.908, label: 'Castle Rock' } }),
  place({ key: 'hoh-river', label: 'Hoh River', state: 'WA', kind: 'water', tz: PT, gauges: ['12041200'], tides: [], forecast: { lat: 47.95, lon: -124.385, label: 'Forks' } }),
  place({ key: 'westport', label: 'Westport and Grays Harbor', state: 'WA', kind: 'coast', tz: PT, gauges: [], tides: ['9441102'], forecast: { lat: 46.891, lon: -124.104, label: 'Westport' } }),
  place({ key: 'seattle', label: 'Seattle and central Puget Sound', state: 'WA', kind: 'coast', tz: PT, gauges: [], tides: ['9447130'], forecast: { lat: 47.606, lon: -122.332, label: 'Seattle' }, aliases: ['puget-sound'] }),

  // Alaska
  place({ key: 'kenai-river', label: 'Kenai River', state: 'AK', kind: 'water', tz: AKT, gauges: ['15266300', '15258000'], tides: [], forecast: { lat: 60.487, lon: -151.058, label: 'Soldotna' } }),
  place({ key: 'kasilof-river', label: 'Kasilof River', state: 'AK', kind: 'water', tz: AKT, gauges: ['15242000'], tides: [], forecast: { lat: 60.487, lon: -151.058, label: 'Soldotna' } }),
  place({ key: 'seward', label: 'Seward and Resurrection Bay', state: 'AK', kind: 'coast', tz: AKT, gauges: [], tides: ['9455090'], forecast: { lat: 60.104, lon: -149.442, label: 'Seward' } }),
  place({ key: 'homer', label: 'Homer and Kachemak Bay', state: 'AK', kind: 'coast', tz: AKT, gauges: [], tides: ['9455500'], forecast: { lat: 59.643, lon: -151.548, label: 'Homer' } }),
  place({ key: 'ketchikan', label: 'Ketchikan', state: 'AK', kind: 'coast', tz: AKT, gauges: [], tides: ['9450460'], forecast: { lat: 55.342, lon: -131.646, label: 'Ketchikan' } }),
  place({ key: 'juneau', label: 'Juneau', state: 'AK', kind: 'coast', tz: AKT, gauges: [], tides: ['9452210'], forecast: { lat: 58.3, lon: -134.42, label: 'Juneau' } }),
  place({ key: 'sitka', label: 'Sitka', state: 'AK', kind: 'coast', tz: AKT, gauges: [], tides: ['9451600'], forecast: { lat: 57.05, lon: -135.33, label: 'Sitka' } }),

  // Florida
  place({ key: 'florida-keys', label: 'Key West and the Lower Keys', state: 'FL', kind: 'coast', tz: ET, gauges: [], tides: ['8724580'], forecast: { lat: 24.555, lon: -81.78, label: 'Key West' }, aliases: ['key-west'] }),
  place({ key: 'tampa-bay', label: 'Tampa Bay', state: 'FL', kind: 'coast', tz: ET, gauges: [], tides: ['8726520'], forecast: { lat: 27.771, lon: -82.679, label: 'St. Petersburg' } }),
  place({ key: 'miami', label: 'Miami and Biscayne Bay', state: 'FL', kind: 'coast', tz: ET, gauges: [], tides: ['8723214'], aliases: ['biscayne-bay'] }),
  place({ key: 'pensacola', label: 'Pensacola', state: 'FL', kind: 'coast', tz: CT, gauges: [], tides: ['8729840'] }),
  place({ key: 'st-johns-river', label: 'St. Johns River', state: 'FL', kind: 'water', tz: ET, gauges: ['02236000'], tides: ['8720218'], forecast: { lat: 29.029, lon: -81.303, label: 'DeLand' } }),

  // Texas
  place({ key: 'galveston', label: 'Galveston Bay', state: 'TX', kind: 'coast', tz: CT, gauges: [], tides: ['8771450'], forecast: { lat: 29.301, lon: -94.797, label: 'Galveston' } }),
  place({ key: 'port-aransas', label: 'Port Aransas', state: 'TX', kind: 'coast', tz: CT, gauges: [], tides: ['8775237'], forecast: { lat: 27.834, lon: -97.061, label: 'Port Aransas' } }),
  place({ key: 'south-padre-island', label: 'South Padre Island', state: 'TX', kind: 'coast', tz: CT, gauges: [], tides: ['8779770'], forecast: { lat: 26.11, lon: -97.17, label: 'South Padre Island' }, aliases: ['port-isabel'] }),
  place({ key: 'guadalupe-river', label: 'Guadalupe River below Canyon Dam', state: 'TX', kind: 'water', tz: CT, gauges: ['08167800'], tides: [], forecast: { lat: 29.7, lon: -98.124, label: 'New Braunfels' } }),

  // Louisiana
  place({ key: 'venice', label: 'Venice and Southwest Pass', state: 'LA', kind: 'coast', tz: CT, gauges: [], tides: ['8760922'], forecast: { lat: 29.277, lon: -89.354, label: 'Venice' } }),
  place({ key: 'grand-isle', label: 'Grand Isle', state: 'LA', kind: 'coast', tz: CT, gauges: [], tides: ['8761724'], forecast: { lat: 29.238, lon: -90.003, label: 'Grand Isle' } }),

  // Michigan
  place({ key: 'au-sable-river', label: 'Au Sable River', state: 'MI', kind: 'water', tz: MIT, gauges: ['04136500'], tides: [], forecast: { lat: 44.652, lon: -84.13, label: 'Mio' } }),
  place({ key: 'manistee-river', label: 'Manistee River', state: 'MI', kind: 'water', tz: MIT, gauges: ['04125550'], tides: [], forecast: { lat: 44.226, lon: -85.93, label: 'Wellston' } }),
  place({ key: 'muskegon-river', label: 'Muskegon River', state: 'MI', kind: 'water', tz: MIT, gauges: ['04121500'], tides: [], forecast: { lat: 43.894, lon: -85.258, label: 'Evart' } }),
  place({ key: 'pere-marquette-river', label: 'Pere Marquette River', state: 'MI', kind: 'water', tz: MIT, gauges: ['04122500'], tides: [], forecast: { lat: 43.955, lon: -86.278, label: 'Scottville' } }),
  place({ key: 'st-joseph-river', label: 'St. Joseph River', state: 'MI', kind: 'water', tz: MIT, gauges: ['04101500'], tides: [], forecast: { lat: 41.83, lon: -86.254, label: 'Niles' } }),

  // North Carolina
  place({ key: 'outer-banks', label: 'Outer Banks', state: 'NC', kind: 'coast', tz: ET, gauges: [], tides: ['8652587', '8654467'], forecast: { lat: 35.908, lon: -75.676, label: 'Manteo' }, aliases: ['oregon-inlet', 'hatteras'] }),
  place({ key: 'wrightsville-beach', label: 'Wrightsville Beach', state: 'NC', kind: 'coast', tz: ET, gauges: [], tides: ['8658163'], forecast: { lat: 34.209, lon: -77.796, label: 'Wrightsville Beach' } }),
  place({ key: 'roanoke-river', label: 'Roanoke River', state: 'NC', kind: 'water', tz: ET, gauges: ['02080500'], tides: [], forecast: { lat: 36.462, lon: -77.654, label: 'Roanoke Rapids' } }),
];

/** Keys and aliases are lowercase slugs: letters, digits and single hyphens, at most 60 characters. */
export const PLACE_KEY = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const byKey = new Map<string, ConditionsPlace>();
for (const p of PLACES) for (const key of [p.key, ...(p.aliases ?? [])]) byKey.set(key, p);

/** The registry place for a key or alias, or undefined. Only exact registry entries resolve; input is never matched loosely. */
export function resolvePlace(input: unknown): ConditionsPlace | undefined {
  if (typeof input !== 'string' || input.length > 60 || !PLACE_KEY.test(input)) return undefined;
  return byKey.get(input);
}

export const placeKeys = (): string[] => [...byKey.keys()];

export const usgsPageUrl = (site: string) => `https://waterdata.usgs.gov/monitoring-location/USGS-${site}/`;
export const tideStationUrl = (id: string) => `https://tidesandcurrents.noaa.gov/stationhome.html?id=${id}`;
export const forecastPageUrl = (point: ForecastPoint) => `https://forecast.weather.gov/MapClick.php?lat=${point.lat}&lon=${point.lon}`;
