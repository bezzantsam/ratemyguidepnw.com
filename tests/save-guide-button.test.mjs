// Patch 25a: "Save guide" on Oregon, Washington and national profile pages.
// Run from the repository root:  node --test tests/save-guide-button.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const read = path => readFileSync(path, 'utf8');
function load(path, imports, globals = {}) {
  const code = ts.transpileModule(read(path), {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX}, fileName: path}).outputText;
  const exports = {};
  vm.runInNewContext(code, {exports, URL, URLSearchParams, Promise, ...globals, require: key => {
    const found = typeof imports === 'function' ? imports(key) : imports[key];
    assert.ok(found !== undefined, path + ': unexpected dependency ' + key);
    return found;
  }});
  return exports;
}
const jsx = {jsx: (type, props) => ({type, props}), jsxs: (type, props) => ({type, props}), Fragment: 'fragment'};
const collect = root => { const found = []; const visit = node => { if (node == null || typeof node === 'boolean') return; if (Array.isArray(node)) return node.forEach(visit); if (typeof node === 'object' && node.type) { found.push(node); visit(node.props?.children); for (const key of ['primaryAction', 'saveAction']) visit(node.props?.[key]); } }; visit(root); return found; };
const flat = v => Array.isArray(v) ? v.map(flat).join('') : typeof v === 'object' && v ? flat(v.props?.children) : v == null || typeof v === 'boolean' ? '' : String(v);
const plain = value => JSON.parse(JSON.stringify(value));
const savedGuides = load('lib/saved-guides.ts', {});

// ---- the button itself, rendered with a tiny hook harness -------------------------------------------------------------
function Link() { return null; }
function AuthPanel() { return null; }
function harness({client = {}, hook}) {
  let slots = [], cursor = 0;
  const react = {
    useState: initial => { const at = cursor++; if (!(at in slots)) slots[at] = initial; return [slots[at], value => { slots[at] = typeof value === 'function' ? value(slots[at]) : value; }]; },
    useId: () => 'save-prompt',
  };
  const {default: SaveGuideButton} = load('components/SaveGuideButton.tsx', {
    'react/jsx-runtime': jsx, react, 'next/link': {__esModule: true, default: Link},
    './AuthPanel': {__esModule: true, default: AuthPanel, client}, './useAccountSavedGuides': {__esModule: true, default: () => hook},
    '@/lib/saved-guides': savedGuides,
  });
  const props = {href: '/guides/og-0001234', name: 'Fixture Guide', guide: {jurisdiction: 'OR', sourceId: 'OG.0001234'}};
  return {render: () => { cursor = 0; return SaveGuideButton(props); }};
}
const button = tree => collect(tree).find(node => node.type === 'button');
const status = tree => collect(tree).find(node => node.props?.role === 'status');
const account = {id: 'user-1'};
const guide = {jurisdiction: 'OR', sourceId: 'OG.0001234'};

test('renders nothing where sign-in (and so Saved guides) is not configured', () => {
  assert.equal(harness({client: null, hook: {account: null, items: undefined}}).render(), null);
});

test('signed-out visitors get a sign-in prompt that returns to this profile', () => {
  const view = harness({hook: {account: null, items: undefined, pending: false}});
  let tree = view.render();
  let control = button(tree);
  assert.equal(flat(control.props.children), 'Save guide');
  assert.equal(control.props.disabled, false);
  assert.equal(control.props['aria-expanded'], false);
  assert.equal(control.props['aria-pressed'], undefined);
  assert.equal(collect(tree).some(node => node.type === AuthPanel), false);
  control.props.onClick();
  tree = view.render();
  control = button(tree);
  assert.equal(control.props['aria-expanded'], true);
  assert.equal(control.props['aria-controls'], 'save-prompt');
  const prompt = collect(tree).find(node => node.props?.id === 'save-prompt');
  assert.match(flat(prompt.props.children), /Sign in to save Fixture Guide/);
  assert.equal(collect(prompt).find(node => node.type === AuthPanel).props.profilePath, '/guides/og-0001234');
});

test('waits for the session before it can be used', () => {
  const control = button(harness({hook: {account: undefined, items: undefined, pending: false}}).render());
  assert.equal(control.props.disabled, true);
  assert.equal(flat(control.props.children), 'Save guide');
});

test('signed-in: saves with the exact identity, then shows the saved state and a link to Saved guides', async () => {
  const calls = [];
  const hook = {account, items: [], pending: false, change: async (action, guides) => { calls.push([action, plain(guides)]); hook.items = action === 'save' ? [guide] : []; return action === 'save' ? 'saved' : 'removed'; }};
  const view = harness({hook});
  let control = button(view.render());
  assert.equal(control.props.className, 'save-guide-button');
  assert.equal(control.props['aria-label'], 'Save guide: Fixture Guide');
  control.props.onClick();
  await new Promise(resolve => setImmediate(resolve));
  const tree = view.render();
  control = button(tree);
  assert.deepEqual(calls, [['save', [guide]]]);
  assert.equal(control.props.className, 'save-guide-button saved');
  assert.equal(flat(control.props.children), '✓ Saved');
  assert.equal(control.props['aria-label'], 'Saved: Fixture Guide. Remove from Saved guides');
  assert.match(flat(status(tree).props.children), /^Guide saved\. View Saved guides$/);
  assert.equal(collect(status(tree)).find(node => node.type === Link).props.href, '/saved');

  control.props.onClick();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls[1], ['remove', [guide]]);
  assert.equal(flat(button(view.render()).props.children), 'Save guide');
});

test('signed-in states: busy, full shortlist and unreadable list', async () => {
  assert.equal(button(harness({hook: {account, items: [], pending: true}}).render()).props.disabled, true);
  assert.equal(button(harness({hook: {account, items: undefined, pending: false}}).render()).props.disabled, true);
  const full = harness({hook: {account, items: [], pending: false, change: async () => 'full'}});
  button(full.render()).props.onClick();
  await new Promise(resolve => setImmediate(resolve));
  assert.match(flat(status(full.render()).props.children), /shortlist is full \(50 guides maximum\)/);
  assert.equal(flat(button(full.render()).props.children), 'Save guide');
  let retried = 0;
  const broken = harness({hook: {account, items: null, pending: false, retry: () => retried++}});
  const tree = broken.render();
  assert.equal(flat(button(tree).props.children), 'Reload Saved guides');
  button(tree).props.onClick();
  assert.equal(retried, 1);
  assert.equal(flat(status(tree).props.children), 'Saved guides are unavailable.');
});

// ---- the pages ----------------------------------------------------------------------------------------------------------
const components = new Map();
const component = name => { if (!components.has(name)) components.set(name, Object.defineProperty(() => null, 'name', {value: name})); return components.get(name); };
const anyModule = path => new Proxy({}, {get: (_, prop) => prop === '__esModule' ? true : prop === 'then' ? undefined : component(path + '#' + String(prop))});
const SaveGuideButton = component('@/components/SaveGuideButton#default');
const GuideEngagement = component('@/components/launch/GuideEngagement#GuideEngagement');
const ProfileSharing = component('@/components/launch/ProfileSharing#ProfileSharing');
const orGuide = {registration: 'OG.0001234', name: 'Fixture Guide', business: 'Fixture Outfit', areas: [], activity: 'Fishing'};
const waGuides = [{id: 'wa-101', name: 'Listed WA', business: 'WA Outfit', source: 'Fixture', notes: ''}];
const waAll = [...waGuides, {id: 'wa-102', name: 'Unlisted WA', business: null, source: 'Fixture', notes: ''}];
const pageImports = {
  'react/jsx-runtime': jsx,
  'next/navigation': {notFound: () => { throw Error('not found'); }},
  '@/lib/registry': {findGuide: slug => slug === 'og-0001234' ? orGuide : undefined, guideSlug: () => 'og-0001234'},
  '@/lib/washington': {washingtonRecordForOregon: () => undefined, washingtonGuides: waGuides, washingtonGuide: id => waAll.find(g => g.id === id)},
  '@/lib/guide-enrichment': {listingDetailsFor: () => undefined},
  '@/lib/guide-premium/flags': {premiumPilotEnabled: () => false},
  '@/lib/guide-premium/profile-controls': {premiumProfileControls: () => ({})},
  '@/lib/backend-launch/wa-review-source.mjs': {washingtonReviewSource: id => ({kind: 'catalog', sourceId: id + '@catalog:x'})},
  '@/lib/wa-listed-review-version': {washingtonReviewVersion: () => undefined},
  '@/lib/canonical-share': {profileShareMetadata: () => ({})},
};
const env = {};
const pageLoader = key => pageImports[key] ?? (key.startsWith('@/') || key === 'next/link' ? anyModule(key) : undefined);
const oregon = load('app/guides/[slug]/page.tsx', pageLoader, {process: {env}});
const washington = load('app/washington/[id]/page.tsx', pageLoader, {process: {env}});
const setEnv = values => { for (const key of Object.keys(env)) delete env[key]; Object.assign(env, values); };

function assertSave(node, href, name, identity) {
  assert.equal(node?.type, SaveGuideButton, 'a Save guide control is rendered');
  assert.deepEqual({href: node.props.href, name: node.props.name, guide: plain(node.props.guide)}, {href, name, guide: identity});
  assert.ok(savedGuides.decodeAccountShortlist({status: 'saved', items: [identity]}, 'save'), 'the identity is one the Saved guides backend accepts');
}
// Rating is the main action: inside "Profile actions" the Save control comes after the Rate button and its status.
function assertSecondary(section) {
  const kids = collect(section);
  const rate = kids.findIndex(node => node.type === 'button' && /guide-rate/.test(node.props.className));
  const save = kids.findIndex(node => node.type === SaveGuideButton);
  assert.ok(rate >= 0 && save > rate, 'Save follows the Rate button');
}

test('Oregon profile: Save is passed to the rating block, and follows Rate when reviews are closed', async () => {
  setEnv({NEXT_PUBLIC_RMG_LAUNCH_ENABLED: 'true'});
  const live = collect(await oregon.default({params: Promise.resolve({slug: 'og-0001234'})}));
  const engagement = live.find(node => node.type === GuideEngagement);
  assertSave(engagement.props.saveAction, '/guides/og-0001234', 'Fixture Guide', {jurisdiction: 'OR', sourceId: 'OG.0001234'});
  setEnv({});
  const closed = collect(await oregon.default({params: Promise.resolve({slug: 'og-0001234'})}));
  const actions = closed.find(node => node.type === 'section' && node.props.className === 'guide-actions');
  assertSave(collect(actions).find(node => node.type === SaveGuideButton), '/guides/og-0001234', 'Fixture Guide', {jurisdiction: 'OR', sourceId: 'OG.0001234'});
  assertSecondary(actions);
});

test('Washington profile: listed guides can be saved; unlisted (suppressed) records cannot', async () => {
  setEnv({RMG_LAUNCH_ENABLED: 'true'});
  const live = collect(await washington.default({params: Promise.resolve({id: 'wa-101'})}));
  assertSave(live.find(node => node.type === GuideEngagement).props.saveAction, '/washington/wa-101', 'Listed WA', {jurisdiction: 'WA', sourceId: 'wa-101'});
  setEnv({});
  const closed = collect(await washington.default({params: Promise.resolve({id: 'wa-101'})}));
  assertSave(closed.find(node => node.type === SaveGuideButton), '/washington/wa-101', 'Listed WA', {jurisdiction: 'WA', sourceId: 'wa-101'});
  for (const values of [{RMG_LAUNCH_ENABLED: 'true'}, {}]) {
    setEnv(values);
    const unlisted = collect(await washington.default({params: Promise.resolve({id: 'wa-102'})}));
    assert.equal(unlisted.some(node => node.type === SaveGuideButton), false);
    assert.equal(unlisted.find(node => node.type === GuideEngagement)?.props.saveAction, undefined);
  }
});

test('national profile: Save uses the (US, card id) identity, after Rate', () => {
  const imports = {'../state-areas': {regionHref: () => ''}, '@/lib/national-profiles/pending-engagement': load('lib/national-profiles/pending-engagement.ts'), '../breadcrumbs': {breadcrumbJson: () => ''}, '../guide-finder/operator-facts': {profileWebsiteFacts: () => []}, '../guide-finder/pilot-operator-facts': {operatorFacts: () => undefined}};
  const render = load('lib/national-profiles/render.tsx', key => imports[key] ?? pageImports[key] ?? (key.startsWith('@/') ? anyModule(key) : undefined));
  const profile = JSON.parse(read('lib/national-profiles/data/alabama.json')).profiles[0];
  const path = `/alabama/${profile.id}`;
  const live = render.ProfileEngagement({profile, path, env: {NEXT_PUBLIC_RMG_LAUNCH_ENABLED: 'true'}});
  assert.equal(live.type, GuideEngagement);
  assertSave(live.props.saveAction, path, profile.name, {jurisdiction: 'US', sourceId: profile.id});
  const closed = collect(render.ProfileEngagement({profile, path, env: {}}));
  const actions = closed.find(node => node.type === 'section' && node.props.className === 'guide-actions');
  assertSave(collect(actions).find(node => node.type === SaveGuideButton), path, profile.name, {jurisdiction: 'US', sourceId: profile.id});
  assertSecondary(actions);
});

test('GuideEngagement places the Save control inside Profile actions after the Rate button, styled as a quiet text action', () => {
  const source = read('components/launch/GuideEngagement.tsx');
  const actions = source.slice(source.indexOf('<section className="guide-actions"'), source.indexOf('</section> : <section'));
  assert.ok(actions.indexOf('guide-rate') >= 0 && actions.indexOf('{saveAction}') > actions.lastIndexOf('guide-rate'));
  const css = read('app/globals.css');
  assert.match(css, /\.guide-actions \.save-guide-button \{[^}]*background: transparent;[^}]*text-decoration: underline/);
  assert.match(css, /\.guide-actions \.save-guide-button\.saved \{[^}]*background: transparent/);
  const classes = [...read('components/SaveGuideButton.tsx').matchAll(/className=(\{[^}]*\}|"[^"]*")/g)].map(match => match[1]);
  assert.ok(classes.length >= 2);
  for (const value of classes) assert.doesNotMatch(value, /(^|[\s"'])button([\s"']|$)/, 'never the primary .button style');
});
