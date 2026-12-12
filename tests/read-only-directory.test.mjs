import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(p,'utf8');

test('read-only review, moderation, and shared layout surfaces make no backend calls',()=>{
 for(const path of ['app/admin/page.tsx','components/CaptainReviews.tsx','components/DockReviews.tsx']){
  const source=read(path);
  assert.doesNotMatch(source,/createClient|AuthPanel|@supabase|\.from\(|\.rpc\(|fetch\(|getPublishedDockReviews/);
  assert.doesNotMatch(source,/<form|<input|<textarea|onClick|onSubmit/);
 }
 assert.match(read('app/admin/page.tsx'),/Moderation unavailable/);
 assert.match(read('components/CaptainReviews.tsx'),/Review data is unavailable/);
});

test('the review directory uses the public feed only when launch reads are enabled',()=>{
 const source=read('app/reviews/page.tsx');
 const closed=source.indexOf("if (process.env.RMG_LAUNCH_ENABLED !== 'true') return");
 assert.ok(closed>=0);
 assert.ok(source.indexOf('await getPublishedDockReviews(')>closed);
 assert.doesNotMatch(source,/createClient|AuthPanel|@supabase|\.from\(|\.rpc\(|fetch\(|<form|onSubmit/);
 assert.doesNotMatch(read('app/reviews/page.tsx'),/No customer reviews have been published|No ratings yet/);
});

test('claim and media surfaces clearly disable submissions and edits',()=>{
 assert.match(read('app/guides/[slug]/page.tsx'), /!claimsEnabled && <p><Link[^>]+>About claiming this profile/);
 assert.match(read('app/washington/[id]/page.tsx'), /Claiming currently unavailable/);
 for(const path of ['app/claim/[id]/page.tsx','components/ClaimForm.tsx','components/CaptainDetails.tsx','components/CaptainMedia.tsx']){
  assert.doesNotMatch(read(path),/\.insert\(|\.upsert\(|\.update\(|\.upload\(|\.rpc\(|onSubmit/);
 }
 assert.match(read('app/claim/[id]/page.tsx'),/Profile claim submissions are not currently available/);
});
