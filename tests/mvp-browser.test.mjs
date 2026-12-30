import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {mkdirSync,readdirSync,readFileSync} from 'node:fs';
import {join} from 'node:path';

const origin=process.env.TEST_BASE_URL;
const fakeApi=process.env.TEST_API_URL;
for(const value of [origin,fakeApi]){if(!value||!/^http:\/\/127\.0\.0\.1:\d+$/.test(value))throw new Error('Isolated loopback server URLs are required')}
if(origin===fakeApi)throw new Error('App and backend must use separate owned ports');
const executablePath=process.env.BROWSER_EXECUTABLE;
if(!executablePath) throw new Error('Set BROWSER_EXECUTABLE and use the isolated browser runner.');

test('public MVP discovery and fail-closed identity flow in a browser', {timeout:120000}, async()=>{
 const browser=await chromium.launch({executablePath,headless:true});
 const context=await browser.newContext({viewport:{width:1280,height:800}});
 const requests=[];const localApi=[];const blocked=[];const errors=[];
 await context.route('**/*',async route=>{
  const request=route.request();const url=new URL(request.url());
  if(url.origin===fakeApi){
   requests.push({method:request.method(),path:url.pathname,query:url.search});
   return route.fulfill({status:503,contentType:'application/json',body:'{"error":"backend unavailable"}'});
  }
  if(url.origin===origin){
   if(url.pathname.startsWith('/api/'))localApi.push(url.pathname);
   return route.continue();
  }
  if(url.protocol==='data:'||url.protocol==='blob:')return route.continue();
  blocked.push(url.origin);return route.abort();
 });
 const page=await context.newPage();page.setDefaultTimeout(15000);page.on('pageerror',e=>errors.push(`${page.url()}: ${e.message}`));
 try{
  await page.goto(origin,{waitUntil:'domcontentloaded'});
  await page.getByRole('heading',{name:'Rate your fishing guide.',exact:true}).waitFor();
  await page.goto(`${origin}/guides`,{waitUntil:'domcontentloaded'});
  const q=page.getByRole('searchbox',{name:'Search by guide, business, or keyword'});
  // Synthetic approved fixtures exercise filters without publishing candidate research.
  await page.getByText('Synthetic test fixture — not a real offering.').first().waitFor();
  const species=page.getByLabel('Species');const method=page.getByRole('combobox',{name:/^Fishing methods\b/});
  const more=page.locator('main details').filter({hasText:'More filters and gear'}).first();
  // Filtered lists run to several pages, so each guide is looked up by name inside the filter.
  async function openMore(){if(!(await more.evaluate(el=>el.open)))await more.locator('summary').first().click()}
  async function listed(name,expected){
   await q.fill(name);const row=page.getByRole('link',{name:new RegExp(name)});
   if(expected)await row.first().waitFor();else{await page.getByText('No matching guides.',{exact:false}).waitFor();assert.equal(await row.count(),0,name)}
  }
  // Old links: gear that used to be a method still filters; a method the directory no longer has matches nothing, never everything.
  await page.setViewportSize({width:375,height:812});
  await page.goto(origin+'/guides?method=Downriggers',{waitUntil:'domcontentloaded'});
  await page.getByRole('button',{name:'Remove linked gear: Downriggers'}).waitFor();
  await page.reload({waitUntil:'domcontentloaded'});await page.getByRole('button',{name:'Remove linked gear: Downriggers'}).waitFor();
  await page.goto(origin+'/guides?method=automatic+pot+puller',{waitUntil:'domcontentloaded'});
  await page.getByRole('button',{name:'Remove unavailable filter'}).waitFor();
  assert.equal(await page.locator('.guide-result').count(),0);
  await openMore();assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'method filter fits mobile');
  await page.getByRole('button',{name:'Remove unavailable filter'}).click();
  await page.locator('.guide-result').first().waitFor();assert.equal(await method.inputValue(),'All methods');
  await page.setViewportSize({width:1280,height:800});
  await openMore();await species.selectOption({label:'Salmon'});await method.selectOption({label:'Fly fishing'});
  await listed('Shea Fisher',false); // broad Salmon does not imply Chinook
  await listed('John Hanson',true);
  assert.equal(new URL(page.url()).searchParams.get('species'),'Salmon');
  const water=page.getByRole('combobox',{name:/^Fishing waters\b/});
  await water.selectOption({label:'Fixture Estuary'});
  await page.getByRole('link',{name:/John Hanson/}).first().waitFor();
  await water.selectOption({label:'Fixture River'});
  await page.getByRole('heading',{name:'No matching guides.'}).waitFor();
  assert.equal(await page.getByRole('link',{name:/John Hanson/}).count(),0);
  await page.getByRole('button',{name:'Remove waterway: Fixture River'}).click();
  assert.equal(await species.inputValue(),'Salmon');await openMore();assert.equal(await method.inputValue(),'Fly fishing');
  const filteredUrl=page.url();await page.reload({waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.querySelector('select')!==null&&new URLSearchParams(location.search).get('method')==='Fly fishing');
  await page.getByRole('link',{name:/John Hanson/}).first().click();
  await page.getByText('Synthetic test fixture — not a real offering.').waitFor();
  await page.getByText('Separate listings do not establish a combined trip',{exact:false}).waitFor();
  const aliasRow=page.locator('.guide-enrichment li').filter({has:page.getByText('Synthetic Captain Alias',{exact:true})});
  assert.match(await aliasRow.innerText(),/Directory source/);
  assert.equal(await aliasRow.getByRole('link').count(),0);
  assert.doesNotMatch(await page.content(),/Pending Secret Species|Rejected Secret Method/,'unapproved attributes do not reach the profile HTML or serialized props');
  await page.getByRole('link',{name:'← Search guides'}).click();
  await page.waitForURL(filteredUrl);await page.getByRole('link',{name:/John Hanson/}).first().waitFor();
  await species.selectOption({label:'Chinook Salmon'});
  await listed('John Hanson',false);
  await listed('Shea Fisher',false); // a different method prevents a match
  await openMore();await method.selectOption({label:'Trolling'});await page.getByRole('link',{name:/Shea Fisher/}).first().waitFor();
  await page.getByRole('link',{name:/Shea Fisher/}).first().click();
  await page.getByText('Source explicitly connects:',{exact:false}).waitFor();
  await page.getByRole('link',{name:'← Search guides'}).click();
  await page.getByRole('link',{name:/Shea Fisher/}).first().waitFor();
  await page.goBack();await page.getByRole('heading',{name:'Shea Fisher',exact:true}).waitFor();
  await page.goForward();
  try{await page.getByRole('link',{name:/Shea Fisher/}).first().waitFor()}catch(e){throw new Error(`Forward restore failed at ${page.url()} with text ${(await page.locator('main').innerText()).slice(0,1000)}: ${e.message}`)}
  const html=await page.content();assert.doesNotMatch(html,/Pending Secret Species|Rejected Secret Method/);
  function staticFiles(dir){return readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?staticFiles(join(dir,e.name)):[join(dir,e.name)])}
  for(const file of staticFiles('.next/static'))if(/\.(js|json)$/.test(file))assert.doesNotMatch(readFileSync(file,'utf8'),/Pending Secret Species|Rejected Secret Method/);
  await openMore();await page.getByRole('button',{name:'Clear all filters'}).click();
  // A shareable URL survives refresh and profile navigation, including page 2.
  await page.goto(`${origin}/guides?state=Oregon&area=Coos-Coquille&page=2`,{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>new URLSearchParams(location.search).get('page')==='2');
  await page.getByText('Page 2 of',{exact:false}).first().waitFor();
  const saved=page.url();await page.reload({waitUntil:'domcontentloaded'});
  await page.getByText('Page 2 of',{exact:false}).first().waitFor();
  assert.equal(page.url(),saved);
  await page.locator('.guide-result').first().click();
  await page.getByRole('link',{name:'← Search guides'}).click();
  await page.getByText('Page 2 of',{exact:false}).first().waitFor();assert.equal(page.url(),saved);
  await openMore();await page.getByRole('button',{name:'Clear all filters'}).click();
  await page.waitForURL(`${origin}/guides`);
  await page.goBack();await page.getByText('Page 2 of',{exact:false}).first().waitFor();
  await page.goForward();await page.waitForURL(`${origin}/guides`);
  await page.goto(`${origin}/guides?state=Oregon&state=Washington&area=obsolete&page=999999999&q=a&q=b`,{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>location.search==='');assert.equal(await q.inputValue(),'');
  await page.goto(`${origin}/guides?state=Oregon&page=999999`,{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>new URLSearchParams(location.search).get('page')!=='999999');
  assert.ok(Number(new URL(page.url()).searchParams.get('page'))>1);
  await page.goto(`${origin}/guides?state=Oregon&area=Coos-Coquille&water=Wilson+River`,{waitUntil:'domcontentloaded'});
  await page.getByRole('button',{name:'Washington',exact:true}).click();
  await openMore();assert.equal(await page.getByRole('combobox',{name:/^Area\b/}).inputValue(),'All areas');
  assert.equal(await page.getByRole('combobox',{name:/^Fishing waters\b/}).inputValue(),'All advertised waters');
  await page.goto(`${origin}/guides?state=Oregon&q=John`,{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.querySelector('input[type=search]')?.value==='John');
  await openMore();await page.getByRole('button',{name:'Remove search: John'}).click();assert.equal(await q.inputValue(),'');
  assert.equal(await page.evaluate(()=>document.activeElement?.getAttribute('type')),'search','removing a search returns focus to the search box');
  await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:undefined,configurable:true}));
  await page.getByRole('button',{name:'Copy search link'}).click();
  assert.ok((await page.getByLabel('Search link',{exact:true}).inputValue()).startsWith('https://rateyourguide.com/guides'));
  await page.goto(`${origin}/guides/og-0000047?returnTo=${encodeURIComponent('https://evil.test')}`,{waitUntil:'domcontentloaded'});
  assert.equal(await page.getByRole('link',{name:'← Search guides'}).getAttribute('href'),'/guides');
  await page.goto(`${origin}/guides`,{waitUntil:'domcontentloaded'});await q.fill('John Hanson');
  await page.waitForURL(/\/guides\?q=John/);await page.waitForFunction(()=>document.querySelector('input[type=search]')?.value==='John Hanson');
  if(process.env.BROWSER_SCREENSHOT_DIR){mkdirSync(process.env.BROWSER_SCREENSHOT_DIR,{recursive:true});await page.screenshot({path:join(process.env.BROWSER_SCREENSHOT_DIR,'desktop.png'),fullPage:true})}
  await q.fill('');const historyBefore=await page.evaluate(()=>history.length);await q.focus();await page.keyboard.type('John Hanson');
  assert.equal(await page.evaluate(()=>history.length),historyBefore,'typing replaces history');
  assert.equal(await page.evaluate(()=>document.activeElement?.getAttribute('type')),'search','typing preserves focus');
  await page.getByRole('link',{name:/John Hanson/}).first().waitFor();
  await q.fill('Billy Davis');await page.getByRole('link',{name:/William Davis/}).first().waitFor();
  await q.fill('John Hansno');await page.getByRole('link',{name:/John Hanson/}).first().waitFor();
  await q.fill('zzzxqv nonexistent');await page.getByText('No matching guides.',{exact:false}).waitFor();
  // Empty searches offer explicit, counted alternatives and preserve URL history.
  const recovery=page.getByRole('list',{name:'Ways to adjust your search'});
  await recovery.getByRole('button',{name:/Clear search text/}).click();
  assert.equal(await q.inputValue(),'');
  assert.ok(await page.locator('.guide-result').count()>0);
  assert.equal(await page.locator('.results-heading').evaluate(el=>el===document.activeElement),true,'recovery moves focus to the updated results summary');
  await page.goBack();await page.getByText('No matching guides.',{exact:false}).waitFor();
  assert.equal(await q.inputValue(),'zzzxqv nonexistent');
  await openMore();await page.getByRole('button',{name:'Clear all filters'}).click();
  await page.getByRole('button',{name:'Oregon',exact:true}).click();
  await q.fill('John Hanson');
  await species.selectOption({label:'Salmon'});await openMore();await method.selectOption({label:'Fly fishing'});
  await page.getByRole('combobox',{name:/^Fishing waters\b/}).selectOption({label:'Fixture River'});
  await page.getByText('No matching guides.',{exact:false}).waitFor();
  const emptyUrl=page.url();
  await recovery.getByRole('button',{name:'Remove water filter 1 listing'}).click();
  await page.getByRole('link',{name:/John Hanson/}).first().waitFor();
  assert.equal(await q.inputValue(),'John Hanson');
  assert.equal(await species.inputValue(),'Salmon');await openMore();assert.equal(await method.inputValue(),'Fly fishing');
  assert.equal(new URL(page.url()).searchParams.get('state'),'Oregon');
  assert.equal(new URL(page.url()).searchParams.has('water'),false);
  const recoveredUrl=page.url();await page.reload({waitUntil:'domcontentloaded'});
  await page.getByRole('link',{name:/John Hanson/}).first().waitFor();assert.equal(page.url(),recoveredUrl);
  await page.goBack();await page.getByText('No matching guides.',{exact:false}).waitFor();assert.equal(page.url(),emptyUrl);
  await page.goForward();await page.getByRole('link',{name:/John Hanson/}).first().waitFor();
  await page.getByRole('link',{name:/John Hanson/}).first().click();
  await page.getByRole('heading',{name:'John Hanson',exact:true}).waitFor();
  await page.getByRole('link',{name:'← Search guides'}).click();
  await page.waitForURL(recoveredUrl);await page.getByRole('link',{name:/John Hanson/}).first().waitFor();
  assert.equal(await species.inputValue(),'Salmon');await openMore();assert.equal(await method.inputValue(),'Fly fishing');
  await openMore();await page.getByRole('button',{name:'Clear all filters'}).click();
  await q.fill('');await page.getByRole('button',{name:'Oregon',exact:true}).click();
  await openMore();await page.getByRole('combobox',{name:/^Area\b/}).selectOption({label:'Coos-Coquille'});
  await q.fill('John Hanson');await page.getByRole('link',{name:/John Hanson/}).first().waitFor();
  await openMore();await page.getByRole('combobox',{name:/^Area\b/}).selectOption({label:'All areas'});
  await q.fill('');await page.getByRole('combobox',{name:/^Fishing waters\b/}).selectOption({label:'Wilson River'});
  assert.ok(await page.locator('.guide-result').count()>0);
  await page.getByRole('button',{name:'Washington',exact:true}).click();
  await q.fill('Aaron O’Leary');
  const wa=page.getByRole('link',{name:/Aaron O’Leary/}).first();await wa.waitFor();
  const waHref=await wa.getAttribute('href');assert.match(waHref,/^\/washington\/wa-/);
  await page.getByRole('button',{name:'Oregon',exact:true}).click();await q.fill('John Hanson');
  await page.getByRole('link',{name:/John Hanson/}).first().click();
  await page.getByRole('heading',{name:'John Hanson',exact:true}).waitFor();
  await page.getByText('Review submissions are closed.').waitFor();
  await page.goto(`${origin}/guides/og-0000050`,{waitUntil:'domcontentloaded'});
  await page.getByRole('heading',{name:'Shea Fisher',exact:true}).waitFor();
  await page.getByText('Review submissions are closed.').waitFor();
  await page.getByRole('link',{name:'← Search guides'}).click();
  await page.getByRole('button',{name:'Washington',exact:true}).click();await q.fill('Aaron O’Leary');
  const before=requests.length;await page.getByRole('link',{name:/Aaron O’Leary/}).first().click();
  await page.getByRole('heading',{name:'Aaron O’Leary',exact:true}).waitFor();
  const heldReviews=page.locator('#write-review');
  await heldReviews.getByRole('heading',{name:'Reviews',exact:true}).waitFor();
  await heldReviews.getByRole('status').filter({hasText:'Reviews are unavailable for this guide right now.'}).waitFor();
  assert.equal(await heldReviews.locator('form').count(),0);
  assert.equal(await page.locator('#claim-profile, input[type="email"], textarea').count(),0);
  assert.equal(await page.getByText('Local fixture review for navigation test').count(),0);
  await page.getByRole('link',{name:'Claiming currently unavailable →'}).click();
  await page.getByText('Profile claim submissions are not currently available.').waitFor();
  assert.equal(await page.locator('form, input[type="email"], textarea').count(),0);
  assert.equal(await page.getByRole('button',{name:/submit claim|sign in/i}).count(),0);
  await page.waitForTimeout(300);
  assert.deepEqual(requests.slice(before).filter(r=>r.path.startsWith('/rest/v1/')),[],'Washington profile and claim must not query guide data');
  await page.setViewportSize({width:375,height:812});await page.goto(`${origin}/guides`,{waitUntil:'domcontentloaded'});
  await q.waitFor();
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),'mobile page does not overflow horizontally');
  await q.focus();await page.keyboard.type('John Hanson');
  await page.getByRole('link',{name:/John Hanson/}).first().waitFor();
  await page.keyboard.press('Tab');
  assert.match(await page.evaluate(()=>document.activeElement?.tagName==='SUMMARY'?document.activeElement.textContent:''),/^More filters and gear/,'keyboard moves from search to the other filters');
  if(process.env.BROWSER_SCREENSHOT_DIR)await page.screenshot({path:join(process.env.BROWSER_SCREENSHOT_DIR,'mobile.png'),fullPage:true});
  assert.deepEqual(localApi,[],'closed fixture must not use same-origin API routes');
  assert.deepEqual(requests,[],'directory must not access the unavailable backend');
  assert.deepEqual(blocked,[],'no external network requests');assert.deepEqual(errors,[],'no uncaught page errors');
 }finally{await context.close();await browser.close()}
});
