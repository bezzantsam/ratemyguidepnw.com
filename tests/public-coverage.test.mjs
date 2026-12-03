import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const exports = {};
const source = readFileSync('lib/public-coverage.ts', 'utf8');
vm.runInNewContext(
  ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText,
  { exports },
);
const summarize = exports.summarizePublicSourceCoverage;
const plain = (value) => JSON.parse(JSON.stringify(value));

test('counts visible profiles by original source state, not affiliation labels', () => {
  const result = summarize([
    { id: 'OR-1', sourceState: 'Oregon', publicVisible: true, states: ['Oregon', 'Washington'] },
    { id: 'OR-1', sourceState: 'Oregon', publicVisible: true },
    { id: 'WA-1', sourceState: 'Washington', publicVisible: true },
    { id: 'CA-1', sourceState: 'California', publicVisible: true },
  ]);
  assert.equal(result.visibleProfileCount, 3);
  assert.deepEqual(plain(result.states), [
    { state: 'California', profileCount: 1 },
    { state: 'Oregon', profileCount: 1 },
    { state: 'Washington', profileCount: 1 },
  ]);
});

test('excludes preview, fixture, nonpublic, pending, and unkeyed entries', () => {
  const result = summarize([
    { id: 'OR-1', sourceState: 'Oregon', publicVisible: true },
    { id: 'CA-preview', sourceState: 'California', publicVisible: true, previewOnly: true },
    { id: 'WA-fixture', sourceState: 'Washington', publicVisible: true, testFixture: true },
    { id: 'NY-hidden', sourceState: 'New York', publicVisible: false },
    { id: 'TX-pending', sourceState: 'Texas', publicVisible: true, publicationStatus: 'pending' },
    { id: 'missing-visibility', sourceState: 'Oregon' },
    { id: 'missing-state', publicVisible: true },
  ]);
  assert.equal(result.visibleProfileCount, 1);
  assert.deepEqual(plain(result.states), [{ state: 'Oregon', profileCount: 1 }]);
});

test('an empty eligible directory yields no claimed coverage', () => {
  assert.deepEqual(plain(summarize([])), { visibleProfileCount: 0, states: [] });
});
