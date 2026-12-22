// Patch 53: the floating help bot. Availability, excluded paths, lazy loading, page context, site answers grounded in
// the site's own copy and prices, and accessibility basics. Runs with the other Guide Finder tests (compiled, offline,
// MockProvider, no key, no network).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import GuideFinderLauncher, { loadHelpPanel } from '../../components/GuideFinderLauncher';
import GuideFinderLauncherMount from '../../components/GuideFinderLauncherMount';
import AskBesideSearch from '../../components/AskBesideSearch';
import type { Env, GuideFinderConfig } from '../../lib/guide-finder/config';
import { helpBotAvailable, readConfig } from '../../lib/guide-finder/config';
import { resolvePageContext, scopedQuestion } from '../../lib/guide-finder/context';
import { StubDirectoryAdapter } from '../../lib/guide-finder/directory-adapter';
import { searchAnswer } from '../../lib/guide-finder/engine';
import { createHandler } from '../../lib/guide-finder/handler';
import { ASK_EVENT, HELP_HIDDEN_PREFIXES, cleanPagePath, helpHiddenOn } from '../../lib/guide-finder/page-context';
import type { Provider, StartRequest } from '../../lib/guide-finder/provider';
import type { MockScript } from '../../lib/guide-finder/provider-mock';
import { MockProvider } from '../../lib/guide-finder/provider-mock';
import { Limiter, MemoryCounterStore } from '../../lib/guide-finder/rate-limit';
import { getCatalog } from '../../lib/guide-finder/search';
import { searchPage } from '../../lib/guide-finder/service';
import { SITE_TOPICS, claimsOpen, matchSiteFacts, siteFacts, siteRules } from '../../lib/guide-finder/site-knowledge';
import { executeTool, CardRegistry } from '../../lib/guide-finder/tools';
import type { SiteFactCard } from '../../lib/guide-finder/types';
import { claimAvailability } from '../../lib/guide-claims';
import { FOUNDING_OFFER, WEBSITE_PLANS, annualPrice } from '../../lib/website-plans/plans.mjs';
import { FOUNDING_PREMIUM_OFFER } from '../../lib/guide-premium/founding-offer.mjs';
import { readReply } from './helpers';

const tree = process.env.GF_TREE ?? '';
const source = (file: string): string => readFileSync(join(tree, file), 'utf8');
const catalog = getCatalog();

// next/navigation is a stand-in under node --test; give it the one hook the launcher uses.
let currentPath = '/';
(require('next/navigation') as Record<string, unknown>).usePathname = () => currentPath;
const at = <T,>(path: string, run: () => T): T => { currentPath = path; try { return run(); } finally { currentPath = '/'; } };

const ON: Env = { GUIDE_FINDER_ENABLED: 'true', GUIDE_FINDER_ASSISTANT: 'true', ANTHROPIC_API_KEY: 'test-key-not-real', GUIDE_FINDER_IP_SALT: 'salt' };
const SEARCH: Env = { GUIDE_FINDER_ENABLED: 'true', GUIDE_FINDER_IP_SALT: 'salt' };
const MOCK: Env = { ...SEARCH, GUIDE_FINDER_ASSISTANT: 'true', GUIDE_FINDER_PROVIDER: 'mock' };
// Fake, test-mode values only: what lib/guide-premium/stripe.mjs needs to call checkout enabled. Nothing here is a real key.
const PREMIUM: Env = {
  RMG_CLAIMS_ENABLED: 'true', NEXT_PUBLIC_RMG_CLAIMS_ENABLED: 'true', RMG_PREMIUM_BOOKING_ENABLED: 'true', RMG_PREMIUM_STRIPE_MODE: 'test',
  STRIPE_SECRET_KEY: 'sk_test_fake', NEXT_PUBLIC_SITE_URL: 'https://preview.example', NEXT_PUBLIC_SUPABASE_URL: 'https://qa.example.supabase.co',
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'publishable-fake', RMG_PREMIUM_BILLING_ENABLED: 'true', RMG_PREMIUM_WEBHOOK_ENABLED: 'true',
  STRIPE_WEBHOOK_SECRET: 'whsec_fake', SUPABASE_SERVICE_ROLE_KEY: 'service-fake', STRIPE_PREMIUM_ANNUAL_PRICE_ID: 'price_fake',
};

function makeHandler(env: Env, options: { script?: MockScript; site?: Env | null; seen?: StartRequest[] } = {}) {
  const config: GuideFinderConfig = readConfig(env);
  const mock = new MockProvider(catalog, options.script ?? 'default');
  const provider: Provider = { name: mock.name, model: mock.model, start: (request) => { options.seen?.push(request); return mock.start(request); } };
  const facts = options.site === null ? undefined : siteFacts(options.site ?? {});
  return createHandler({
    config: () => config, catalog, directory: new StubDirectoryAdapter(),
    limiter: (settings) => new Limiter(new MemoryCounterStore(), settings), provider: () => provider, log: () => {},
    ...(facts ? { site: () => facts } : {}),
  });
}
const post = (body: unknown) => new Request('https://rateyourguide.test/api/guide-finder', {
  method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.9' }, body: JSON.stringify(body),
});
const siteEvent = (events: Record<string, unknown>[]): SiteFactCard[] => (events.find((event) => event.type === 'site')?.facts as SiteFactCard[] | undefined) ?? [];

// ---------- lazy loading (first, before anything else loads the panel) ----------

test('lazy load: the launcher does not load the panel or the Guide Finder component until loadHelpPanel() runs', async () => {
  const panel = require.resolve('../../components/GuideFinderHelpPanel');
  const finder = require.resolve('../../components/GuideFinder');
  assert.equal(require.cache[panel], undefined, 'panel not loaded with the launcher');
  assert.equal(require.cache[finder], undefined, 'Guide Finder component not loaded with the launcher');
  const loaded = await loadHelpPanel();
  assert.equal(typeof loaded.default, 'function');
  assert.ok(require.cache[panel], 'loaded on demand');
  const launcher = source('components/GuideFinderLauncher.tsx');
  assert.match(launcher, /lazy\(loadHelpPanel\)/);
  assert.match(launcher, /=> import\('\.\/GuideFinderHelpPanel'\)/);
  assert.doesNotMatch(launcher, /^import .*GuideFinderHelpPanel|^import .*'\.\/GuideFinder'/m, 'no static import of the panel');
});

test('launcher stays small: at most 3 KB of code and only tiny imports', () => {
  const code = source('components/GuideFinderLauncher.tsx').replace(/^\s*\/\/.*$/gm, '').replace(/\n\s*\n/g, '\n');
  assert.ok(Buffer.byteLength(code) <= 3072, `launcher is ${Buffer.byteLength(code)} bytes`);
  const imports = [...source('components/GuideFinderLauncher.tsx').matchAll(/^import .* from '([^']+)';$/gm)].map((match) => match[1]).sort();
  assert.deepEqual(imports, ['../lib/guide-finder/page-context', './GuideFinderLauncher.module.css', 'next/navigation', 'react']);
  assert.doesNotMatch(source('lib/guide-finder/page-context.ts'), /^import /m, 'page-context.ts imports nothing');
  assert.ok(Buffer.byteLength(source('components/GuideFinderLauncher.module.css')) <= 1400);
});

// ---------- availability ----------

test('availability: the launcher exists only when the assistant would answer (server decides)', () => {
  const off: Env[] = [
    {}, { GUIDE_FINDER_ENABLED: 'true' }, // production today: Guide Finder on, assistant off
    { GUIDE_FINDER_ENABLED: 'true', GUIDE_FINDER_ASSISTANT: 'true' }, // no key
    { GUIDE_FINDER_ENABLED: 'true', ANTHROPIC_API_KEY: 'k' }, // key but assistant flag off
    { ...ON, GUIDE_FINDER_KILL: 'true' }, { ...ON, GUIDE_FINDER_ENABLED: 'false' },
    { ...ON, VERCEL: '1' }, // on Vercel without a shared counter store
  ];
  for (const env of off) {
    assert.equal(helpBotAvailable(env), false, JSON.stringify(env));
    assert.equal(renderToStaticMarkup(<GuideFinderLauncherMount env={env} />), '', JSON.stringify(env));
  }
  const on: Env[] = [ON, { ...ON, VERCEL: '1', SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'k' }];
  for (const env of on) {
    assert.equal(helpBotAvailable(env), true, JSON.stringify(env));
    const html = at('/florida', () => renderToStaticMarkup(<GuideFinderLauncherMount env={env} />));
    assert.match(html, /<button[^>]*aria-label="Ask a question about guides or Rate Your Guide"/);
    assert.match(html, /<span>Ask<\/span>/);
    assert.doesNotMatch(html, /role="dialog"/, 'the panel is not rendered until clicked');
  }
});

test('excluded paths: no launcher on /admin, /api, /site-preview or /guide-finder (and below them)', () => {
  assert.deepEqual([...HELP_HIDDEN_PREFIXES], ['/admin', '/api', '/site-preview', '/guide-finder']);
  for (const path of ['/admin', '/admin/claims', '/api/guide-finder', '/site-preview', '/site-preview/x', '/guide-finder']) {
    assert.equal(helpHiddenOn(path), true, path);
    assert.equal(at(path, () => renderToStaticMarkup(<GuideFinderLauncher />)), '', path);
  }
  for (const path of ['/', '/florida', '/florida/fl-some-charter', '/guides/jane-doe', '/for-guides', '/administrator', '/guide-finders']) {
    assert.equal(helpHiddenOn(path), false, path);
    assert.match(at(path, () => renderToStaticMarkup(<GuideFinderLauncher />)), /aria-haspopup="dialog"/, path);
  }
  assert.match(source('app/layout.tsx'), /<GuideFinderLauncherMount \/>/);
});

// ---------- page context ----------

test('context: the panel sends its path; paths are validated; the server resolves state and listing from its own records', async () => {
  const { helpRequestBody } = await loadHelpPanel();
  assert.deepEqual(helpRequestBody('guides here?', [], '/florida'), { question: 'guides here?', history: [], context: { path: '/florida' } });
  assert.equal(cleanPagePath('/florida/'), '/florida');
  for (const bad of ['florida', '/a?b=1', '/a#x', '/../etc', '//evil.example', `/${'a'.repeat(250)}`, 'javascript:alert(1)', 42, null]) assert.equal(cleanPagePath(bad), undefined, String(bad));

  const listing = catalog.cardByKey('alabama/al-sea-hunter');
  assert.ok(listing);
  const directory = new StubDirectoryAdapter();
  assert.deepEqual(await resolvePageContext('/alabama', catalog, directory), { path: '/alabama', state: 'Alabama' });
  assert.equal((await resolvePageContext('/alabama/al-sea-hunter', catalog, directory)).card?.key, 'alabama/al-sea-hunter');
  assert.deepEqual(await resolvePageContext('/alabama/no-such-listing', catalog, directory), { path: '/alabama/no-such-listing', state: 'Alabama' });
  assert.deepEqual(await resolvePageContext('/al', catalog, directory), { path: '/al' }, 'only the real page slug, not an abbreviation');
  assert.deepEqual(await resolvePageContext('/for-guides', catalog, directory), { path: '/for-guides' });
  assert.deepEqual(await resolvePageContext('/guides/jane-doe', catalog, directory), { path: '/guides/jane-doe', state: 'Oregon' });
  assert.equal(scopedQuestion('tarpon guides near Islamorada', { path: '/alabama', state: 'Alabama' }, catalog, () => false), 'tarpon guides near Islamorada', 'a question with its own place is left alone');
  assert.equal(scopedQuestion('red snapper charters here', { path: '/alabama', state: 'Alabama' }, catalog, () => false), 'red snapper charters in Alabama');
});

test('context through the API: "this guide" on a profile answers with that listing; "here" on a state page searches that state', async () => {
  const handler = makeHandler(SEARCH);
  const profile = await readReply(await handler(post({ question: 'what does this guide fish for?', context: { path: '/alabama/al-sea-hunter' } })));
  assert.equal(profile.status, 200);
  assert.deepEqual(profile.cards.map((card) => card.key), ['alabama/al-sea-hunter']);
  const state = await readReply(await handler(post({ question: 'any red snapper charters here?', context: { path: '/alabama' } })));
  assert.ok(state.cards.length > 0);
  for (const card of state.cards) assert.equal(card.state, 'Alabama');
  const elsewhere = await readReply(await handler(post({ question: 'tarpon near Islamorada', context: { path: '/alabama' } })));
  assert.ok(elsewhere.cards.length > 0 && elsewhere.cards.every((card) => card.state === 'Florida'), 'the page never overrides a place the visitor named');
  // A malformed context is a bad request; a path that is not a site path is ignored.
  assert.equal((await handler(post({ question: 'tarpon near Islamorada', context: '/alabama' }))).status, 400);
  assert.equal((await handler(post({ question: 'tarpon near Islamorada', context: [] }))).status, 400);
  const ignored = await readReply(await handler(post({ question: 'what does this guide fish for?', context: { path: 'https://evil.example/alabama/al-sea-hunter' } })));
  assert.equal(ignored.status, 200);
  assert.ok(!ignored.cards.some((card) => card.key === 'alabama/al-sea-hunter'));
});

test('context in assistant mode: the model is told which page, the listing gets a citable ref, limits and guard still apply', async () => {
  const seen: StartRequest[] = [];
  const handler = makeHandler(MOCK, { seen });
  const reply = await readReply(await handler(post({ question: 'is this charter any good for amberjack?', context: { path: '/alabama/al-sea-hunter' } })));
  assert.equal(reply.mode, 'assistant');
  assert.match(seen[0]?.blocks?.page ?? '', /Sea Hunter/);
  assert.match(seen[0]?.blocks?.page ?? '', /ref L1/);
  assert.match(seen[0]?.retrieved ?? '', /"ref":"L1"/);
  assert.ok(reply.cards.some((card) => card.key === 'alabama/al-sea-hunter'), 'the page listing is cited');
  assert.match(seen[0]?.system ?? '', /## The page the visitor is on/);
});

// ---------- site answers ----------

const usd = (amount: number): string => `$${amount.toLocaleString('en-US')}`;
const factText = (facts: readonly { lines: readonly string[] }[]): string => facts.flatMap((fact) => fact.lines).join('\n');

test('site facts: website plan prices are exactly the ones in plans.mjs, and no other dollar amount appears', () => {
  for (const env of [{}, PREMIUM, { ...PREMIUM, RMG_PREMIUM_SEARCH_ENABLED: 'true', NEXT_PUBLIC_RMG_LAUNCH_ENABLED: 'true' }]) {
    const facts = siteFacts(env);
    const websites = facts.find((fact) => fact.id === 'websites');
    assert.ok(websites);
    for (const plan of WEBSITE_PLANS) {
      assert.ok(websites.lines.some((line) => line.startsWith(`${plan.name}: ${usd(plan.monthly)} per month, or ${usd(annualPrice(plan.monthly))} per year (two months free).`)), plan.name);
    }
    assert.match(factText([websites]), new RegExp(`first ${FOUNDING_OFFER.months} months free`));
    const allowed = new Set([...WEBSITE_PLANS.flatMap((plan) => [usd(plan.monthly), usd(annualPrice(plan.monthly))]), FOUNDING_PREMIUM_OFFER.formattedPrice.split(' ')[0]]);
    for (const amount of factText(facts).match(/\$[\d,.]+/g) ?? []) assert.ok(allowed.has(amount.replace(/\.$/, '')), `${amount} comes from plans.mjs or founding-offer.mjs`);
  }
  // No price is typed into the knowledge file itself.
  assert.doesNotMatch(source('lib/guide-finder/site-knowledge.ts').replace(/^\s*\/\/.*$/gm, ''), /\$\d|\b19\b|\b39\b|19\.99/);
});

test('site facts follow the page flags: Founding Captain only while /for-guides shows it; claims and reviews match their pages', () => {
  assert.equal(siteFacts({}).some((fact) => fact.id === 'premium'), false, 'premium hidden while checkout is off');
  assert.equal(siteFacts({ ...PREMIUM, RMG_CLAIMS_ENABLED: 'false' }).some((fact) => fact.id === 'premium'), false, 'premium hidden while claims are closed');
  const premium = siteFacts(PREMIUM).find((fact) => fact.id === 'premium');
  assert.ok(premium);
  assert.ok(premium.lines[0]?.startsWith(`Founding captains pay ${FOUNDING_PREMIUM_OFFER.priceLabel} per verified listing.`));
  assert.doesNotMatch(factText([premium]), /Sponsored/, 'search placement only when it is switched on');
  assert.match(factText(siteFacts({ ...PREMIUM, RMG_PREMIUM_SEARCH_ENABLED: 'true' }).filter((fact) => fact.id === 'premium')), /labeled Sponsored/);
  assert.match(factText(siteFacts({}).filter((fact) => fact.id === 'claim')), /Profile claims are currently unavailable/);
  assert.match(factText(siteFacts(PREMIUM).filter((fact) => fact.id === 'claim')), /free to claim/);
  assert.match(factText(siteFacts({}).filter((fact) => fact.id === 'rate')), /Review submissions are currently unavailable/);
  assert.match(factText(siteFacts({ NEXT_PUBLIC_RMG_LAUNCH_ENABLED: 'true' }).filter((fact) => fact.id === 'rate')), /Rate your trip/);
  // The same claim rule as the site header and /for-guides.
  const combos: Env[] = [{}, { RMG_CLAIMS_ENABLED: 'true' }, { RMG_CLAIMS_ENABLED: 'true', NEXT_PUBLIC_RMG_CLAIMS_ENABLED: 'true' }, { RMG_CLAIMS_ENABLED: 'true', RMG_WA_CLAIMS_ENABLED: 'true' }, { NEXT_PUBLIC_RMG_CLAIMS_ENABLED: 'true', RMG_WA_CLAIMS_ENABLED: 'true' }];
  const keys = ['RMG_CLAIMS_ENABLED', 'NEXT_PUBLIC_RMG_CLAIMS_ENABLED', 'RMG_WA_CLAIMS_ENABLED'];
  const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  const set = (values: Record<string, string | undefined>): void => {
    for (const key of keys) { const value = values[key]; if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  };
  try {
    for (const env of combos) { set(env); assert.equal(claimsOpen(env), claimAvailability().open, JSON.stringify(env)); }
  } finally { set(saved); }
  // Each fact quotes its page.
  const quotes: [string, string][] = [['app/terms/page.tsx', 'A moderator\n      can keep or remove the reported review'], ['app/privacy/page.tsx', 'You can browse guides and read published reviews without signing in.'], ['app/about/page.tsx', 'Our goal is to make choosing a fishing guide easier and more transparent.'], ['components/WebsitePlans.tsx', 'No setup fee. Monthly plans can be cancelled any time.'], ['app/for-guides/page.tsx', 'Rate Your Guide charges no booking fee or commission.']];
  for (const [file, quote] of quotes) assert.ok(source(file).includes(quote), `${file} still says it`);
});

test('site questions are recognised; listing questions are not', () => {
  const facts = siteFacts(PREMIUM);
  const topic = (question: string): string[] => matchSiteFacts(question, facts).map((fact) => fact.id);
  assert.deepEqual(topic('How do I rate a guide?'), ['rate']);
  assert.deepEqual(topic('how can I leave a review for my captain'), ['rate']);
  assert.deepEqual(topic('How do I claim my listing?'), ['claim']);
  assert.deepEqual(topic('What does Founding Captain cost?'), ['premium']);
  assert.deepEqual(topic('how much do website plans cost'), ['websites']);
  assert.deepEqual(topic('How are reviews moderated?'), ['moderation']);
  assert.deepEqual(topic('what do you do with my personal data'), ['privacy']);
  assert.deepEqual(topic('do you take a booking fee?'), ['about']);
  for (const listing of ['best rated tarpon guide in Florida', 'does this guide have a website', 'how much is a tarpon charter in Islamorada', 'steelhead on the Deschutes', 'highly reviewed walleye guides']) {
    assert.deepEqual(topic(listing), [], listing);
  }
  assert.deepEqual(matchSiteFacts('What does Founding Captain cost?', siteFacts({})), [], 'nothing to show when the site does not publish it');
});

test('search mode: a site question is answered with the site facts, no listings, and the exact plan prices', async () => {
  const reply = await readReply(await makeHandler(SEARCH)(post({ question: 'How much do website plans cost?', context: { path: '/for-guides' } })));
  assert.equal(reply.mode, 'search');
  const facts = siteEvent(reply.events);
  assert.deepEqual(facts.map((fact) => fact.id), ['websites']);
  assert.equal(reply.cards.length, 0);
  assert.deepEqual(reply.followups, []);
  assert.match(reply.text, /Rate Your Guide’s own pages/);
  for (const plan of WEBSITE_PLANS) assert.match(factText(facts), new RegExp(`\\${usd(plan.monthly)} per month`));
  // Without site facts wired (the old deployment shape) nothing changes.
  const plain = await readReply(await makeHandler(SEARCH, { site: null })(post({ question: 'tarpon near Islamorada' })));
  assert.equal(siteEvent(plain.events).length, 0);
  // The /guide-finder page (no JavaScript) shows them too.
  const page = await searchPage('how do I claim my listing', new Headers({ 'x-forwarded-for': '198.51.100.9' }), () => SEARCH, new MemoryCounterStore());
  assert.equal(page.status, 'ok');
  if (page.status === 'ok') assert.deepEqual(page.result.facts?.map((fact) => fact.id), ['claim']);
});

test('assistant mode: matched facts are attached and shown; the model never prints a price; site_info adds facts', async () => {
  const seen: StartRequest[] = [];
  const reply = await readReply(await makeHandler(MOCK, { seen, site: PREMIUM })(post({ question: 'What does Founding Captain Premium cost?' })));
  assert.equal(reply.mode, 'assistant');
  assert.deepEqual(siteEvent(reply.events).map((fact) => fact.id), ['premium']);
  assert.match(seen[0]?.blocks?.site ?? '', new RegExp(FOUNDING_PREMIUM_OFFER.priceLabel.replace(/[$.]/g, '\\$&')));
  assert.equal(seen[0]?.retrieved, undefined, 'no listing search for a site question');
  assert.match(seen[0]?.system ?? '', /## Questions about Rate Your Guide itself/);
  assert.match(seen[0]?.system ?? '', /premium \(Founding Captain Premium\)/);
  assert.match(reply.text, /box below/);

  const tool = await readReply(await makeHandler(MOCK, { script: 'site-tool' })(post({ question: 'tell me about your packages' })));
  assert.deepEqual(siteEvent(tool.events).map((fact) => fact.id), ['websites']);
  assert.doesNotMatch(tool.text, /\$\d/, 'the output guard removes a price the model writes');
  assert.match(tool.text, /\[price removed\]/);

  const registry = new CardRegistry();
  const context = { catalog, directory: new StubDirectoryAdapter(), registry, site: siteFacts({}) };
  assert.equal((await executeTool({ id: 'a', name: 'site_info', input: { topic: 'refunds' } }, context)).isError, true);
  assert.match((await executeTool({ id: 'b', name: 'site_info', input: { topic: 'premium' } }, context)).content, /not_published/);
  const ok = await executeTool({ id: 'c', name: 'site_info', input: { topic: 'privacy' } }, context);
  assert.deepEqual(ok.facts?.map((fact) => fact.id), ['privacy']);
  assert.doesNotMatch(ok.content, /https?:\/\//);
  assert.deepEqual([...SITE_TOPICS].sort(), siteFacts(PREMIUM).map((fact) => fact.id).sort());
  assert.doesNotMatch(siteRules(siteFacts(PREMIUM)), /\$\d|\b20\d\d\b/, 'the cached prompt section carries no price and no date');
});

test('a listing question on a profile is still a listing question, and searchAnswer without options is unchanged', async () => {
  const directory = new StubDirectoryAdapter();
  const before = await searchAnswer(catalog, directory, 'tarpon near Islamorada');
  const after = await searchAnswer(catalog, directory, 'tarpon near Islamorada', undefined, undefined, { site: siteFacts({}), context: { path: '/alabama', state: 'Alabama' } });
  assert.deepEqual(after.cards.map((card) => card.key), before.cards.map((card) => card.key));
  assert.equal(after.facts, undefined);
});

// ---------- accessibility ----------

test('a11y: dialog semantics, labelled controls, Escape closes, Tab wraps, focus returns to the launcher', async () => {
  const { default: Panel, nextFocus, suggestionsFor, HELP_PANEL_ID } = await loadHelpPanel();
  const html = renderToStaticMarkup(<Panel path="/alabama/al-sea-hunter" onClose={() => {}} />);
  assert.match(html, new RegExp(`<dialog id="${HELP_PANEL_ID}"[^>]*role="dialog"[^>]*aria-modal="true"`));
  const labelledBy = /aria-labelledby="([^"]+)"/.exec(html)?.[1];
  const describedBy = /aria-describedby="([^"]+)"/.exec(html)?.[1];
  assert.ok(labelledBy && html.includes(`<h2 id="${labelledBy}"`), 'the dialog is named by its heading');
  assert.ok(describedBy && html.includes(`id="${describedBy}"`));
  assert.match(html, /<button type="button"[^>]*aria-label="Close"/);
  const inputId = /<input id="([^"]+)"/.exec(html)?.[1];
  assert.ok(inputId && html.includes(`<label for="${inputId}"`), 'the question box has a label');
  assert.match(html, /role="status" aria-live="polite"/);
  for (const suggestion of suggestionsFor('/alabama/al-sea-hunter')) assert.ok(html.includes(suggestion));
  assert.deepEqual(suggestionsFor('/alabama'), ['Which guides are listed here?', 'How do I rate a guide?', 'How do I claim my listing?']);
  assert.deepEqual(suggestionsFor('/privacy'), suggestionsFor('/'));

  const items = ['close', 'chip', 'input', 'send'];
  assert.equal(nextFocus(items, 'send', false), 'close', 'Tab on the last control wraps to the first');
  assert.equal(nextFocus(items, 'close', true), 'send', 'Shift+Tab on the first wraps to the last');
  assert.equal(nextFocus(items, 'chip', false), undefined, 'inside, the browser moves focus');
  assert.equal(nextFocus(items, null, false), 'close', 'focus outside the dialog is pulled back in');

  const panel = source('components/GuideFinderHelpPanel.tsx');
  assert.match(panel, /event\.key === 'Escape'\) \{ event\.stopPropagation\(\); onClose\(\);/);
  assert.match(panel, /input\.current\?\.focus\(\)/, 'focus moves into the dialog');
  assert.match(source('components/GuideFinderLauncher.tsx'), /if \(opened\.current && !open\) \{ \(from\.current \?\? button\.current\)\?\.focus\(\)/, 'focus returns to the button that opened the panel');
  const launcher = at('/', () => renderToStaticMarkup(<GuideFinderLauncher />));
  assert.match(launcher, /type="button"[^>]*aria-label="Ask a question[^"]*"[^>]*aria-haspopup="dialog"[^>]*aria-expanded="false"/);
  assert.match(launcher, /<svg aria-hidden="true"/);
});

test('styles: theme tokens only, 56 px round launcher clear of the safe area, sheet on phones, card on desktop, reduced motion', () => {
  const theme = source('app/theme.css');
  const tokens = new Set([...theme.matchAll(/^\s*(--[a-z0-9-]+):/gm)].map((match) => match[1]));
  for (const file of ['components/GuideFinderLauncher.module.css', 'components/GuideFinderHelpPanel.module.css', 'components/GuideFinderSiteFacts.module.css']) {
    const css = source(file);
    assert.doesNotMatch(css.replace(/\/\*[\s\S]*?\*\//g, ''), /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|!important|:global/i, `${file}: no colour outside the theme`);
    for (const match of css.matchAll(/var\((--[a-z0-9-]+)/g)) {
      if (!match[1]!.startsWith('--_')) assert.ok(tokens.has(match[1]), `${file}: ${match[1]} is a theme.css token`);
    }
    const used = new Set([...source(file.replace('.module.css', '.tsx')).matchAll(/styles\.([A-Za-z]+)/g)].map((m) => m[1]));
    for (const name of used) assert.match(css, new RegExp(`\\.${name}\\b`), `${file}: .${name} is defined`);
  }
  const launcher = source('components/GuideFinderLauncher.module.css');
  assert.match(launcher, /inline-size: 56px; block-size: 56px;/);
  assert.match(launcher, /border-radius: 50%/);
  assert.match(launcher, /env\(safe-area-inset-bottom\)/);
  assert.match(launcher, /env\(safe-area-inset-right\)/);
  assert.match(launcher, /@media \(prefers-reduced-motion: no-preference\)/);
  assert.doesNotMatch(launcher.replace(/@media \(prefers-reduced-motion: no-preference\)[\s\S]*?\n\}/, ''), /transition|animation/, 'motion only when the visitor has not asked for less');
  const panel = source('components/GuideFinderHelpPanel.module.css');
  assert.match(panel, /inline-size: 380px; block-size: 560px;/);
  assert.match(panel, /@media \(max-width: 640px\) \{\s*\.panel \{\s*inset: 0; inline-size: 100%; block-size: 100dvh;/);
  assert.match(panel, /env\(safe-area-inset-top\)/);
  assert.doesNotMatch(panel.replace(/@media \(prefers-reduced-motion: no-preference\)[\s\S]*?\n\}/, ''), /transition|animation/);
  assert.match(panel, /min-block-size: 44px/);
  // The launcher steps aside from the home page's search box (and anything marked data-help-avoid).
  assert.match(source('components/GuideFinderLauncher.tsx'), /\[data-help-avoid\],\.hero \[role="search"\]/);
  assert.match(source('app/page.tsx'), /<form className=\{styles\.search\} method="get" action="\/search" role="search"/);
});

// ---------- "Ask AI" to the right of the home search box ----------

test('ask beside search: a submit to /guide-finder that opens the chat in place when the launcher answers', () => {
  const html = renderToStaticMarkup(<form><AskBesideSearch className="ask" /></form>);
  assert.match(html, /<button type="submit" class="ask" aria-haspopup="dialog" aria-label="Ask AI a question about fishing guides" formAction="\/guide-finder">/i);
  assert.match(html, /<svg aria-hidden="true"[^>]*>.*<\/svg><span>Ask AI<\/span><\/button>/);
  assert.equal(ASK_EVENT, 'ryg-ask-open');
  const button = source('components/AskBesideSearch.tsx');
  assert.match(button, /namedItem\('q'\)/, 'the words already typed go with the event');
  assert.match(button, /if \(!window\.dispatchEvent\(new CustomEvent\(ASK_EVENT, \{ detail, cancelable: true \}\)\)\) event\.preventDefault\(\)/, 'the page is left only when nothing opened the panel');
  const launcher = source('components/GuideFinderLauncher.tsx');
  assert.match(launcher, /if \(off\) return;\s*const ask = \(event: Event\) => \{\s*event\.preventDefault\(\);/, 'the launcher answers only where it is shown');
  assert.match(launcher, /addEventListener\(ASK_EVENT, ask\);\s*return \(\) => removeEventListener\(ASK_EVENT, ask\);/);
  assert.match(launcher, /<HelpPanel path=\{path\} first=\{first\}/);
  const panel = source('components/GuideFinderHelpPanel.tsx');
  assert.match(panel, /if \(words\.length >= 2\) void askFirst\.current\(words\); else setQuestion\(words\);/, 'typed words are asked once; a single letter only fills the box');
  // On the home page it is the last control in the search form, after Search, and only when the assistant would answer.
  const home = source('app/page.tsx');
  assert.match(home, /<button type="submit">Search<\/button>\s*\{\/\*[^*]*\*\/\}\s*\{helpBotAvailable\(process\.env\) && <AskBesideSearch className=\{styles\.ask\} \/>\}\s*<\/form>/);
  assert.match(source('app/home.module.css'), /\.search \.ask \{[^}]*background: var\(--s3\); color: var\(--ink\);/);
});
