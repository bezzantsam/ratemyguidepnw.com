// Storage accepts old IDs. Selectors and summaries use the display helpers below.
const option = (kind, id, label, ...aliases) =>
  Object.freeze({kind, id, label, aliases: Object.freeze(aliases)});

// Model names describe the holder itself. A mount or extension does not identify it.
const holder = (id, label, source, ...aliases) => Object.freeze({...option('gear', id, label, ...aliases), source});
export const trollingRodHolderModels = Object.freeze([
  holder('folbe-advantage', 'Folbe Advantage', 'https://folbe.com/products/advantage-rod-holder-no-mount',
    'Folbe Advantage rod holder'),
  holder('folbe-advantage-jr', 'Folbe Advantage Jr.', 'https://folbe.com/products/folbe-f075-advantage-jr-rod-holder-pedestal-mount',
    'Folbe JR Advantage', 'Folbe Advantage Junior', 'Folbe Advantage Jr rod holder', 'Folbe JR Advantage rod holder'),
  holder('scotty-striker', 'Scotty Striker', 'https://scotty.com/product-category/rod-holders/striker/',
    'Scotty Striker rod holder', 'Scotty 239 Striker', 'Scotty 240 Striker'),
  holder('tempress-fish-on-original', 'TEMPRESS Original Fish-On!', 'https://store.tempress.com/products/The-Original-Fish-On-%C2%AE-Rod-Holder-Single-Pack-p1527605',
    'Original Fish-On rod holder', 'TEMPRESS Original Fish-On rod holder', 'TEMPRESS 72012'),
]);
const holderModelIds = new Set(trollingRodHolderModels.map(item => item.id));

export const fishingOptions = Object.freeze([
  option('method', 'trolling', 'Trolling', 'on the troll', 'troll fishing'),
  option('method', 'backtrolling', 'Backtrolling', 'back trolling', 'back-trolling', 'hot-shotting', 'pulling plugs'),
  option('method', 'jigging', 'Jigging', 'jig fishing', 'jigging lures'),
  option('method', 'vertical-jigging', 'Vertical jigging', 'vertical jigs', 'dropping iron'),
  option('method', 'squid-jigging', 'Squid jigging', 'squidding', 'squid jig fishing'),
  option('method', 'deep-dropping', 'Deep dropping', 'deep-drop fishing', 'deep dropping'),
  option('method', 'bottom-fishing', 'Bottom fishing', 'bottomfishing', 'bottom-fishing', 'fishing the bottom'),
  option('method', 'dory-fishing', 'Dory fishing', 'dory', 'dories', 'fishing from a dory'),
  option('method', 'mooching', 'Mooching', 'salmon mooching', 'mooch fishing'),
  option('method', 'casting-lures', 'Casting lures', 'cast and retrieve', 'lure casting'),
  option('method', 'live-bait-fishing', 'Live-bait fishing', 'live bait', 'livebait fishing'),
  option('method', 'float-fishing', 'Float fishing', 'bobber fishing', 'fishing under a float'),
  option('method', 'drift-fishing', 'Drift fishing', 'drifting bait', 'river drift fishing'),
  option('method', 'side-drifting', 'Side drifting', 'side-drifting', 'sidedrifting'),
  option('method', 'back-bouncing', 'Back bouncing', 'backbouncing', 'back-bouncing'),
  option('method', 'plunking', 'Plunking', 'river plunking'),
  option('method', 'fly-fishing', 'Fly fishing', 'fly-fishing', 'flyfishing'),
  option('method', 'dry-fly-fishing', 'Dry-fly fishing', 'dry fly', 'dry flies'),
  option('method', 'nymphing', 'Nymphing', 'nymph fishing'),
  option('method', 'swinging-flies', 'Swinging flies', 'swing fishing', 'fly swinging'),
  option('method', 'pot-fishing', 'Pot fishing', 'setting pots', 'trap fishing', 'potting'),
  option('method', 'crab-ring-fishing', 'Crab ring fishing', 'ring crabbing', 'crab rings'),
  option('method', 'clam-digging', 'Clam digging', 'digging clams'),
  option('gear', 'electric-fishing-reels', 'Electric reels', 'electric fishing reels', 'power-assist reels', 'electric assist reels', 'powered fishing reels'),
  option('gear', 'downriggers', 'Downriggers', 'downrigger', 'down rigger',
    'manual downriggers', 'hand-crank downriggers', 'manual downrigger',
    'electric downriggers', 'power downriggers', 'electric downrigger'),
  option('gear', 'trolling-rod-holders', 'Trolling rod holders', 'trolling rod holder',
    'salmon trolling rod holder', 'salmon trolling rod holders', 'rod holder for trolling', 'rod holders for trolling'),
  ...trollingRodHolderModels,
  option('gear', 'offshore-outboard-bracket', 'Offshore outboard bracket', 'offshore bracket', 'offshore brackets',
    'offshore motor bracket', 'offshore engine bracket', 'offshore outboard motor bracket'),
  option('gear', 'manual-downriggers', 'Manual downriggers', 'hand-crank downriggers', 'manual downrigger'),
  option('gear', 'electric-downriggers', 'Electric downriggers', 'power downriggers', 'electric downrigger'),
  option('gear', 'pot-pullers', 'Pot pullers', 'trap hauler', 'trap puller', 'crab pot puller', 'shrimp pot puller', 'prawn pot puller'),
  option('gear', 'electric-pot-pullers', 'Electric pot pullers', 'electric trap hauler', 'electric crab pot puller', 'electric shrimp puller', 'electric prawn puller', 'electric pot puller', 'automatic pot puller', 'automatic pot pullers'),
  option('gear', 'manual-pot-pullers', 'Manual pot pullers', 'manual trap puller', 'manual line hauler'),
  option('gear', 'crab-pots', 'Crab pots', 'crab trap', 'crab pot'),
  option('gear', 'shrimp-pots', 'Shrimp pots', 'prawn pots', 'shrimp traps', 'prawn traps'),
  option('gear', 'crab-rings', 'Crab rings', 'crab ring', 'ring net', 'crabbing ring'),
  option('gear', 'clam-guns', 'Clam guns', 'clam tube', 'clam gun'),
  option('gear', 'clam-shovels', 'Clam shovels', 'clam shovel', 'razor clam shovel'),
  option('gear', 'clam-rakes', 'Clam rakes', 'clam rake', 'shellfish rake'),
  option('gear', 'fly-tackle', 'Fly tackle', 'fly rods', 'fly rods and reels'),
  option('gear', 'two-handed-fly-rods', 'Two-handed fly rods', 'Spey rods', 'double-handed fly rods', 'two hand fly rods'),
  option('gear', 'spinning-tackle', 'Spinning tackle', 'spinning rod and reel', 'spinning gear'),
  option('gear', 'baitcasting-tackle', 'Baitcasting tackle', 'baitcasting setup', 'baitcaster', 'baitcasting rod and reel'),
  option('gear', 'squid-jigs', 'Squid jigs', 'squid jig'),
  option('gear', 'fishfinders', 'Fish finder', 'fishfinders', 'fish finders', 'sonar', 'fishfinder'),
  option('gear', 'gps-anchor', 'GPS anchor (Spot-Lock)', 'GPS anchor', 'GPS anchoring', 'Spot-Lock', 'SpotLock',
    'Minn Kota Spot-Lock', 'Garmin Anchor Lock', 'Garmin Force Anchor Lock', 'Lowrance Ghost Anchor Mode',
    'MotorGuide Pinpoint GPS', 'Pinpoint GPS Anchor', 'Skyhook', 'Sky Hook', 'Mercury Skyhook', 'Mercury Sky Hook'),
  option('gear', 'forward-facing-sonar', 'Forward-facing sonar (LiveScope)', 'forward-facing sonar',
    'LiveScope', 'live scope', 'Garmin LiveScope', 'ActiveTarget', 'active target', 'Lowrance ActiveTarget',
    'ActiveTarget 2', 'Active Target 2', 'Lowrance ActiveTarget 2', 'ActiveTarget 2 XL',
    'MEGA Live', 'megalive', 'Humminbird MEGA Live', 'MEGA Live 2', 'Humminbird MEGA Live 2', 'live sonar'),
  option('gear', 'marine-radar', 'Marine radar', 'boat radar', 'radar', 'Raymarine Quantum radar',
    'Raymarine Quantum 2 radar', 'Simrad HALO radar', 'Simrad HALO20 radar', 'Simrad HALO24 radar'),
  option('gear', 'marine-autopilot', 'Marine autopilot', 'autopilot', 'auto pilot', 'boat autopilot',
    'outboard autopilot', 'kicker autopilot', 'hydraulic autopilot'),
  option('gear', 'thermal-camera', 'Thermal camera', 'marine thermal camera', 'thermal imaging camera',
    'FLIR M232', 'FLIR M332', 'FLIR M364', 'FLIR M364C', 'FLIR M400'),
]);

const comfortOptions = [
  option('gear', 'covered-boat', 'Covered boat', 'covered vessel', 'boat with cover'),
  option('gear', 'heated-boat', 'Heated boat', 'heated vessel', 'boat with heat'),
  option('gear', 'onboard-restroom', 'Onboard toilet (head)', 'restroom', 'bathroom', 'marine head', 'onboard head', 'toilet', 'onboard toilet', 'onboard bathroom', 'onboard restroom'),
];
const retiredMethods = new Set(['pot-fishing','crab-ring-fishing','clam-digging']);
const allOptions = [...fishingOptions, ...comfortOptions];
const byId = new Map(allOptions.map(item => [item.id, item]));
const group = (id,label,ids) => Object.freeze({id,label,options:Object.freeze(ids.map(id => byId.get(id)))});
export const fishingGearGroups = Object.freeze([
  group('electronics','Electronics',['forward-facing-sonar','fishfinders','gps-anchor','marine-radar','thermal-camera','marine-autopilot']),
  group('fishing-gear','Fishing gear',['downriggers','electric-fishing-reels','trolling-rod-holders','offshore-outboard-bracket']),
  group('rod-holder-models','Trolling rod holder models',trollingRodHolderModels.map(item => item.id)),
  group('boat-comfort','Boat comfort',['covered-boat','heated-boat','onboard-restroom']),
]);
const tripGear = Object.freeze(fishingGearGroups.filter(group => group.id !== 'boat-comfort').flatMap(group => group.options));
const publicGear = Object.freeze(fishingGearGroups.flatMap(group => group.options));
const displayGearIds = new Set(publicGear.map(item => item.id));
const downriggerVariants = new Set(['manual-downriggers','electric-downriggers']);
const choices = {
  method: Object.freeze(fishingOptions.filter(item => item.kind === 'method' && !retiredMethods.has(item.id))),
  gear: publicGear,
};
const allChoices = Object.freeze([...choices.method, ...choices.gear]);

export function selectableFishingOptions(kind) {
  return kind === undefined ? allChoices : choices[kind];
}

export function selectableTripGearOptions() {
  return tripGear;
}

// Only pass the vessel actually linked to the trip.
export function vesselComfortGearIds(vessel) {
  const ids = [];
  if (vessel?.covered === true) ids.push('covered-boat');
  if (vessel?.heated === true) ids.push('heated-boat');
  return ids;
}

function displayId(item) {
  if (item.kind === 'method') return retiredMethods.has(item.id) ? undefined : item.id;
  if (downriggerVariants.has(item.id)) return 'downriggers';
  return displayGearIds.has(item.id) ? item.id : undefined;
}

export function projectFishingOptionIds(ids, kind) {
  const result = new Set();
  for (const id of ids) {
    const item = byId.get(id);
    if (item?.kind !== kind) continue;
    const projected = displayId(item);
    if (projected) result.add(projected);
  }
  return [...result];
}

// Keep author selections exact. Only a search for the broader equipment category expands.
export function matchingFishingGearIds(ids) {
  const gear = projectFishingOptionIds(ids, 'gear');
  if (gear.some(id => holderModelIds.has(id)) && !gear.includes('trolling-rod-holders')) gear.push('trolling-rod-holders');
  return gear;
}

export function projectFishingTripTargets(species, methodIds) {
  const targets = new Set(species);
  if (methodIds.includes('clam-digging')) targets.add('Clamming');
  if (methodIds.includes('crab-ring-fishing')) targets.add('Crabbing');
  return [...targets];
}

const normalizeAlias = value => value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const lookup = {method: new Map(), gear: new Map()};
for (const item of allOptions) {
  for (const alias of item.aliases) lookup[item.kind].set(normalizeAlias(alias), item);
}
for (const item of allOptions) {
  for (const name of [item.id, item.label]) lookup[item.kind].set(normalizeAlias(name), item);
}

function findOption(value, kind) {
  const key = normalizeAlias(value);
  if (kind) return lookup[kind].get(key);
  return lookup.gear.get(key) ?? lookup.method.get(key);
}

export function resolveFishingOptionId(value, kind) {
  const item = findOption(value, kind);
  return item ? displayId(item) : undefined;
}

// The brand alone is a search shortcut, not an equipment identity.
export function resolveFishingSearchOptionId(value, kind) {
  if (kind !== 'method' && normalizeAlias(value) === 'flir') return 'thermal-camera';
  return resolveFishingOptionId(value, kind);
}

export function isRetiredFishingOption(value, kind) {
  const item = findOption(value, kind);
  return item !== undefined && displayId(item) === undefined;
}

const methodIds = new Set(fishingOptions.filter(item => item.kind === 'method').map(item => item.id));
const gearIds = new Set(fishingOptions.filter(item => item.kind === 'gear').map(item => item.id));
// Saved trips and links still use these IDs even though the pickers no longer offer them.
const legacyGearIds = new Set(['clam-guns', 'clam-shovels', 'clam-rakes']);

export function isLegacyFishingGear(id) {
  return legacyGearIds.has(id);
}

function validIds(ids, catalog) {
  return Array.isArray(ids) && ids.length <= catalog.size &&
    ids.every(id => typeof id === 'string' && catalog.has(id)) &&
    new Set(ids).size === ids.length;
}

export function validFishingSelection(methods, gear) {
  return validIds(methods, methodIds) && validIds(gear, gearIds);
}

export function validDraft(value) {
  return value !== null && typeof value === 'object' &&
    Object.keys(value).length === 3 && Number.isSafeInteger(value.revision) &&
    value.revision >= 0 && value.revision <= 2147483647 &&
    validFishingSelection(value.methodIds, value.gearIds);
}
