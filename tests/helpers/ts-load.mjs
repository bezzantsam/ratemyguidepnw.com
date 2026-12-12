// Patch 18 test helper: loads a TypeScript/TSX module and everything it imports from the application (relative paths, the @/ alias,
// .json) through the TypeScript transpiler, in one CommonJS graph. Packages are NOT loaded: pass them in `externals`
// (for example 'react/jsx-runtime' and 'next/link'). Run from the application root. Needs `typescript`.
import {existsSync, readFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import ts from 'typescript';

const root = process.cwd();
const candidates = base => [base, base + '.ts', base + '.tsx', base + '.json', join(base, 'index.ts'), join(base, 'index.tsx')];

// Patch 55: the "Conditions now" card asks outside agencies for live data, so in a loaded page it is an empty component unless the test passes its
// own '@/components/ConditionsNow'; tests/conditions.test.mjs loads the card itself with recorded agency answers.
const DEFAULT_EXTERNALS = {'@/components/ConditionsNow': {__esModule: true, default: () => null}};

export function loadGraph(entry, {externals = {}, env = {}} = {}) {
  externals = {...DEFAULT_EXTERNALS, ...externals};
  const cache = new Map();
  const find = (from, spec) => {
    const base = spec.startsWith('@/') ? join(root, spec.slice(2)) : resolve(dirname(from), spec);
    const found = candidates(base).find(path => existsSync(path) && !path.endsWith('/') && /\.[a-z]+$/.test(path) && readFileSync(path) !== undefined);
    if (!found) throw new Error(`${from}: cannot resolve ${spec}`);
    return found;
  };
  const load = path => {
    if (cache.has(path)) return cache.get(path).exports;
    const module = {exports: {}};
    cache.set(path, module);
    if (path.endsWith('.json')) { module.exports = JSON.parse(readFileSync(path, 'utf8')); return module.exports; }
    const code = ts.transpileModule(readFileSync(path, 'utf8'), {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX, resolveJsonModule: true}, fileName: path}).outputText;
    const requireFrom = spec => {
      if (Object.hasOwn(externals, spec)) return externals[spec];
      if (spec.startsWith('.') || spec.startsWith('@/')) return load(find(path, spec));
      throw new Error(`${path}: unexpected package ${spec}`);
    };
    new Function('exports', 'require', 'module', 'process', code)(module.exports, requireFrom, module, {env});
    return module.exports;
  };
  return load(resolve(entry));
}

/** A jsx runtime that expands function components, so a page renders to one plain tree of elements: {type, props}. */
export const expandingRuntime = {
  Fragment: props => props.children,
  jsx: (type, props) => (typeof type === 'function' ? type(props) : {type, props}),
  jsxs: (type, props) => (typeof type === 'function' ? type(props) : {type, props}),
};
export const linkStub = {__esModule: true, default: props => ({type: 'a', props})};

export function collect(root) {
  const found = [];
  const visit = node => {
    if (node == null || typeof node === 'boolean') return;
    if (Array.isArray(node)) return node.forEach(visit);
    if (typeof node === 'object' && node.type) { found.push(node); visit(node.props?.children); }
  };
  visit(root);
  return found;
}
export const flatten = value => Array.isArray(value) ? value.map(flatten).join('') : typeof value === 'object' && value ? flatten(value.props?.children) : value == null || typeof value === 'boolean' ? '' : String(value);
/**
 * The texts of the list items among `nodes`. The species chips of a card are one string of <li> items (lib/state-page.ts chipItems, written that way to keep
 * the page's flight data small), so a <ul> with dangerouslySetInnerHTML is read here; every other <li> is read from its children.
 */
export const chipTexts = nodes => nodes.flatMap(node => {
  const html = node.props?.dangerouslySetInnerHTML?.__html;
  if (node.type === 'ul' && typeof html === 'string') return [...html.matchAll(/<li>(.*?)<\/li>/g)].map(item => item[1].replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'));
  return node.type === 'li' ? [flatten(node.props.children)] : [];
});
