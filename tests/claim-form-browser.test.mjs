// Real clicks on the real claim form in a real browser. The other claim form tests call the buttons' handlers
// directly, so they cannot see what the browser itself does with a click: React used to turn "Next" into
// "Submit claim request" while the click was still being handled, and the browser then submitted the form.
import test, {after, before} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {dirname, extname, resolve} from 'node:path';
import ts from 'typescript';
import {chromium} from 'playwright-core';

const executablePath = process.env.BROWSER_EXECUTABLE;
if (!executablePath) throw Error('Set BROWSER_EXECUTABLE to a local browser');

/** Put the form, React and everything they import into one script: no server, no sign-in, no network. */
function bundle(entries) {
  const modules = new Map();
  const locate = (name, from) => {
    if (!name.startsWith('.') && !name.startsWith('@/')) return createRequire(from).resolve(name);
    const base = name.startsWith('@/') ? resolve(name.slice(2)) : resolve(dirname(from), name);
    const file = [base, `${base}.tsx`, `${base}.ts`].find(path => extname(path) && existsSync(path));
    assert.ok(file, `${name} imported by ${from}`);
    return file;
  };
  const add = file => {
    if (modules.has(file) || file.endsWith('.production.js')) return;
    // The "claim received" message shares a file with the whole review form, which this test does not need.
    if (file.endsWith('/SubmissionViews.tsx')) { modules.set(file, 'exports.SubmissionStatus=()=>null;'); return; }
    modules.set(file, '');
    let code = readFileSync(file, 'utf8');
    if (file.endsWith('.json')) { modules.set(file, `module.exports=${code}`); return; }
    if (!file.includes('/node_modules/')) code = ts.transpileModule(code, {fileName: file.replace(/\.mjs$/, '.ts'), compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true}}).outputText;
    code = code.replace(/\brequire\((['"])([^'"]+)\1\)/g, (_, quote, name) => {
      const path = locate(name, file); add(path); return `require(${JSON.stringify(path)})`;
    });
    modules.set(file, code);
  };
  entries.forEach(add);
  const table = [...modules].map(([file, code]) => `${JSON.stringify(file)}:function(module,exports,require){${code}\n}`).join(',\n');
  return `var process={env:{NODE_ENV:'development'}};window.load=(function(){var table={${table}},cache={};return function load(file){
    if(!cache[file]){cache[file]={exports:{}};table[file](cache[file],cache[file].exports,load);}return cache[file].exports;};})();`;
}
const here = createRequire(import.meta.url);
const files = {form: resolve('components/launch/ClaimForm.tsx'), react: here.resolve('react'), dom: here.resolve('react-dom/client')};
const script = bundle(Object.values(files));

let browser;
before(async () => { browser = await chromium.launch({executablePath, headless: true}); });
after(() => browser?.close());

async function withForm(run) {
  const page = await browser.newPage();
  try {
    const errors = [], requests = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => { requests.push(route.request().url()); return route.abort(); });
    await page.setContent('<main id="root"></main>');
    await page.addScriptTag({content: script});
    await page.evaluate(({form, react, dom}) => {
      window.sent = [];
      const {createElement} = window.load(react), {ClaimForm} = window.load(form);
      window.load(dom).createRoot(document.getElementById('root')).render(createElement(ClaimForm, {
        intake: createElement('p', null, 'Optional questions'), businessName: 'Reel Deal Charters', initialWebsite: 'https://reeldeal.example',
        onSubmit: async draft => { window.sent.push(draft); return {id: '10000000-0000-4000-8000-000000000001', status: 'pending'}; }}));
    }, files);
    const at = step => page.getByText(`Step ${step} of 3`, {exact: false}).waitFor({timeout: 5000});
    await at(1);
    await run({page, at, next: page.getByRole('button', {name: 'Next', exact: true}), back: page.getByRole('button', {name: 'Back', exact: true}),
      submit: page.getByRole('button', {name: 'Submit claim request'}), name: page.getByLabel('Your name'),
      sent: () => page.evaluate(() => window.sent)});
    assert.deepEqual(errors, []);
    assert.deepEqual(requests, []);
  } finally { await page.close(); }
}

test('Next only opens the last step; nothing is submitted and no error shows', {timeout: 60000}, () =>
  withForm(async ({page, at, next, submit, sent}) => {
    await next.click(); await at(2);
    await next.click(); await at(3);
    await submit.waitFor();
    assert.equal(await page.getByRole('alert').count(), 0, 'no "Enter your name" error before the guide has typed anything');
    assert.deepEqual(await sent(), []);
  }));

test('a guide who goes back and presses Next again does not send the claim early', {timeout: 60000}, () =>
  withForm(async ({page, at, next, back, submit, name, sent}) => {
    await next.click(); await at(2);
    await next.click(); await at(3);
    await name.fill('Pat Guide');
    for (const press of [() => next.click(), async () => { await next.focus(); await page.keyboard.press('Enter'); },
      async () => { await next.focus(); await page.keyboard.press('Space'); }]) {
      await back.click(); await at(2);
      await press();
      await page.evaluate(() => new Promise(done => setTimeout(done, 50)));
      assert.deepEqual(await sent(), [], 'only the Submit button sends the claim');
      await at(3);
    }
    await submit.click();
    await page.waitForFunction(() => window.sent.length > 0, undefined, {timeout: 5000});
    const claims = await sent();
    assert.equal(claims.length, 1);
    assert.equal(claims[0].claimantName, 'Pat Guide');
  }));
