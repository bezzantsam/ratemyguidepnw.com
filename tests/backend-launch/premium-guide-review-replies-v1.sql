BEGIN;
CREATE FUNCTION pg_temp.reply_error(statement text, expected text) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN EXECUTE statement; RETURN false;
EXCEPTION WHEN OTHERS THEN RETURN SQLSTATE=expected;
END $$;
SELECT review_identity AS wa_guide FROM rmg_private.wa_catalog_review_targets_v1 WHERE source_id='wa-021' \gset
SELECT '30000000-0000-0000-0000-000000000001'::uuid AS or_review,
 '30000000-0000-0000-0000-000000000021'::uuid AS wa_review,
 'wa-021@claim:'||repeat('b',64) AS wa_owner,'wa-021@catalog:'||repeat('b',64) AS wa_review_source \gset
INSERT INTO public.reviews(id,guide_id,author_id,quality,intensity,would_book_again,body,status,published_at)
 VALUES(:'wa_review',:'wa_guide','00000000-0000-0000-0000-000000000001',4,4,true,'Synthetic angler review','published',now());
UPDATE rmg_private.launch_control SET enabled=true;
UPDATE rmg_private.wa_catalog_review_control_v1 SET enabled=true;
SELECT md5(jsonb_agg(to_jsonb(r) ORDER BY id)::text) AS original_reviews FROM public.reviews r \gset
SELECT public.fixture_assert(NOT (SELECT enabled FROM rmg_private.premium_review_reply_control_v1 WHERE singleton)
 AND NOT has_function_privilege('anon','public.rmg_manage_guide_review_reply_v1(text,text,text,uuid,text)','EXECUTE')
 AND NOT has_table_privilege('authenticated','rmg_private.premium_guide_review_replies_v1','SELECT,INSERT,UPDATE,DELETE'),
 'replies default closed and private rows and mutations are not granted to guests');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000005',true);
SELECT public.fixture_assert(pg_temp.reply_error(format(
 'SELECT public.rmg_manage_guide_review_reply_v1(''OR'',''OG.0000001'',''OG.0000001'',%L,''Thank you.'')',:'or_review'),'P5030'),
 'even approved owners cannot write while the reply control is closed');
RESET ROLE;
UPDATE rmg_private.premium_review_reply_control_v1 SET enabled=true;
SET LOCAL ROLE authenticated;
SELECT public.fixture_assert(pg_temp.reply_error(format(
 'SELECT public.rmg_manage_guide_review_reply_v1(''OR'',''OG.0000001'',''OG.0000001'',%L,''Thank you.'')',:'or_review'),'42501'),
 'verified free owner cannot post');
RESET ROLE;
INSERT INTO rmg_private.premium_bindings_v1(claim_id,claimant_id,guide_id,jurisdiction,source_id,live_mode,price_id,subscription_id,customer_id,active,paid_until)
 SELECT id,claimant_id,guide_id,'OR','OG.0000001',false,'price_fixture','sub_repliesor','cus_repliesor',true,now()+interval '1 day'
 FROM public.guide_claims WHERE id='20000000-0000-0000-0000-000000000001';
INSERT INTO rmg_private.premium_bindings_v1(claim_id,claimant_id,guide_id,jurisdiction,source_id,live_mode,price_id,subscription_id,customer_id,active,paid_until)
 SELECT id,claimant_id,guide_id,'WA',:'wa_owner',false,'price_fixture','sub_replieswa','cus_replieswa',true,now()+interval '1 day'
 FROM public.guide_claims WHERE id='20000000-0000-0000-0000-000000000021';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true);
SELECT public.fixture_assert(pg_temp.reply_error(format(
 'SELECT public.rmg_manage_guide_review_reply_v1(''OR'',''OG.0000001'',''OG.0000001'',%L,''Thank you.'')',:'or_review'),'42501'),
 'the review author does not inherit guide reply permission');
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000005',true);
SELECT public.fixture_assert(pg_temp.reply_error(format(
 'SELECT public.rmg_manage_guide_review_reply_v1(''OR'',''OG.0000001'',''OG.0000001'',%L,''Thank you.'')',:'wa_review'),'P0002')
 AND pg_temp.reply_error(format('SELECT public.rmg_manage_guide_review_reply_v1(''WA'',%L,%L,%L,''Thanks.'')',
 'wa-022@catalog:'||repeat('b',64),:'wa_owner',:'wa_review'),'22023'),
 'another exact review or mismatched WA review and owner bindings are refused');
SELECT public.fixture_assert(
 public.rmg_manage_guide_review_reply_v1('OR','OG.0000001','OG.0000001',:'or_review',
  'We landed 2.5 lb fish at 10.30. Ask angler@example.com about trip 12345678. Notes: https://example.com.')
 ->>'body'='We landed 2.5 lb fish at 10.30. Ask angler@example.com about trip 12345678. Notes: https://example.com.'
 AND pg_temp.reply_error(format(
  'SELECT public.rmg_manage_guide_review_reply_v1(''OR'',''OG.0000001'',''OG.0000001'',%L,%L)',:'or_review',chr(9)||'tab'),'22023'),
 'plain text preserves quantities, periods, email-style mentions and URL strings but rejects control characters');
SELECT public.rmg_manage_guide_review_reply_v1('OR','OG.0000001','OG.0000001',:'or_review','Thanks for fishing with us.');
SELECT public.rmg_manage_guide_review_reply_v1('OR','OG.0000001','OG.0000001',:'or_review','Thanks for coming back.');
SELECT public.rmg_manage_guide_review_reply_v1('WA',:'wa_review_source',:'wa_owner',:'wa_review','Glad you joined us.');
SELECT public.fixture_assert(public.rmg_public_guide_review_replies_v1('OR','OG.0000001','OG.0000001',ARRAY[:'or_review'::uuid])->>'canReply'='true',
 'verified paid owner can read their editor permission');
RESET ROLE;
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claim.sub','',true);
SELECT public.fixture_assert(public.rmg_public_guide_review_replies_v1('OR','OG.0000001','OG.0000001',ARRAY[:'or_review'::uuid,:'wa_review'::uuid])=
 jsonb_build_object('canReply',false,'items',jsonb_build_array(jsonb_build_object('reviewId',:'or_review','body','Thanks for coming back.')))
 AND public.rmg_public_guide_review_replies_v1('WA',:'wa_review_source',:'wa_owner',ARRAY[:'wa_review'::uuid])=
 jsonb_build_object('canReply',false,'items',jsonb_build_array(jsonb_build_object('reviewId',:'wa_review','body','Glad you joined us.'))),
 'anonymous exact OR and WA reads contain only review ID and guide-attributed text, with one replaced reply');
RESET ROLE;
SELECT public.fixture_assert(:'original_reviews'=(SELECT md5(jsonb_agg(to_jsonb(r) ORDER BY id)::text) FROM public.reviews r),
 'reply writes leave review scores and records unchanged');
SAVEPOINT hidden;
UPDATE public.reviews SET status='removed' WHERE id=:'or_review';
UPDATE rmg_private.premium_bindings_v1 SET paid_until=now()-interval '1 second' WHERE source_id=:'wa_owner';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000005',true);
SELECT public.fixture_assert(public.rmg_public_guide_review_replies_v1('OR','OG.0000001','OG.0000001',ARRAY[:'or_review'::uuid])->'items'='[]'
 AND public.rmg_public_guide_review_replies_v1('WA',:'wa_review_source',:'wa_owner',ARRAY[:'wa_review'::uuid])->'items'='[]'
 AND pg_temp.reply_error(format('SELECT public.rmg_manage_guide_review_reply_v1(''OR'',''OG.0000001'',''OG.0000001'',%L,NULL)',:'or_review'),'P0002')
 AND pg_temp.reply_error(format('SELECT public.rmg_manage_guide_review_reply_v1(''WA'',%L,%L,%L,''Thanks.'')',:'wa_review_source',:'wa_owner',:'wa_review'),'42501'),
 'takedown and expired Premium hide replies and block edits');
ROLLBACK TO hidden;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000005',true);
SELECT public.rmg_manage_guide_review_reply_v1('OR','OG.0000001','OG.0000001',:'or_review',NULL);
SELECT public.fixture_assert(public.rmg_public_guide_review_replies_v1('OR','OG.0000001','OG.0000001',ARRAY[:'or_review'::uuid])->'items'='[]',
 'the paid verified owner can remove their reply');
ROLLBACK;
