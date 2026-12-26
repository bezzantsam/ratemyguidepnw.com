import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

function load(path, imports = {}) {
  const code = ts.transpileModule(readFileSync(path, 'utf8'), {compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true,
  }, fileName: path}).outputText;
  const exports = {};
  vm.runInNewContext(code, {exports, require: key => {
    assert.ok(Object.hasOwn(imports, key), 'unexpected robots dependency: ' + key);
    return imports[key];
  }});
  return exports;
}

const share = load('lib/canonical-share.ts');
const policy = load('lib/robots-policy.ts', {'./canonical-share': share});

test('production robots disallow training scrapers and keep search plus social preview crawlers on the default allow', () => {
  const robots = policy.productionRobots();
  assert.equal(robots.sitemap, 'https://rateyourguide.com/sitemap.xml');
  const rules = robots.rules;
  assert.ok(Array.isArray(rules));
  const named = new Set(rules.filter(rule => rule.userAgent !== '*').map(rule => rule.userAgent));
  for (const agent of policy.DISALLOWED_CRAWLERS) {
    const rule = rules.find(entry => entry.userAgent === agent);
    assert.equal(rule?.disallow, '/', agent);
    assert.equal(rule?.allow, undefined, agent);
  }
  for (const agent of policy.SEARCH_AND_SOCIAL_CRAWLERS) {
    assert.equal(named.has(agent), false, agent);
  }
  const fallback = rules.find(rule => rule.userAgent === '*');
  assert.equal(fallback.allow, '/');
  assert.equal(fallback.disallow, '/api/');
  assert.equal(named.has('Googlebot'), false);
  assert.equal(named.has('Bingbot'), false);
  assert.equal(named.has('facebookexternalhit'), false);
});
