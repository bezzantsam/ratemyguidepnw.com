// Names identify places. The catalog contains no access, operator or fishing-season data.
const waHydro = 'https://app.leg.wa.gov/WAC/default.aspx?cite=173-201A-602';
const orHydro = 'https://myodfw.com/sites/default/files/2025-11/26_Fish_regs.pdf';
const olympicNps = 'https://www.nps.gov/olym/planyourvisit/fishing.htm';
const reservationSource = 'https://quinaultindiannation.com/164/About-the-Quinault-Indian-Nation';
const tribalWaters = 'https://www.quinaultindiannation.com/238/Fishing-Hunting-Regulations';
const columbia = 'https://wdfw.wa.gov/fishing/management/columbia-river/recreational';
const wdfwLakes = 'https://geodataservices.wdfw.wa.gov/arcgis/rest/services/ApplicationServices/FishWA_2014_AllLakes_PROD/MapServer/2';
const peninsula = 'wa-olympic-peninsula';
const reservation = 'wa-quinault-reservation';

function normalized(value) {
  if (typeof value !== 'string') return '';
  return value.normalize('NFKD').toLowerCase().replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ').trim().replace(/\bquinalt\b/g, 'quinault');
}

function place(state, kind, name, source, aliases = [], regionIds = [], slug = normalized(name).replaceAll(' ', '-')) {
  return {id: state.toLowerCase() + '-' + slug, state, kind, name, aliases, regionIds, source};
}

export const fishingRegions = [
  place('WA', 'region', 'Olympic Peninsula', reservationSource, ['OP', 'Olympic Peninsula region']),
  place('WA', 'reservation', 'Quinault Reservation', reservationSource, ['Quinault Indian Reservation'], [peninsula]),
  place('WA', 'region', 'Southwest Washington', 'https://wdfw.wa.gov/places-to-go/life-outdoors/southwest', ['Southwestern Washington', 'SW Washington', 'Southwest Washington lakes']),
];

function group(state, kind, source, entries, regionIds = []) {
  return entries.map(entry => {
    const [name, ...aliases] = typeof entry === 'string' ? [entry] : entry;
    return place(state, kind, name, source, aliases, regionIds);
  });
}

// These object numbers point to individual records in WDFW's named lowland lakes layer.
// County labels disambiguate common names. Spelling follows NPS for the Olympic lakes.
const lakeRecords = [
  [31242, 'Alder Lake'], [24851, 'American Lake'], [2420, 'Baker Lake'], [10989, 'Banks Lake'],
  [19253, 'Billy Clapp Lake'], [7, 'Boundary Reservoir'], [41903, 'Box Canyon Reservoir'],
  [41890, 'Bumping Lake'], [41894, 'Cle Elum Lake', 'Lake Cle Elum'], [2204, 'Curlew Lake'],
  [8352, 'Deer Lake (Stevens County)', 'Deer Lake Stevens County'], [16805, 'Dry Falls Lake'],
  [25059, 'Dusty Lake (Grant County)', 'Dusty Lake'], [14063, 'Grimes Lake'],
  [41893, 'Kachess Lake', 'Lake Kachess'], [41888, 'Keechelus Lake', 'Lake Keechelus'],
  [6093, 'Lake Cavanaugh'], [6287, 'Lake Chelan'], [11089, 'Lake Entiat'],
  [18691, 'Lake Lenore'], [39528, 'Lake Merwin', 'Merwin Reservoir'], [9066, 'Lake Pateros'],
  [15721, 'Lake Sammamish'], [3247, 'Lake Shannon'], [11304, 'Lake Spokane', 'Long Lake (Spokane River)'],
  [10030, 'Lake Stevens'], [23714, 'Lake Tapps'], [39850, 'Lake Umatilla'], [15353, 'Lake Union'],
  [38516, 'Lake Wallula'], [42943, 'Lake Washington'], [2190, 'Lake Whatcom'],
  [9269, 'Loon Lake (Stevens County)', 'Loon Lake Stevens County'], [21644, 'Mason Lake (Mason County)', 'Mason Lake'],
  [34658, 'Mayfield Lake', 'Lake Mayfield'], [16833, 'Medical Lake'], [23863, 'Moses Lake'],
  [12436, 'Newman Lake'], [61, 'Osoyoos Lake', 'Lake Osoyoos'], [845, 'Palmer Lake (Okanogan County)', 'Palmer Lake Okanogan'],
  [25729, 'Potholes Reservoir'], [34809, 'Riffe Lake'], [41887, 'Rimrock Lake'],
  [23740, 'Rock Lake (Whitman County)', 'Rock Lake Whitman County'], [87, 'Ross Lake'], [8398, 'Rufus Woods Lake'],
  [36856, 'Silver Lake (Cowlitz County)', 'Silver Lake Cowlitz County'], [10463, 'Spada Lake'],
  [22680, 'Sprague Lake'], [1133, 'Sullivan Lake'], [39070, 'Swift Reservoir'],
  [41187, 'Vancouver Lake'], [12443, 'Lake Wenatchee', 'Wenatchee Lake'],
  [39145, 'Yale Reservoir', 'Yale Lake'],
];

function borderWaters(state) {
  return [
    place(state, 'river', 'Columbia River', columbia),
    place(state, 'river-section', 'Lower Columbia River', columbia, ['Lower Columbia']),
    place(state, 'estuary', 'Columbia River estuary', columbia, ['Columbia Estuary', 'Columbia River estuary (Astoria)']),
    // The legacy captain label combines the fishery and its estuary. Buoy 10 is a specific reach.
    place(state, 'river-section', 'Buoy 10', 'https://myodfw.com/articles/10-tips-buoy-10-fishing', ['Buoy10', 'Buoy 10 / Columbia Estuary', 'Buoy 10 fishery']),
  ];
}

export const namedWaters = [
  ...borderWaters('WA'),
  ...borderWaters('OR'),
  ...group('WA', 'river', olympicNps, [
    ['Quinault River', 'Quinault mainstem'], ['Queets River', 'Queets'], ['Hoh River', 'Hoh'],
    ['Sol Duc River', 'Soleduck River', 'Sol Duc'], ['Bogachiel River', 'Bogachiel'], 'Elwha River',
    ['Quillayute River', 'Quillayute'], 'Dungeness River', 'Dosewallips River', 'Duckabush River',
  ], [peninsula]),
  place('WA', 'river', 'Calawah River', 'https://waterdata.usgs.gov/monitoring-location/USGS-12043000/', [], [peninsula]),
  place('WA', 'lake', 'Lake Crescent', 'https://www.nps.gov/olym/learn/nature/rivers-and-lakes.htm', ['Lake Crescent (Olympic Peninsula)'], [peninsula]),
  place('WA', 'lake', 'Lake Ozette', 'https://www.nps.gov/olym/planyourvisit/lake-ozette.htm', ['Ozette Lake'], [peninsula]),
  // Tacoma Power locates the Cushman project on the peninsula; Recreation.gov locates Wynoochee Lake in its Olympic National Forest.
  // https://www.mytpu.org/community-environment-parks/hydropower-natural-resources/cushman-hydro-project/
  // https://www.recreation.gov/camping/campgrounds/233384
  place('WA', 'lake', 'Lake Cushman', wdfwLakes + '/18546', [], [peninsula]),
  place('WA', 'lake', 'Wynoochee Lake', wdfwLakes + '/19679', [], [peninsula]),
  place('WA', 'lake', 'Lake Quinault', 'https://www.quinaultindiannation.com/224/Lake-Quinault', ['Quinault Lake'], [reservation, peninsula]),
  // Only these expressly qualified reaches get a reservation relationship. Whole rivers cross boundaries.
  place('WA', 'creek', 'Cook Creek (Quinault Reservation)', 'https://www.fws.gov/locations/quinault-national-fish-hatchery/fishing',
    ['Quinault Cook Creek', 'Cook Creek (Quinault Indian Reservation)', 'Cook Creek (Quinault River)'], [reservation, peninsula], 'cook-creek-quinault'),
  {...place('WA', 'river-section', 'Quinault River (Quinault Reservation)', tribalWaters,
    ['Quinault Reservation reach of the Quinault River'], [reservation, peninsula]), parentWaterId: 'wa-quinault-river'},
  {...place('WA', 'river-section', 'Queets River (Quinault Reservation)', tribalWaters,
    ['Quinault Reservation reach of the Queets River'], [reservation, peninsula]), parentWaterId: 'wa-queets-river'},
  ...group('WA', 'river', waHydro, [
    ['Kalama River', 'Kalama'], ['Cowlitz River', 'Cowlitz'], 'Toutle River', 'Lewis River',
    ['East Fork Lewis River', 'Lewis River East Fork'], 'Washougal River',
  ], ['wa-southwest-washington']),
  // The Army Corps maps the Skokomish mainstem on the southeastern peninsula. Collins and Dunne map the three southern rivers in figure 1.
  // https://www.nws.usace.army.mil/Portals/27/docs/civilworks/projects/Skok%20GI/Skokomish%20APPENDIX%20I%20-%20HTRW%20-%202015.pdf
  // https://doi.org/10.1007/BF01665371
  ...group('WA', 'river', waHydro, ['Skokomish River', 'Humptulips River', 'Satsop River', 'Wynoochee River'], [peninsula]),
  ...group('WA', 'river', waHydro, [
    'Nooksack River', 'Skagit River', 'Sauk River', 'Suiattle River', 'Cascade River', 'Stillaguamish River',
    'Snohomish River', 'Skykomish River', 'Snoqualmie River', 'Cedar River (Lake Washington)', 'Duwamish River',
    'Green River (Duwamish basin)', 'Puyallup River', 'Nisqually River',
    'Chehalis River', 'Willapa River', 'Naselle River', 'Skookumchuck River',
    'Wind River', 'Klickitat River', 'White Salmon River', ['Yakima River', 'Yakima'], 'Naches River', 'Wenatchee River',
    'Entiat River', 'Chelan River', 'Methow River', 'Okanogan River', 'Spokane River', 'Pend Oreille River',
    'Snake River', 'Grande Ronde River', 'Tucannon River', 'Walla Walla River', 'Palouse River', 'Deschutes River',
  ]),
  place('WA', 'river', 'Sammamish River', 'https://kingcounty.gov/en/dept/dnrp/nature-recreation/environment-ecology-conservation/flood-services/flooding-in-king-county-watersheds/sammamish-watershed'),
  ...group('WA', 'river', 'https://www.nps.gov/laro/planyourvisit/park-brochure.htm', ['Sanpoil River', 'Kettle River']),
  place('WA', 'creek', 'Icicle Creek', 'https://www.ecology.wa.gov/ecologys-work-near-you/river-basins-groundwater/icicle-creek-strategy', ['Icicle River']),
  place('WA', 'river-section', 'Klickitat River mouth', waHydro),
  place('WA', 'river-section', 'Hanford Reach', 'https://www.fws.gov/refuge/hanford-reach', ['Hanford Reach of the Columbia River']),
  place('WA', 'river-section', 'Brewster Pool', 'https://wdfw.wa.gov/fishing/regulations/emergency-rules/chinook-salmon-fishing-opens-above-wells'),
  ...lakeRecords.map(([record, name, ...aliases]) => place('WA', name.includes('Reservoir') ? 'reservoir' : 'lake', name, wdfwLakes + '/' + record, aliases)),
  place('WA', 'reservoir', 'Lake Roosevelt', 'https://wdfw.wa.gov/fishing/locations/lowland-lakes/franklin-roosevelt-lake', ['Franklin Roosevelt Lake', 'Franklin D. Roosevelt Lake']),
  place('WA', 'reservoir', 'Evergreen Reservoir', 'https://wdfw.wa.gov/fishing/locations/lowland-lakes/evergreen-lake', ['Evergreen Lake']),
  place('WA', 'lake', 'Drano Lake', 'https://wdfw.wa.gov/fishing/locations/lowland-lakes/drano-lake'),
  ...group('WA', 'marine', 'https://wdfw.wa.gov/fishing/locations/marine-areas', ['Puget Sound', 'Strait of Juan de Fuca', 'Pacific Ocean']),
  place('WA', 'estuary', 'Grays Harbor', 'https://wdfw.wa.gov/fishing/locations/marine-areas/grays-harbor'),
  ...group('OR', 'river', orHydro, [
    ['Wilson River', 'Wilson'], 'Alsea River', 'Chetco River', 'Clackamas River', 'Coos River',
    'Coquille River', 'Crooked River', 'Deschutes River', 'Elk River', 'Fall River', 'Grande Ronde River',
    'John Day River', 'Kilchis River', 'Klamath River', 'McKenzie River', 'Middle Fork Willamette River',
    'Nehalem River', 'Nestucca River', ['North Santiam River', 'North Fork Santiam River'], 'North Umpqua River',
    'Owyhee River', 'Rogue River', 'Sandy River', 'Santiam River', 'Siletz River', 'Siuslaw River', 'Sixes River',
    'Snake River', ['South Fork Coquille River', 'Coquille River South Fork'], 'South Umpqua River', 'Trask River',
    'Umpqua River', 'Wallowa River', 'Willamette River', 'Williamson River', 'Yaquina River',
  ]),
  place('OR', 'river-section', 'Lower Deschutes River', orHydro),
  place('OR', 'channel', 'Multnomah Channel', orHydro),
  place('OR', 'creek', 'Cook Creek (Nehalem River)', 'https://www.oregon.gov/oprd/BWT/Pages/SSW-list.aspx', ['Nehalem Cook Creek', 'Cook Creek (Tillamook County)'], [], 'cook-creek-nehalem'),
  place('OR', 'creek', 'Lake Creek (Siuslaw River)', 'https://myodfw.com/articles/65-places-go-fishing-lane-county', ['Lake Creek (Siuslaw)']),
  place('OR', 'river', 'Smith River (Umpqua basin)', orHydro, ['Smith River (Umpqua)']),
  ...group('OR', 'lake', orHydro, ['East Lake', ['Upper Klamath Lake', 'Klamath Lake']]),
  place('OR', 'lake', 'Three Creeks Lake', 'https://myodfw.com/sites/default/files/2026-04/50_in_60_bend.pdf', ['Three Creek Lake']),
  ...group('OR', 'reservoir', orHydro, ['Crane Prairie Reservoir', 'Lake Billy Chinook']),
  ...group('OR', 'bay', orHydro, ['Tillamook Bay', 'Nehalem Bay', 'Nestucca Bay', 'Alsea Bay', 'Coos Bay']),
  place('OR', 'bay', 'Winchester Bay', 'https://www.oregon.gov/deq/FilterDocs/320umpqua.pdf'),
  place('OR', 'estuary', 'Umpqua River estuary', 'https://myodfw.com/articles/where-crab-clam-umpqua-river-estuary', ['Umpqua Bay']),
  place('OR', 'estuary', 'Siuslaw River estuary', 'https://myodfw.com/articles/where-crab-and-clam-siuslaw-river', ['Siuslaw Bay']),
  place('OR', 'marine', 'Pacific Ocean', orHydro, ['Pacific Ocean / Oregon Coast']),
];

const allPlaces = [...namedWaters, ...fishingRegions];
const waterIds = new Map(namedWaters.map(water => [water.id, water]));
const placeIds = new Map(allPlaces.map(entry => [entry.id, entry]));
const exactNames = new Map();
const regionNames = new Map();
const searchTerms = new Map();
for (const entry of allPlaces) {
  const terms = [...new Set([entry.id, entry.name, ...entry.aliases].map(normalized))];
  searchTerms.set(entry.id, terms);
  for (const term of terms) {
    if (!exactNames.has(term)) exactNames.set(term, []);
    exactNames.get(term).push(entry);
  }
}
for (const region of fishingRegions) regionNames.set(region.id, searchTerms.get(region.id));

// Display one shared choice while keeping the original jurisdiction and reach in saved trips.
const sharedByTerm = new Map();
const sharedAliasSets = new Map();
for (const state of ['OR', 'WA']) {
  for (const [slug, name] of [
    ['columbia-river', 'Columbia River'], ['lower-columbia-river', 'Columbia River'],
    ['columbia-river-estuary', 'Columbia River'], ['buoy-10', 'Buoy 10'],
  ]) {
    const place = waterIds.get(state.toLowerCase() + '-' + slug);
    const aliases = sharedAliasSets.get(name) ?? new Set();
    for (const term of [place.name, ...place.aliases]) {
      sharedByTerm.set(normalized(term), name);
      aliases.add(term);
    }
    sharedByTerm.set(normalized(place.id), name);
    sharedAliasSets.set(name, aliases);
  }
}

export const sharedWaterNames = [...sharedAliasSets.keys()];
export function sharedWaterName(value) {
  if (typeof value !== 'string' || !/columbia|buoy/i.test(value)) return undefined;
  return sharedByTerm.get(normalized(value));
}
export function sharedWaterPlace(name, state) {
  if (!sharedAliasSets.has(name)) return undefined;
  return waterIds.get(state.toLowerCase() + '-' + normalized(name).replaceAll(' ', '-'));
}
export function sharedWaterAliases(name) {
  return [...(sharedAliasSets.get(name) ?? [])];
}
export function selectableNamedWaters(state, query) {
  const matches = new Map();
  for (const place of searchNamedWaters(state, query)) {
    const shared = sharedWaterName(place.id);
    const visible = shared ? sharedWaterPlace(shared, state) : place;
    matches.set(visible.id, visible);
  }
  return [...matches.values()];
}

export function namedWaterById(id) {
  return waterIds.get(id);
}

export function fishingPlaceById(id) {
  return placeIds.get(id);
}

export function resolveFishingPlace(value, state) {
  const matches = exactNames.get(normalized(value)) ?? [];
  const scoped = state === undefined ? matches : matches.filter(entry => entry.state === state);
  return scoped.length === 1 ? scoped[0] : undefined;
}

function search(entries, state, query, includeRegionMatches) {
  const terms = normalized(query).split(' ').filter(Boolean);
  const phrase = terms.join(' ');
  const matches = [];
  for (const entry of entries) {
    if (entry.state !== state) continue;
    const labels = searchTerms.get(entry.id);
    let rank = 0;
    if (phrase && !labels.includes(phrase)) {
      if (labels.some(label => label.startsWith(phrase))) rank = 1;
      else if (labels.some(label => terms.every(term => label.includes(term)))) rank = 2;
      else if (includeRegionMatches && entry.regionIds.some(id => regionNames.get(id)?.some(label => label === phrase))) rank = 3;
      else continue;
    }
    matches.push({entry, rank});
  }
  return matches.sort((a, b) => a.rank - b.rank || a.entry.name.localeCompare(b.entry.name)).map(match => match.entry);
}

export function searchNamedWaters(state, query) {
  return search(namedWaters, state, query, true);
}

export function searchFishingRegions(state, query) {
  return search(fishingRegions, state, query, true);
}
