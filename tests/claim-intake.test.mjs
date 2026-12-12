// Patch 32: claim intake ("Your business & where you fish") on top of migration 28's per-claim payload.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
  amenityFacts, amenityNamePhrases, amenityQueryFacts, amenitiesMatch, amenitySummary, canonicalHomePort, maxAmenitiesBytes,
  maxWaters, methodChoices, monthChoices, monthRanges, normalizeAmenities, normalizeWebsite, speciesChoices, tripLengths, tripStyles,
  validAmenities, validAmenitiesInput, validWebsite, waterChoices, waterIdPattern, waterNames, websitePattern,
} from '../lib/guide-amenities/schema.mjs';
import {handleGuideAmenities, parsePublicProfile} from '../lib/guide-amenities/handler.mjs';
import {createAmenitiesIndex} from '../lib/guide-amenities/server.mjs';
import {namedWaters} from '../lib/trip-features/waters.mjs';
import {selectableFishingOptions} from '../lib/captain-fishing/catalog.mjs';
import {selectableSpeciesLabels} from '../lib/trip-features/catalog.mjs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const sql = read('../supabase/review-candidates/32-claim-intake.sql');
const dryRun = read('../supabase/review-candidates/32-test.sql');
const rovaSql = read('../supabase/review-candidates/32-rova-backfill.sql');
const nordlingSql = read('../supabase/review-candidates/32-nordling-backfill.sql');
const squash = s => s.replace(/\s+/g, '');
const quoted = list => list.map(v => `'${v.replace(/'/g, "''")}'`).join(',');

const rova = {businessName: "Rova's Guide Service", legalName: 'Riverman Guide Service LLC',
  waters: ['or-columbia-river', 'or-alsea-river', 'or-nestucca-river', 'or-siletz-river', 'or-siuslaw-river', 'or-willamette-river']};
const intake = {...rova, homePort: 'Lincoln City', species: ['Chinook Salmon', 'Steelhead'], tripStyles: ['drift-boat'],
  methods: ['side-drifting', 'plunking'], months: ['jan', 'feb', 'mar', 'nov', 'dec'], tripLengths: ['full-day'], yearsGuiding: 20};

// ---------- validation ----------
test('new fields: types, limits and pinned lists', () => {
  assert.equal(validAmenities(intake), true);
  assert.equal(validAmenitiesInput(intake), true);
  for (const bad of [{businessName: 'x'.repeat(121)}, {legalName: ''}, {homePort: 'x'.repeat(81)}, {watersOther: 'x'.repeat(201)},
    {speciesOther: 'x'.repeat(121)}, {businessName: 'see www.rova.example'}, {homePort: 'call 503-555-0100'},
    {waters: []}, {waters: ['or-siletz-river', 'or-siletz-river']}, {waters: ['ca-klamath-river']}, {waters: ['OR-Siletz-River']},
    {waters: 'or-siletz-river'}, {species: ['Marlin']}, {species: []}, {methods: ['dynamite']}, {tripStyles: ['yacht']},
    {months: ['january']}, {tripLengths: ['week']}, {yearsGuiding: 0}, {yearsGuiding: 71}, {yearsGuiding: 2.5}, {yearsGuiding: '20'}]) {
    assert.equal(validAmenities(bad), false, JSON.stringify(bad));
  }
  assert.equal(validAmenities({yearsGuiding: 70, businessName: 'x'.repeat(120), watersOther: 'y'.repeat(200)}), true);
  assert.equal(validAmenities({waters: waterChoices.slice(0, maxWaters).map(w => w.value)}), true);
  assert.equal(validAmenities({waters: waterChoices.slice(0, maxWaters + 1).map(w => w.value)}), false);
});

test('website: https only, its own field (free-text fields still refuse links)', () => {
  for (const ok of ['https://rovasguideservice.com/', 'https://www.catchsomefish.net', 'https://a-b.example.co/trips?x=1#top', 'https://x.example:8443/p']) {
    assert.equal(validWebsite(ok), true, ok);
    assert.equal(validAmenities({website: ok}), true, ok);
  }
  for (const bad of ['http://example.com', 'example.com', 'https://user:pw@example.com', 'https://exa mple.com', 'https://example',
    'javascript:alert(1)', 'https://example.com/<script>', '', `https://example.com/${'a'.repeat(181)}`, 'https://-bad.example', 'ftp://x.example']) {
    assert.equal(validWebsite(bad), false, bad);
  }
  assert.equal(normalizeWebsite('  RovasGuideService.com/Trips '), 'https://rovasguideservice.com/Trips');
  assert.equal(normalizeWebsite('http://insecure.example'), undefined, 'http is not upgraded silently');
  assert.deepEqual(normalizeAmenities({website: 'catchsomefish.net'}), {website: 'https://catchsomefish.net'});
  assert.equal(validAmenities({note: 'https://catchsomefish.net'}), false);
});

test('waters: saves are pinned to the catalog; stored rows are read by the database rule', () => {
  const dropped = {waters: ['or-siletz-river', 'or-river-gone-from-catalog']};
  assert.equal(validAmenities(dropped), true, 'a water later removed from the catalog never hides a profile');
  assert.equal(validAmenitiesInput(dropped), false);
  assert.equal(normalizeAmenities(dropped), null);
  assert.deepEqual(waterNames(dropped.waters), ['Siletz River']);
  assert.deepEqual(normalizeAmenities({waters: ['or-willamette-river', 'or-siletz-river']}).waters,
    ['or-siletz-river', 'or-willamette-river'].sort((a, b) => waterChoices.findIndex(w => w.value === a) - waterChoices.findIndex(w => w.value === b)));
});

test('home port: departure canonicalisation and catalog spelling', () => {
  assert.equal(canonicalHomePort('Charleston Marina'), 'Charleston');
  assert.equal(canonicalHomePort('newport'), 'Newport');
  assert.equal(canonicalHomePort('Lincoln City'), 'Lincoln City', 'an alias stays as the captain typed it');
  assert.equal(canonicalHomePort('Milwaukie, OR'), 'Milwaukie, OR');
  assert.equal(normalizeAmenities({homePort: '  charleston marina '}).homePort, 'Charleston');
});

test('largest possible intake fits both size ceilings', () => {
  const big = {note: 'n'.repeat(280), businessName: 'b'.repeat(120), legalName: 'l'.repeat(120), homePort: 'h'.repeat(80),
    website: `https://example.com/${'a'.repeat(180)}`, watersOther: 'w'.repeat(200), speciesOther: 's'.repeat(120), gearBrands: 'g'.repeat(120),
    licenseWhere: 'L'.repeat(120), languagesOther: 'o'.repeat(60),
    waters: [...waterChoices].sort((a, b) => b.value.length - a.value.length).slice(0, maxWaters).map(w => w.value),
    species: speciesChoices.map(c => c.value), methods: methodChoices.map(c => c.value), tripStyles: tripStyles.map(c => c.value),
    months: monthChoices.map(c => c.value), tripLengths: tripLengths.map(c => c.value), yearsGuiding: 70};
  assert.equal(validAmenities(big), true);
  assert.ok(new TextEncoder().encode(JSON.stringify(big)).length < maxAmenitiesBytes);
  assert.match(sql, /octet_length\(p::text\) > 12000/);
  assert.ok(maxAmenitiesBytes * 1.15 < 12000, 'jsonb text adds spaces; the SQL ceiling stays above the site cap');
});

// ---------- catalogs pinned in SQL ----------
test('pinned lists match the catalogs they reuse, value for value, in SQL', () => {
  assert.deepEqual(speciesChoices.map(c => c.value), selectableSpeciesLabels(JSON.parse(read('../lib/guide-offerings/species.json'))));
  assert.deepEqual(methodChoices.map(c => c.value), selectableFishingOptions('method').map(o => o.id));
  assert.deepEqual(waterChoices.map(c => c.value), namedWaters.map(w => w.id));
  for (const list of [speciesChoices, methodChoices, tripStyles, monthChoices, tripLengths]) {
    assert.ok(squash(sql).includes(squash(quoted(list.map(v => v.value)))), list.map(v => v.value).join('|'));
  }
  assert.ok(sql.includes(`'${websitePattern.replace(/'/g, "''")}'`), 'website pattern copied exactly');
  assert.ok(sql.includes(`'${waterIdPattern}'`), 'water id pattern copied exactly');
  assert.match(sql, /'waters'[\s\S]{0,120}NOT BETWEEN 1 AND 40/);
  assert.equal(maxWaters, 40);
  assert.match(sql, /yearsGuiding[\s\S]{0,140}> 70/);
  assert.match(sql, /char_length\(e #>> '\{\}'\) > 60/);
});

test('every catalog water id passes the SQL format rule, and the dry run checks each one', () => {
  const rule = new RegExp(waterIdPattern);
  for (const {value} of waterChoices) {
    assert.ok(rule.test(value) && value.length <= 60, value);
    assert.ok(dryRun.includes(`'${value}'`), `32-test.sql checks ${value}`);
  }
  assert.ok(dryRun.includes(sql.trim()), '32-test.sql embeds the migration unchanged');
  assert.match(dryRun, /^BEGIN;$/m);
  assert.match(dryRun, /DRY RUN OK: migration 32 assertions passed \(rolled back\)' USING ERRCODE = 'XX999'/);
  assert.match(dryRun, /ROLLBACK;\s*$/);
  assert.doesNotMatch(dryRun, /CREATE TABLE rmg_private\.guide_amenities_v1/, 'runs on a database where 28 is installed');
});

test('migration 32 keeps every rule of 28 and only replaces the validator', () => {
  const sql28 = read('../supabase/review-candidates/28-guide-amenities.sql');
  const body = text => text.match(/FUNCTION rmg_private\.valid_guide_amenities_v1\(p jsonb\)[\s\S]*?END \$f\$;/)[0];
  const old = body(sql28).split('\n').filter(line => !/octet_length|^\s*ELSE\s*$|RETURN false;\s*$/.test(line) || /IF/.test(line));
  const now = body(sql);
  for (const line of old) if (line.trim() && !/octet_length/.test(line)) assert.ok(now.includes(line), `kept: ${line.trim()}`);
  assert.match(sql, /CREATE OR REPLACE FUNCTION rmg_private\.valid_guide_amenities_v1\(p jsonb\)/);
  assert.match(sql, /SET search_path = ''/);
  assert.match(sql, /REVOKE ALL ON FUNCTION rmg_private\.valid_guide_amenities_v1\(jsonb\) FROM PUBLIC, anon, authenticated, service_role;/);
  assert.doesNotMatch(sql, /CREATE TABLE|DROP |GRANT /);
});

// ---------- display ----------
test('"From the captain": one line each for waters, species, trips, season, experience', () => {
  const {groups, business} = amenitySummary({...intake, waters: [...intake.waters, 'wa-columbia-river'], watersOther: 'South Santiam River',
    speciesOther: 'Sea-run cutthroat'});
  const line = id => groups.find(g => g.id === id)?.items.join(' · ');
  assert.deepEqual(groups.slice(0, 5).map(g => g.id), ['waters', 'species', 'trips', 'season', 'experience']);
  assert.equal(line('waters'), 'Columbia River · Alsea River · Nestucca River · Siletz River · Siuslaw River · Willamette River · South Santiam River',
    'shared Columbia reaches read once');
  assert.equal(line('species'), 'Chinook Salmon · Steelhead · Sea-run cutthroat');
  assert.equal(line('trips'), 'drift boat · side drifting · plunking · full day');
  assert.equal(line('season'), 'Nov–Mar');
  assert.equal(line('experience'), '20 years guiding · out of Lincoln City');
  assert.deepEqual(business, {name: "Rova's Guide Service", legalName: 'Riverman Guide Service LLC', website: null});
});

test('business name and website show only where they differ from the listing', () => {
  const a = {businessName: "Rova's Guide Service", website: 'https://www.rovasguideservice.com/'};
  assert.equal(amenitySummary(a, {businessName: "ROVA'S GUIDE SERVICE", website: 'https://rovasguideservice.com'}).business, null);
  assert.deepEqual(amenitySummary(a, {businessName: 'Riverman Guide Service LLC'}).business,
    {name: "Rova's Guide Service", legalName: null, website: 'https://www.rovasguideservice.com/'});
  assert.equal(amenitySummary({businessName: 'Kenneth Rova'}, {name: 'Kenneth Rova'}).business, null);
  assert.equal(amenitySummary({legalName: 'X LLC', businessName: 'x llc'}).business.legalName, null);
});

test('month ranges', () => {
  assert.equal(monthRanges(['jan', 'feb', 'mar', 'sep', 'oct', 'nov', 'dec']), 'Sep–Mar');
  assert.equal(monthRanges(['mar', 'apr', 'may', 'sep']), 'Mar–May, Sep');
  assert.equal(monthRanges(monthChoices.map(m => m.value)), 'year-round');
  assert.equal(monthRanges(['jun']), 'Jun');
  assert.equal(monthRanges([]), '');
});

// ---------- search ----------
test('search: waters, species, trip style, home port, months', () => {
  const groups = query => amenityQueryFacts(query);
  assert.ok(amenitiesMatch(intake, groups('Siletz')));
  assert.ok(amenitiesMatch(intake, groups('Alsea')));
  assert.ok(amenitiesMatch(intake, groups('steelhead')));
  assert.ok(amenitiesMatch(intake, groups('drift boat')));
  assert.ok(amenitiesMatch(intake, groups('Lincoln City')));
  assert.ok(amenitiesMatch(intake, groups('winter steelhead on the Siletz out of Lincoln City in a drift boat')));
  assert.ok(amenitiesMatch(intake, groups('Columbia River kings')));
  assert.ok(amenitiesMatch(intake, groups('salmon in March')));
  assert.ok(amenitiesMatch(intake, groups('full day side drifting')));
  assert.equal(amenitiesMatch(intake, groups('Rogue')), false);
  assert.equal(amenitiesMatch(intake, groups('Siletz in July')), false);
  assert.equal(amenitiesMatch(intake, groups('sled')), false);
  assert.equal(amenitiesMatch(rova, groups('steelhead')), false, 'unanswered never matches');
  // A home port given as the catalog name matches its aliases too.
  assert.ok(amenitiesMatch({homePort: 'Siletz Bay'}, groups('Lincoln City')));
  assert.deepEqual(amenityFacts({homePort: 'Lincoln City', yearsGuiding: 20, species: ['Chinook Salmon']}).sort(),
    ['port:siletz-bay', 'species:chinook-salmon', 'years-guiding:20']);
  assert.deepEqual(groups('Siletz'), [['water:or-siletz-river']]);
  assert.ok(!groups('wind and rain').flat().some(f => f.startsWith('water:')), 'everyday words are not rivers');
});

test('search: captain-typed towns and business names through the index', async () => {
  const nordling = {website: 'https://www.catchsomefish.net', homePort: 'Milwaukie, OR', waters: ['or-clackamas-river'], species: ['Steelhead'],
    tripStyles: ['drift-boat', 'sled']};
  assert.deepEqual(amenityNamePhrases([nordling, rova]).map(p => p.facts[0]),
    ['port:milwaukie-or', 'business:rova-s-guide-service', 'business:riverman-guide-service-llc']);
  assert.ok(amenitiesMatch(nordling, amenityQueryFacts('Milwaukie, OR', amenityNamePhrases([nordling]))));
  const env = {RMG_GUIDE_AMENITIES_ENABLED: 'true', NEXT_PUBLIC_SUPABASE_URL: 'https://db.example', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'pk'};
  const item = (sourceId, amenities) => ({jurisdiction: 'OR', sourceId, amenities, updatedAt: '2026-12-09T00:00:00Z'});
  const createClient = () => ({rpc: async () => ({data: {items: [item('OG.0000410', nordling), item('OG.0003138', intake)], nextCursor: null}, error: null})});
  const index = createAmenitiesIndex(createClient, env);
  assert.deepEqual((await index.search('Siletz')).keys, ['OR:OG.0003138']);
  assert.deepEqual((await index.search('Alsea steelhead')).keys, ['OR:OG.0003138']);
  assert.deepEqual((await index.search('steelhead')).keys, ['OR:OG.0000410', 'OR:OG.0003138']);
  assert.deepEqual((await index.search('drift boat')).keys, ['OR:OG.0000410', 'OR:OG.0003138']);
  assert.deepEqual((await index.search('Lincoln City')).keys, ['OR:OG.0003138']);
  assert.deepEqual((await index.search('Clackamas sled')).keys, ['OR:OG.0000410']);
  assert.deepEqual((await index.search('Milwaukie')).keys, ['OR:OG.0000410']);
  assert.deepEqual((await index.search("Rova's Guide Service")).keys, ['OR:OG.0003138']);
  assert.equal((await index.search('great guide')).keys, null);
});

// ---------- handler ----------
test('handler: saves are catalog-strict; reads accept any stored payload the database accepts', async () => {
  const env = {RMG_GUIDE_AMENITIES_ENABLED: 'true', RMG_CLAIMS_ENABLED: 'true', NEXT_PUBLIC_SUPABASE_URL: 'https://db.example',
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'pk'};
  const calls = [];
  const createClient = () => ({auth: {getUser: async () => ({data: {user: {id: 'u', email_confirmed_at: 'x', is_anonymous: false}}, error: null})},
    rpc: async (name, args) => { calls.push(args); return {data: {claimStatus: 'pending', revision: 1, amenities: args.p_amenities, published: false, updatedAt: null}, error: null}; }});
  const save = amenities => handleGuideAmenities(new Request('https://x/api/guide-amenities', {method: 'POST',
    headers: {'content-type': 'application/json', authorization: 'Bearer t'}, body: JSON.stringify({operation: 'owner_save', jurisdiction: 'OR',
      sourceId: 'OG.0003138', requestId: '11111111-1111-4111-8111-111111111111', expectedRevision: 0, amenities})}), createClient, env, () => undefined);
  assert.equal((await save(intake)).status, 200);
  assert.deepEqual(calls[0].p_amenities, intake);
  assert.equal((await save({waters: ['or-made-up-river']})).status, 400);
  assert.equal((await save({website: 'http://x.example'})).status, 400);
  assert.deepEqual(parsePublicProfile({amenities: {waters: ['or-made-up-river']}, updatedAt: 'x'}).amenities.waters, ['or-made-up-river']);
});

// ---------- claim form ----------
// Patch 38: the intake is step 2 of the guided claim form (tests/claim-website-upsell.test.mjs covers the flow).
test('claim form: intake is its own optional step, prefilled from the listing; one submit at the end', () => {
  const claim = read('../components/launch/ClaimProfile.tsx');
  assert.match(claim, /aria-label="Help anglers find you"/);
  assert.match(claim, /“From the captain” once your claim is approved/);
  assert.doesNotMatch(claim, /<details className="claim-amenities">/, 'no longer a collapsed afterthought');
  assert.match(claim, /draftFromListing\(\{\.\.\.listing,jurisdiction\}\)/, 'prefilled from the listing');
  assert.match(claim, /<ClaimForm intake=\{amenitiesChecklist\|\|undefined\}/);
  const form = read('../components/launch/ClaimForm.tsx');
  assert.doesNotMatch(form, /Submit claim request now/, 'no early submit above the optional questions');
  const checklist = read('../components/launch/AmenitiesChecklist.tsx');
  assert.match(checklist, /case 'waters':/);
  assert.match(checklist, /case 'url':/);
  const admin = read('../components/launch/AdminConsole.tsx');
  assert.match(admin, /\{item\.kind==='claim'&&<ClaimIntakeAnswers claimId=\{item\.id\}\/>\}/);
});

// ---------- backfills ----------
const factsOf = text => JSON.parse(text.match(/facts CONSTANT jsonb := '((?:[^']|'')*)'/)[1].replace(/''/g, "'"));
test('backfills: firsthand facts only, valid, merge, idempotent, abort without the claim', () => {
  const r = factsOf(rovaSql), n = factsOf(nordlingSql);
  assert.deepEqual(r, rova);
  assert.equal(Object.hasOwn(r, 'website'), false, 'Rova gave no website');
  assert.equal(validAmenitiesInput(r), true);
  assert.equal(validAmenitiesInput(n), true);
  assert.equal(n.website, 'https://www.catchsomefish.net');
  assert.deepEqual(waterNames(n.waters), ['Columbia River', 'Buoy 10', 'Clackamas River', 'Nehalem Bay', 'North Santiam River', 'Sandy River',
    'Willamette River', 'Tillamook Bay']);
  assert.equal(n.watersOther, 'South Santiam River');
  assert.deepEqual([n.boatType, n.maxParty, n.yearsGuiding, n.tripStyles, n.tripLengths], ['Drift boat', 6, 24, ['drift-boat', 'sled'], ['half-day', 'full-day']]);
  for (const [text, slug, source] of [[rovaSql, 'og-0003138', 'OG.0003138'], [nordlingSql, 'og-0000410', 'OG.0000410']]) {
    assert.ok(text.includes(`g.slug = '${slug}'`) && text.includes(`'OR', '${source}'`));
    assert.match(text, /USING ERRCODE = 'P0002'/);
    assert.match(text, /IF n <> 1 THEN/);
    assert.match(text, /ELSIF merged <> current_payload THEN/, 'unchanged payload: no write, no revision bump');
    assert.match(text, /VALUES \(cid, gid, 'OR', '[^']+', merged, 1, actor\)/, 'revision 1, updated_by = claimant');
    assert.match(text, /IF NOT merged \? k THEN/, 'his own answers win');
  }
});
