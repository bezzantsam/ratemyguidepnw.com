// Product IDs identify the equipment someone selected on a trip. Family names,
// brands and category vocabulary are for browsing and do not identify a model.
function product(categoryId, id, brand, model, source, aliases = [], keywords = []) {
  return Object.freeze({
    id, categoryId, brand, model, source,
    aliases: Object.freeze(aliases),
    keywords: Object.freeze(keywords),
  });
}

export const marineElectronicsCatalog = Object.freeze([
  product('forward-facing-sonar', 'garmin-livescope-plus', 'Garmin', 'LiveScope Plus (LVS34)',
    'https://www.garmin.com/en-US/p/806410/',
    ['LiveScope Plus', 'LVS34', 'LiveScope Plus System'], ['LiveScope']),
  product('forward-facing-sonar', 'garmin-livescope-xr', 'Garmin', 'LiveScope XR (LVS62)',
    'https://www.garmin.com/en-US/p/814866/pn/010-02719-00/',
    ['LiveScope XR', 'LVS62', 'LiveScope XR System'], ['LiveScope']),
  product('forward-facing-sonar', 'garmin-livescope-2', 'Garmin', 'LiveScope 2 (LVS44)',
    'https://www.garmin.com/en-US/p/1908313/pn/010-03899-10/',
    ['LiveScope 2', 'LVS44'], ['LiveScope']),
  product('forward-facing-sonar', 'garmin-livescope-2-hd', 'Garmin', 'LiveScope 2 HD (LVS42HD)',
    'https://www.garmin.com/en-US/p/1908376/pn/010-03899-00/',
    ['LiveScope 2 HD', 'LVS42HD'], ['LiveScope']),
  product('forward-facing-sonar', 'humminbird-mega-live-2', 'Humminbird', 'MEGA Live 2',
    'https://humminbird.johnsonoutdoors.com/us/shop/accessories/mega-live/mega-live-2-forward-facing-sonar',
    ['MEGA Live 2 Forward-Facing Sonar'], ['MEGA Live']),
  product('forward-facing-sonar', 'lowrance-activetarget-2', 'Lowrance', 'ActiveTarget 2',
    'https://www.lowrance.com/products/transducers/activetarget-2/active-target-2/',
    [], ['ActiveTarget']),
  product('forward-facing-sonar', 'lowrance-activetarget-2-xl', 'Lowrance', 'ActiveTarget 2 XL',
    'https://www.lowrance.com/lowrance/type/sonar-transducers/activetarget-2-xl/',
    [], ['ActiveTarget']),

  product('fishfinders', 'garmin-striker-vivid-7sv', 'Garmin', 'STRIKER Vivid 7sv',
    'https://www.garmin.com/en-US/p/739042/', [], ['STRIKER', 'STRIKER Vivid']),
  product('fishfinders', 'garmin-echomap-uhd2-93sv', 'Garmin', 'ECHOMAP UHD2 93sv',
    'https://www8.garmin.com/marine/PDF/master.pdf', [], ['ECHOMAP', 'ECHOMAP UHD2']),
  product('fishfinders', 'humminbird-helix-7-mega-di-g4', 'Humminbird', 'HELIX 7 CHIRP MEGA DI GPS G4',
    'https://humminbird.johnsonoutdoors.com/us/shop/fish-finders/helix/helix-7-chirp-mega-di-gps-g4',
    [], ['HELIX', 'HELIX 7']),
  product('fishfinders', 'lowrance-eagle-7-tripleshot-hd', 'Lowrance', 'Eagle 7 with TripleShot HD',
    'https://www.lowrance.com/lowrance/type/fishfinders-chartplotters/eagle-7-tripleshot-hd-amer/',
    ['Eagle 7 TripleShot HD'], ['Eagle', 'Eagle 7']),
  product('fishfinders', 'lowrance-hds-9-live-active-imaging', 'Lowrance', 'HDS-9 LIVE with Active Imaging 3-in-1',
    'https://www.lowrance.com/products/fish-finders/hds-live/hds-9-live-amer-xd-ai-3-in-1-b7da4d6d/',
    [], ['HDS LIVE', 'HDS-9 LIVE']),
  product('fishfinders', 'furuno-fcv-628', 'Furuno', 'FCV-628',
    'https://www.furunousa.com/en/products/fcv628'),

  product('marine-autopilot', 'garmin-reactor-40-hydraulic', 'Garmin', 'Reactor 40 Hydraulic Autopilot',
    'https://support.garmin.com/en-US/?faq=xWPnZYcgFY13z34jiPsX97',
    ['Reactor 40 Hydraulic'], ['Reactor', 'Reactor 40']),
  product('marine-autopilot', 'garmin-reactor-40-kicker', 'Garmin', 'Reactor 40 Kicker Autopilot',
    'https://support.garmin.com/en-US/?faq=xWPnZYcgFY13z34jiPsX97',
    ['Reactor 40 Kicker'], ['Reactor', 'Reactor 40']),
  product('marine-autopilot', 'raymarine-ev-150', 'Raymarine', 'EV-150 Power Pilot',
    'https://www.raymarine.com/en-us/our-products/boat-autopilots/autopilot-packs/ev-150-power-pilot',
    ['EV-150', 'Evolution EV-150'], ['Evolution']),
  product('marine-autopilot', 'simrad-drivepilot-hydraulic', 'Simrad', 'DrivePilot Hydraulic-Steer Pack',
    'https://www.simrad-yachting.com/simrad/series/nac-autopilot-computers/drivepilot-hydraulic-pack/',
    [], ['DrivePilot']),
  product('marine-autopilot', 'lowrance-outboard-pilot-hydraulic', 'Lowrance', 'Outboard Pilot Hydraulic Pack',
    'https://www.lowrance.com/products/autopilots/outboard-pilot-hydraulic-pack/', [], ['Outboard Pilot']),
  product('marine-autopilot', 'furuno-navpilot-300', 'Furuno', 'NAVpilot-300',
    'https://www.furuno.com/en/products/autopilot/navpilot-300/index.html', [], ['NAVpilot']),

  product('marine-radar', 'raymarine-quantum-2', 'Raymarine', 'Quantum 2 (Q24D)',
    'https://www.raymarine.com/en-us/our-products/marine-radar/quantum/quantum-2-q24d-radome',
    ['Quantum 2', 'Q24D'], ['Quantum']),
  product('marine-radar', 'simrad-halo20', 'Simrad', 'HALO20 Radar',
    'https://www.simrad-yachting.com/simrad/series/halo-radar/', ['HALO20'], ['HALO']),
  product('marine-radar', 'simrad-halo20-plus', 'Simrad', 'HALO20+ Radar',
    'https://www.simrad-yachting.com/simrad/type/radar/halo20simradradar-7de21bf2/',
    ['HALO20+'], ['HALO']),
  product('marine-radar', 'simrad-halo24', 'Simrad', 'HALO24 Radar',
    'https://www.simrad-yachting.com/simrad/series/halo-radar/', ['HALO24'], ['HALO']),

  product('thermal-camera', 'flir-m232', 'FLIR', 'M232',
    'https://marine.flir.com/en-us/marine-cameras/fixed-mount/flir-m232'),
  product('thermal-camera', 'flir-m364c', 'FLIR', 'M364C',
    'https://marine.flir.com/en-us/marine-cameras/fixed-mount/flir-m364c'),

  product('gps-anchor', 'minn-kota-ultrex-quest', 'Minn Kota', 'Ultrex QUEST',
    'https://minnkota.johnsonoutdoors.com/us/shop/freshwater-trolling-motors/ultrex',
    [], ['Ultrex', 'Spot-Lock']),
  product('gps-anchor', 'minn-kota-riptide-terrova-quest', 'Minn Kota', 'Riptide Terrova QUEST',
    'https://minnkota.johnsonoutdoors.com/us/shop/saltwater-trolling-motors/riptide-terrova',
    [], ['Riptide Terrova', 'Spot-Lock']),
  product('gps-anchor', 'garmin-force-kraken', 'Garmin', 'Force Kraken',
    'https://www8.garmin.com/manuals/webhelp/GUID-B3BCDA2E-E3B8-4864-840E-DA1DB2C5C670/EN-US/GUID-86396A06-E8A7-4E7B-97F5-A638D9DBAB49.html',
    ['Force Kraken Trolling Motor'], ['Anchor Lock']),
  product('gps-anchor', 'mercury-skyhook', 'Mercury', 'Skyhook Digital Anchor',
    'https://www.mercurymarine.com/us/en/lifestyle/dockline/mercury-mercruiser-the-leader-in-sterndrive-innovation',
    ['Skyhook'], ['Mercury Marine']),
]);

// Keep trademarked family and feature names on their own products. A generic
// category lookup should never claim that every live sonar is a Garmin LiveScope.
const categoryTerms = {
  'forward-facing-sonar': ['forward-facing sonar', 'forward looking live sonar', 'live sonar', 'FFS', 'sonar'],
  fishfinders: ['fish finder', 'fish finders', 'fishfinder', 'fishfinders', 'traditional sonar', 'conventional sonar', 'depth finder', 'sonar'],
  'marine-autopilot': ['marine autopilot', 'boat autopilot', 'autopilot', 'auto pilot'],
  'marine-radar': ['marine radar', 'boat radar', 'radar'],
  'thermal-camera': ['thermal camera', 'marine thermal camera', 'thermal imaging', 'thermal'],
  'gps-anchor': ['GPS anchor', 'GPS anchoring', 'digital anchor', 'position hold'],
};

function words(value) {
  return typeof value === 'string'
    ? value.normalize('NFD').toLowerCase().replace(/\+/g, ' plus ').replace(/[^a-z0-9]+/g, ' ').trim()
    : '';
}

const normalized = value => words(value).replaceAll(' ', '');

const brandPhrases = [...new Set(marineElectronicsCatalog.map(row => words(row.brand)))];
const categoryPhrases = [...new Set(Object.values(categoryTerms).flat().map(words))]
  .sort((a, b) => b.length - a.length);
const byId = new Map(marineElectronicsCatalog.map(row => [row.id, row]));
const exactLookup = new Map();
const searchTermsById = new Map();
const searchKeysById = new Map();
for (const row of marineElectronicsCatalog) {
  const withBrand = name => row.brand + ' ' + name;
  const names = [row.model, ...row.aliases];
  const identity = [row.id, ...names, ...names.map(withBrand)];
  for (const key of new Set(identity.map(normalized))) {
    const matches = exactLookup.get(key) ?? [];
    matches.push(row);
    exactLookup.set(key, matches);
  }

  const categories = categoryTerms[row.categoryId];
  const terms = [...names, ...row.keywords, ...categories];
  const searchTerms = [...new Set([row.id, row.brand, ...terms, ...terms.map(withBrand)])];
  searchTermsById.set(row.id, Object.freeze(searchTerms));
  searchKeysById.set(row.id, [row.id, ...terms].map(normalized));
}

/** Use only stored catalog IDs to project public evidence. */
export function getMarineElectronicsProduct(id) {
  return byId.get(id);
}

/** Resolve a single explicit model. A family, category or brand stays unspecified. */
export function matchMarineElectronicsProduct(text, categoryId) {
  const matches = exactLookup.get(normalized(text)) ?? [];
  const scoped = categoryId === undefined ? matches : matches.filter(row => row.categoryId === categoryId);
  return scoped.length === 1 ? scoped[0] : undefined;
}

export function marineElectronicsSearchTerms(id) {
  return searchTermsById.get(id) ?? [];
}

/** Browse by partial model, family, brand, or brand and category. */
export function searchMarineElectronics(query = '', categoryId) {
  if (typeof query !== 'string') return [];
  let remaining = ' ' + words(query) + ' ';
  if (!remaining.trim() && query.trim()) return [];
  const brand = brandPhrases.find(phrase => remaining.includes(' ' + phrase + ' '));
  if (brand) remaining = remaining.replace(' ' + brand + ' ', ' ');
  const category = categoryPhrases.find(phrase => remaining.includes(' ' + phrase + ' '));
  if (category) remaining = remaining.replace(' ' + category + ' ', ' ');
  const key = normalized(remaining);
  return marineElectronicsCatalog.filter(row => {
    if (categoryId !== undefined && row.categoryId !== categoryId) return false;
    if (brand && words(row.brand) !== brand) return false;
    if (category && !categoryTerms[row.categoryId].some(term => words(term) === category)) return false;
    return !key || searchKeysById.get(row.id).some(term => term.includes(key)) ||
      (!brand && normalized(row.brand).includes(key));
  });
}
