// Patch 38: claim form as a guided flow (website + upsell, "Help anglers find you", "Show it's you", one submit),
// optional evidence end to end, the website request lead, and the admin card's website line.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import ts from 'typescript';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import * as evidence from '../lib/claim-evidence.mjs';
import * as plans from '../lib/website-plans/plans.mjs';
import * as quick from '../lib/guide-amenities/quick-picks.mjs';
import {speciesChoices, methodChoices} from '../lib/guide-amenities/schema.mjs';
import {handleWebsiteRequests, parseSubmission} from '../lib/website-plans/handler.mjs';

const requireNode = createRequire(import.meta.url);
const read = path => readFileSync(path, 'utf8');
function load(path, imports = {}, globals = {}) {
  const code = ts.transpileModule(read(path), {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020,
    jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true}, fileName: path}).outputText;
  const exports = {};
  vm.runInNewContext(code, {exports, URL, URLSearchParams, Promise, ...globals,
    require: name => Object.hasOwn(imports, name) ? imports[name] : requireNode(name)});
  return exports;
}
const find = (node, predicate) => {
  if (!node || typeof node !== 'object') return undefined;
  if (predicate(node)) return node;
  for (const child of [node.props?.children].flat(Infinity)) { const hit = find(child, predicate); if (hit) return hit; }
};
const findAll = (node, predicate, out = []) => {
  if (!node || typeof node !== 'object') return out;
  if (predicate(node)) out.push(node);
  for (const child of [node.props?.children].flat(Infinity)) findAll(child, predicate, out);
  return out;
};
const text = node => node == null || typeof node === 'boolean' ? '' : typeof node !== 'object' ? String(node)
  : Array.isArray(node) ? node.map(text).join('') : text(node.props?.children);
const claimId = '10000000-0000-4000-8000-000000000001';

// ---------- evidence text ----------
test('evidence: website line + optional note in the existing text field; empty is allowed; old evidence is all note', () => {
  assert.equal(evidence.composeClaimEvidence({kind: 'unanswered'}, '  '), '');
  assert.equal(evidence.composeClaimEvidence({kind: 'yes', url: 'https://reeldeal.example'}), 'Website: https://reeldeal.example');
  assert.equal(evidence.composeClaimEvidence({kind: 'none', wantsWebsite: true}, 'Facebook: Reel Deal'),
    'Website: none — wants one built\n\nFacebook: Reel Deal');
  assert.equal(evidence.composeClaimEvidence({kind: 'none', wantsWebsite: false}), 'Website: none');
  for (const [website, note] of [[{kind: 'yes', url: 'https://a.example/x'}, 'note'], [{kind: 'none', wantsWebsite: true}, ''],
    [{kind: 'none', wantsWebsite: false}, 'Boat phone 503 555 0100'], [{kind: 'unanswered'}, 'just a note']]) {
    assert.deepEqual(evidence.parseClaimEvidence(evidence.composeClaimEvidence(website, note)), {website, note});
  }
  assert.deepEqual(evidence.parseClaimEvidence('My website names me as the captain.'),
    {website: {kind: 'unanswered'}, note: 'My website names me as the captain.'});
  assert.equal(evidence.noteRoom({kind: 'unanswered'}), 1200);
  const yes = {kind: 'yes', url: 'https://reeldeal.example'};
  assert.equal(Array.from(evidence.composeClaimEvidence(yes, 'x'.repeat(evidence.noteRoom(yes)))).length, 1200);
});

test('website: validated like the claim-intake website field; a bare domain gets https://', () => {
  assert.equal(evidence.claimWebsite('reeldeal.example'), 'https://reeldeal.example');
  assert.equal(evidence.claimWebsite(' WWW.ReelDeal.com/trips '), 'https://www.reeldeal.com/trips');
  assert.equal(evidence.claimWebsite(''), '');
  for (const bad of ['http://reeldeal.example', 'not a site', 'https://user:pw@reeldeal.example', 'javascript:alert(1)'])
    assert.equal(evidence.claimWebsite(bad), undefined, bad);
  assert.match(read('lib/claim-evidence.mjs'), /import \{normalizeWebsite\} from '\.\/guide-amenities\/schema\.mjs'/);
});

// ---------- the guided form ----------
function harness() {
  const cells = []; let cursor = 0;
  return {reset() { cursor = 0; }, react: {
    useId: () => ':c:', useEffect() { cursor++; },
    useState(initial) { const slot = cursor++; if (!(slot in cells)) cells[slot] = typeof initial === 'function' ? initial() : initial;
      return [cells[slot], value => { cells[slot] = typeof value === 'function' ? value(cells[slot]) : value; }]; },
    useRef(initial) { const slot = cursor++; if (!(slot in cells)) cells[slot] = {current: initial}; return cells[slot]; },
  }};
}
const model = load('components/launch/submission-model.ts');
function SubmissionStatus() { return null; }
function formFor(props) {
  const hooks = harness();
  const mod = load('components/launch/ClaimForm.tsx', {react: hooks.react, '@/lib/claim-evidence.mjs': evidence,
    '@/lib/website-plans/plans.mjs': plans, './AmenitiesChecklist': {INTAKE_INTRO: 'Anglers search by river, fish and boat. Guides who fill this in show up in more searches.'},
    './SubmissionViews': {SubmissionStatus}, './submission-model': model});
  const render = () => { hooks.reset(); return mod.ClaimForm(props); };
  return {mod, render};
}
const button = (tree, label) => find(tree, n => n.type === 'button' && text(n) === label);
const submitButtons = tree => findAll(tree, n => n.type === 'button' && n.props.type === 'submit');

test('three steps with Next, one Submit at the end; empty steps pass; the intro line sits above step 1', async () => {
  let sent;
  const intake = React.createElement('section', {id: 'intake'}, 'questions');
  const {render} = formFor({intake, businessName: 'Reel Deal Charters', onSubmit: async draft => { sent = draft; return {id: claimId, status: 'pending'}; }});
  let tree = render();
  assert.equal(text(find(tree, n => n.props?.className === 'claim-flow-intro')), 'Anglers search by river, fish and boat. Guides who fill this in show up in more searches.');
  assert.equal(text(find(tree, n => n.props?.className === 'claim-flow-progress')), 'Step 1 of 3 · about 2 minutes');
  assert.match(text(find(tree, n => n.props?.className === 'claim-flow-step')), /^Do you have a website\?/);
  assert.equal(submitButtons(tree).length, 0, 'no submit before the last step');
  assert.ok(!text(tree).includes('Submit claim request now'));
  button(tree, 'Next').props.onClick();
  tree = render();
  assert.equal(text(find(tree, n => n.props?.className === 'claim-flow-progress')), 'Step 2 of 3 · about 2 minutes');
  assert.match(text(find(tree, n => n.props?.className === 'claim-flow-step')), /Help anglers find you Optional/);
  assert.ok(find(tree, n => n.props?.id === 'intake'));
  assert.equal(submitButtons(tree).length, 0);
  const nextKey = button(tree, 'Next').key;
  button(tree, 'Next').props.onClick();
  tree = render();
  assert.match(text(find(tree, n => n.props?.className === 'claim-flow-step')), /^Show it’s you/);
  assert.equal(submitButtons(tree).length, 1);
  assert.equal(text(submitButtons(tree)[0]), 'Submit claim request');
  // Without its own key, Submit reuses Next's button while the click on Next is still running, and the browser then
  // submits the form (tests/claim-form-browser.test.mjs shows it with real clicks).
  assert.ok(submitButtons(tree)[0].key && nextKey && submitButtons(tree)[0].key !== nextKey, 'Next and Submit must be separate buttons');
  assert.ok(button(tree, 'Back'));
  // The name is the only required answer.
  await tree.props.onSubmit({preventDefault() {}});
  assert.equal(sent, undefined);
  tree = render();
  assert.match(text(find(tree, n => n.props?.role === 'alert')), /Enter your name/);
  find(tree, n => n.props?.id === ':c:-claimant').props.onChange({target: {value: ' Pat Guide '}});
  await render().props.onSubmit({preventDefault() {}});
  assert.deepEqual({...sent, website: {...sent.website}}, {claimantName: 'Pat Guide', businessName: 'Reel Deal Charters', evidence: '',
    website: {kind: 'unanswered'}});
  assert.equal(render().type, SubmissionStatus);
});

test('Enter in an earlier step moves to the next step instead of submitting', async () => {
  let calls = 0;
  const {render} = formFor({onSubmit: async () => { calls++; return {id: claimId, status: 'pending'}; }});
  await render().props.onSubmit({preventDefault() {}});
  assert.equal(calls, 0);
  assert.equal(text(find(render(), n => n.props?.className === 'claim-flow-progress')), 'Step 2 of 2 · about 2 minutes');
});

test('"Yes" takes one web address, prefilled from the listing; an invalid address stops Next with a hint', async () => {
  let sent;
  const {render} = formFor({initialWebsite: 'https://reeldeal.example', onSubmit: async draft => { sent = draft; return {id: claimId, status: 'pending'}; }});
  let tree = render();
  assert.equal(find(tree, n => n.props?.id === ':c:-website').props.value, 'https://reeldeal.example');
  find(tree, n => n.props?.id === ':c:-website').props.onChange({target: {value: 'not a site'}});
  button(render(), 'Next').props.onClick();
  tree = render();
  assert.match(text(find(tree, n => n.props?.role === 'alert')), /Check your web address/);
  const field=find(tree,n=>n.props?.id===':c:-website');
  assert.equal(field.props['aria-invalid'],true);
  assert.equal(field.props['aria-describedby'],find(tree,n=>n.props?.role==='alert').props.id);
  field.props.onChange({target:{value:'ReelDeal.example'}});
  assert.equal(find(render(),n=>n.props?.id===':c:-website').props['aria-invalid'],undefined);
  assert.equal(text(find(tree, n => n.props?.className === 'claim-flow-progress')), 'Step 1 of 2 · about 2 minutes');
  button(render(), 'Next').props.onClick();
  tree = render();
  find(tree, n => n.props?.id === ':c:-claimant').props.onChange({target: {value: 'Pat Guide'}});
  find(render(), n => n.type === 'textarea').props.onChange({target: {value: 'Instagram @reeldeal'}});
  await render().props.onSubmit({preventDefault() {}});
  assert.equal(sent.evidence, 'Website: https://reeldeal.example\n\nInstagram @reeldeal');
  assert.deepEqual({...sent.website}, {kind: 'yes', url: 'https://reeldeal.example'});
});

test('"Not yet" shows the website offer, founding line only while spots are left; the checkbox starts unchecked', async () => {
  assert.equal(plans.WEBSITE_PLANS[0].monthly, 19);
  const founding = {left: 4, cap: 10};
  let sent;
  const {mod, render} = formFor({foundingSpots: founding, onSubmit: async draft => { sent = draft; return {id: claimId, status: 'pending'}; }});
  let tree = render();
  findAll(tree, n => n.type === 'input' && n.props.type === 'radio')[1].props.onChange();
  tree = render();
  const offer = find(tree, n => n.props?.className === 'claim-website-offer');
  assert.equal(text(offer.props.children[0]), 'We build websites for guides. $19/month, and as one of our first 10 founding guides your first 90 days are free. Cancel before then and you pay nothing.');
  assert.doesNotMatch(text(offer), /spots? left/, 'no countdown of founding spots');
  const box = find(offer, n => n.type === 'input' && n.props.type === 'checkbox');
  assert.equal(box.props.checked, false);
  assert.match(text(offer), /Yes, I’m interested — contact me about a website/);
  box.props.onChange({target: {checked: true}});
  button(render(), 'Next').props.onClick();
  find(render(), n => n.props?.id === ':c:-claimant').props.onChange({target: {value: 'Pat Guide'}});
  find(render(), n => n.props?.id === ':c:-business').props.onChange({target: {value: 'Reel Deal'}});
  await render().props.onSubmit({preventDefault() {}});
  assert.equal(sent.evidence, 'Website: none — wants one built');
  assert.deepEqual({...sent.website}, {kind: 'none', wantsWebsite: true});
  assert.equal(sent.businessName, 'Reel Deal');
  // No spots left (or unknown): just the price.
  for (const spots of [null, undefined, {left: 0, cap: 10}]) assert.equal(mod.websiteOfferText(spots), 'We build websites for guides. $19/month.');
});

test('the note may be empty and is capped so the stored evidence stays within 1,200 characters', () => {
  const {render} = formFor({onSubmit: async () => ({id: claimId, status: 'pending'})});
  button(render(), 'Next').props.onClick();
  const area = find(render(), n => n.type === 'textarea');
  assert.equal(area.props.maxLength, 1200);
  assert.equal(area.props.required, undefined);
  assert.match(text(render()), /Anything else that shows it’s you Optional/);
  assert.match(text(render()), /Facebook or Instagram page, the phone number on your boat/);
});

// ---------- backend: evidence optional everywhere ----------
test('evidence minimum removed in the model, client, validator and admin approval gate; ceilings kept', () => {
  assert.equal(model.validateClaimDraft({claimantName: 'Pat Guide', businessName: '', evidence: ''}), null);
  assert.ok(model.validateClaimDraft({claimantName: 'P', businessName: '', evidence: ''}));
  assert.ok(model.validateClaimDraft({claimantName: 'Pat Guide', businessName: '', evidence: 'x'.repeat(1201)}));
  const client = read('lib/launch-client.ts');
  assert.doesNotMatch(client, /Array\.from\(evidence\)\.length<20/);
  assert.match(client, /Array\.from\(evidence\)\.length>1200/);
  assert.doesNotMatch(client, /evidence\.trim\(\)\.length>=20/);
  assert.match(read('lib/backend-launch/validation.mjs'), /text\(x\.evidence,0,1200\)/);
});

test('migration 38: exact live-text replacements, relaxed CHECK, Washington proof rules untouched, dry run shape', () => {
  const sql = read('supabase/review-candidates/38-claim-evidence-optional.sql');
  assert.match(sql, /NOT BETWEEN 20 AND 1200 THEN\$old\$,\n\s+\$new\$OR length\(btrim\(coalesce\(p_evidence,''\)\)\) > 1200 THEN\$new\$/);
  assert.match(sql, /length\(btrim\(e\.public_evidence\)\)>=20\) THEN\$old\$,\n\s+\$new\$SELECT 1 FROM public\.claim_evidence e WHERE e\.claim_id=p_id\) THEN\$new\$/);
  assert.match(sql, /IF hits <> 1 THEN\n\s+RAISE EXCEPTION 'migration 38: expected 1 match/);
  assert.match(sql, /ADD CONSTRAINT claim_evidence_public_evidence_check CHECK \(length\(public_evidence\) <= 1200\)/);
  assert.doesNotMatch(sql.replace(/^--.*$/gm, ''), /verified_at|lock_wa|Claim limit/, 'Washington proof and rate-limit code is not touched');
  const dry = read('supabase/review-candidates/38-test.sql');
  assert.ok(dry.startsWith('-- Dry run for migration 38'));
  assert.ok(dry.includes(sql), 'the dry run installs the migration verbatim');
  assert.match(dry, /\nBEGIN;\n/);
  assert.match(dry, /RAISE EXCEPTION 'DRY RUN OK: migration 38 assertions passed \(rolled back\)' USING ERRCODE = 'XX999';\nEND \$t\$;\nROLLBACK;\n$/);
  assert.match(dry, /rmg_submit_claim_v1\('OR', src, 'Dry Run Guide', '', ''\)/, 'an empty-evidence Oregon claim succeeds');
  assert.match(dry, /repeat\('x', 1201\)\);\n\s+RAISE EXCEPTION 'over-max evidence accepted'/, 'over-max is still refused');
  assert.match(dry, /rmg_decide_claim_v1\(c1, true, ''\)/, 'an empty-evidence claim can be approved in one click');
  for (const message of dry.match(/RAISE EXCEPTION '[^']*'/g)) assert.ok(/XX999|DRY RUN OK|migration 38: expected/.test(dry.slice(dry.indexOf(message), dry.indexOf(';', dry.indexOf(message)))), message);
});

// ---------- website request lead ----------
const loadClient = () => load('components/launch/website-request-client.ts', {'@/lib/website-plans/plans.mjs': plans}, {fetch: globalThis.fetch});
test('website request: reuses the website-request submit (same validation), keyed by the claim id', async () => {
  const client = loadClient();
  const body = client.websiteRequestBody({claimId, source: {jurisdiction: 'OR', sourceId: 'OG.0000001'}, businessName: ' Reel Deal ', profilePath: '/guides/og-0000001'});
  assert.deepEqual({...body}, {operation: 'submit', requestId: claimId, plan: 'starter', billing: 'monthly', businessName: 'Reel Deal', state: 'OR',
    notes: 'Asked for a website while claiming /guides/og-0000001.'});
  assert.ok(parseSubmission(body), 'passes the /for-guides request validation unchanged');
  assert.equal(client.websiteRequestState({jurisdiction: 'WA', sourceId: 'wa-123'}), 'WA');
  assert.equal(client.websiteRequestState({jurisdiction: 'US', sourceId: 'al-sea-hunter'}), 'AL');
  assert.equal(client.websiteRequestState({jurisdiction: 'US', sourceId: 'zz-nowhere'}), null);
  assert.equal(client.websiteRequestBody({claimId, source: {jurisdiction: 'OR', sourceId: 'x'}, businessName: 'R', profilePath: '/p'}), null);
  const calls = [];
  const sending = load('components/launch/website-request-client.ts', {'@/lib/website-plans/plans.mjs': plans},
    {fetch: async (url, init) => { calls.push([url, JSON.parse(init.body), init.headers.Authorization]); return new Response(JSON.stringify({id: claimId, status: 'new'}), {status: 200}); }});
  assert.equal(await sending.sendClaimWebsiteRequest(async () => 'tok', {claimId, source: {jurisdiction: 'WA', sourceId: 'wa-1'}, businessName: 'Reel Deal', profilePath: '/washington/wa-1'}), 'sent');
  assert.deepEqual(calls.map(([url, b, auth]) => [url, b.requestId, b.state, auth]), [['/api/website-requests', claimId, 'WA', 'Bearer tok']]);
  const failing = load('components/launch/website-request-client.ts', {'@/lib/website-plans/plans.mjs': plans}, {fetch: async () => new Response('{}', {status: 503})});
  assert.equal(await failing.sendClaimWebsiteRequest(async () => 'tok', {claimId, source: {jurisdiction: 'OR', sourceId: 'OG.1'}, businessName: 'Reel Deal', profilePath: '/p'}), 'failed');
});

test('founding spots: the signed-in claim form reads the live count through the website-request route', async () => {
  const env = {NEXT_PUBLIC_SUPABASE_URL: 'https://db.example', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'pk', RMG_PREMIUM_STRIPE_MODE: 'test'};
  const user = {id: 'u', email_confirmed_at: '2026-01-01', is_anonymous: false};
  const rpcs = [];
  const createClient = () => ({auth: {getUser: async () => ({data: {user}, error: null})},
    rpc: (name, params) => { rpcs.push([name, params]); const r = Promise.resolve({data: {cap: 10, left: 4}, error: null}); r.abortSignal = () => r; return r; }});
  const req = (body, headers = {}) => new Request('https://x/api/website-requests', {method: 'POST',
    headers: {'content-type': 'application/json', authorization: 'Bearer t', ...headers}, body: JSON.stringify(body)});
  const res = await handleWebsiteRequests(req({operation: 'founding_spots'}), createClient, env);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), {spots: {left: 4, cap: 10}});
  assert.deepEqual(rpcs, [['rmg_website_founding_spots_v1', {p_live_mode: false}]]);
  assert.equal((await handleWebsiteRequests(req({operation: 'founding_spots', extra: 1}), createClient, env)).status, 400);
  assert.equal((await handleWebsiteRequests(req({operation: 'founding_spots'}, {authorization: ''}), createClient, env)).status, 401);
});

test('claim profile: answers and the website request follow the claim; neither failure undoes it', () => {
  const src = read('components/launch/ClaimProfile.tsx');
  const submit = src.slice(src.indexOf('onSubmit={async(draft:ClaimFormDraft)=>{'), src.indexOf('}catch(error){if(current===epoch.current)void refresh();throw error}'));
  assert.ok(submit.indexOf('api.submitClaim(source,draft)') < submit.indexOf('saveClaimAmenities(answers)'));
  assert.ok(submit.indexOf('saveClaimAmenities(answers)') < submit.indexOf('sendWebsiteRequest('));
  assert.match(submit, /void sendWebsiteRequest\(\{claimId:receipt\.id/);
  assert.match(src, /catch\{setUnsavedAmenities\(draft\);\}/, 'failed answers wait in the editor with a save retry');
  assert.match(src, /Send website request again/);
  assert.doesNotMatch(src, /Everything below is optional/);
  assert.doesNotMatch(read('components/launch/SubmissionViews.tsx'), /Submit claim request now|ClaimSubmission/);
});

// ---------- admin card ----------
test('admin claim card: "Has website", "No website — wants one", "No website", and old evidence as before', () => {
  const facts = load('components/launch/ClaimEvidenceFacts.tsx', {'@/lib/claim-evidence.mjs': evidence,
    './PreviewSiteLink': {__esModule: true, default: () => null}}); // patch 43: tested in tests/site-preview.test.mjs
  const html = value => renderToStaticMarkup(React.createElement('dl', null, React.createElement(facts.default, {evidence: value})));
  assert.match(html('Website: https://reeldeal.example\n\nInstagram @reeldeal'),
    /<dt>Website<\/dt><dd class="admin-claim-website">Has website: <a href="https:\/\/reeldeal\.example" target="_blank" rel="noopener noreferrer nofollow">reeldeal\.example.*<dt>Evidence<\/dt><dd class="admin-evidence">Instagram @reeldeal<\/dd>/);
  assert.match(html('Website: none — wants one built'), /<strong>No website — wants one<\/strong>.*Not supplied/);
  assert.match(html('Website: none'), /<dd class="admin-claim-website">No website<\/dd>/);
  assert.equal(html('My website names me as the captain.'), '<dl><dt>Evidence</dt><dd class="admin-evidence">My website names me as the captain.</dd></dl>');
  assert.equal(html(''), '<dl><dt>Evidence</dt><dd class="admin-evidence">Not supplied</dd></dl>');
  assert.equal(facts.claimWebsiteLine('Website: none — wants one built'), 'No website — wants one');
  assert.match(read('components/launch/AdminConsole.tsx'), /<ClaimEvidenceFacts evidence=\{claim\.evidence\}( previewHref=\{[^}]*\})?\/>/);
});

// ---------- compact "Help anglers find you" ----------
test('species and methods: common choices first, the rest behind "More"; ticked choices never hide', () => {
  const pnw = quick.speciesSplit('pnw');
  assert.deepEqual(pnw.top.map(c => c.value), ['Chinook Salmon', 'Coho Salmon', 'Steelhead', 'Sturgeon', 'Halibut', 'Rockfish', 'Lingcod', 'Trout', 'Walleye', 'Kokanee']);
  assert.equal(pnw.top.length + pnw.more.length, speciesChoices.length);
  assert.equal(quick.speciesSplit('general').top.length, 10);
  assert.ok(quick.speciesSplit('pnw', ['Bluegill']).top.some(c => c.value === 'Bluegill'));
  assert.deepEqual(quick.speciesSplit('general', [], ['Tuna']).top[0].value, 'Tuna', 'the listing’s own species first');
  const methods = quick.methodSplit();
  assert.deepEqual(methods.top.map(c => c.label), ['Drift fishing', 'Side drifting', 'Back bouncing', 'Plunking', 'Trolling', 'Bottom fishing', 'Fly fishing', 'Jigging']);
  assert.equal(methods.top.length + methods.more.length, methodChoices.length);
  for (const value of [...quick.PNW_SPECIES, ...quick.GENERAL_SPECIES]) assert.ok(speciesChoices.some(c => c.value === value), value);
  assert.equal(quick.quickPickRegion({jurisdiction: 'WA', sourceId: 'wa-1'}), 'pnw');
  assert.equal(quick.quickPickRegion({jurisdiction: 'US', sourceId: 'ak-kenai-king'}), 'pnw');
  assert.equal(quick.quickPickRegion({jurisdiction: 'US', sourceId: 'al-sea-hunter'}), 'general');
});

test('prefill from the listing: catalog waters for its state and its own species (pre-selected)', () => {
  assert.deepEqual(quick.watersFromListing(['Coast Range', 'Lower Columbia River', 'North Coast'], 'OR'), ['or-lower-columbia-river']);
  assert.deepEqual(quick.watersFromListing(['Lower Columbia River'], 'US'), []);
  assert.deepEqual(quick.speciesFromListing(['tuna', 'Amberjack', 'Mahi-mahi']), {species: ['Tuna'], speciesOther: 'Amberjack, Mahi-mahi'});
  const checklist = read('components/launch/AmenitiesChecklist.tsx');
  assert.match(checklist, /const waters=watersFromListing\(listing\?\.waters\?\?\[\],listing\?\.jurisdiction\);/);
  assert.match(read('app/guides/[slug]/page.tsx'), /listing=\{\{businessName:guide\.business,waters:guide\.areas\}\}/);
  assert.match(read('lib/national-profiles/render.tsx'), /species: profile\.species \?\? \[\]/);
});

test('checklist: one intro line, no duplicate "optional" text, first section open, the rest collapsed with a count', () => {
  const checklist = read('components/launch/AmenitiesChecklist.tsx');
  assert.doesNotMatch(checklist, /Every question is optional/);
  assert.match(checklist, /'More species':'More methods'/);
  assert.match(checklist, /open=\{index===0\}/);
  assert.match(checklist, /`\$\{answered\} answered`:'Not answered'/);
  const editor = read('components/launch/GuideAmenitiesEditor.tsx');
  assert.doesNotMatch(editor, /Everything is optional/);
  assert.match(editor, /<span className="optional-tag">Optional<\/span><\/h3>\n\s+<p>\{INTAKE_INTRO\}<\/p>/);
  assert.match(editor, /region=\{quickPickRegion\(source\)\}/, 'the post-approval editor gets the same quick picks');
});
