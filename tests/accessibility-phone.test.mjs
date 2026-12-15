import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const source = file => readFileSync(file,'utf8');

test('Ask opens modally and moves focus before suggestions disappear',()=>{
  const panel=source('components/GuideFinderHelpPanel.tsx');
  assert.match(panel,/<dialog ref=\{dialog\} onCancel=/);
  assert.match(panel,/panel\?\.showModal\(\)/);
  const ask=panel.slice(panel.indexOf('const ask ='),panel.indexOf('const onSubmit ='));
  assert.match(ask,/input\.current\?\.focus\(\);\s*setTurns/);
});

test('filter removal has a destination even with the trip controls collapsed',()=>{
  const file=source('components/UnifiedSearch.tsx');
  assert.match(file,/document\.activeElement!==field\)searchRef\.current\?\.focus\(\)/);
  const removals=file.split('\n').filter(line=>line.includes('>Remove ')&&line.includes('<button'));
  assert.ok(removals.length>=15);
  for(const line of removals)assert.match(line,/focusFilter\(|searchRef\.current\?\.focus\(/);
});

test('inline links have a persistent cue and listing citations have a 24px minimum',()=>{
  const css=source('components/GuideFinder.module.css');
  assert.match(css,/\.cardWhere a, \.error a\s*\{\s*text-decoration: underline/);
  assert.match(source('components/DirectoryBrowse.module.css'),/\.directoryPage > p a,[^{]+\{\s*text-decoration: underline/);
  const ref=css.match(/\.ref\s*\{([^}]+)\}/)[1];
  assert.match(ref,/min-inline-size: max\(24px,/);
  assert.match(ref,/min-block-size: 24px/);
});

test('write-up errors reveal the field and retain its help alongside the error',()=>{
  const review=source('components/launch/SubmissionViews.tsx');
  assert.match(review,/problem===reviewBodyError[\s\S]*?details\.open=true;\s*field\?\.focus/);
  assert.ok(review.includes('${prefix}-body-help ${prefix}-error'));
  assert.ok(review.includes('id={`${prefix}-error`} role="alert"'));
});

test('website request errors name a control and listing totals include both catalogs',()=>{
  const form=source('components/WebsiteRequestForm.tsx');
  for(const field of ['phone','businessName','state','notes','currentWebsite']){
    assert.ok(form.includes("field:'"+field+"'"));
    assert.ok(form.includes("validation('"+field+"')"));
  }
  assert.match(form,/'aria-describedby':invalid===field/);
  assert.doesNotMatch(form,/digits only/);
  assert.match(source('app/for-guides/page.tsx'),/Showing \{Math.min\(matches.length,12\)\+national.length\}/);
});

test('profile headings can wrap an unbroken name inside the 250px phone hero',()=>{
  assert.match(source('app/globals.css'),/\.profile-hero h1\s*\{[^}]*overflow-wrap:\s*anywhere/);
});
