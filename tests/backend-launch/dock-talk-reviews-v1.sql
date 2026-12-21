\set ON_ERROR_STOP on
BEGIN;
UPDATE rmg_private.launch_control SET enabled=true;
UPDATE rmg_private.wa_catalog_review_control_v1 SET enabled=true;
UPDATE rmg_private.instant_review_control_v1 SET enabled=true;
SELECT review_identity AS wa_guide FROM rmg_private.wa_catalog_review_targets_v1 WHERE source_id='wa-021' \gset
SELECT guide_id AS or_guide FROM rmg_private.guide_identity_map WHERE jurisdiction='OR' AND source_id='OG.0000036' \gset
SELECT 'wa-021@catalog:'||repeat('b',64) AS wa_source \gset
SELECT jsonb_build_object('OG.0000036',true,:'wa_source',true) AS sources \gset
SET LOCAL ROLE anon;
SELECT (public.rmg_dock_talk_reviews_v1(:'sources',1,NULL,NULL,true)->>'total')::integer AS prior_total \gset
RESET ROLE;
INSERT INTO auth.users(id,email_confirmed_at)
 SELECT ('d0000000-0000-0000-0000-'||lpad(i::text,12,'0'))::uuid, now() FROM generate_series(1,7) i;

-- Known order, including a pair tied at microsecond precision.
INSERT INTO public.reviews(id,guide_id,author_id,quality,body,status,published_at,firsthand_attested,relationship_disclosure)
 VALUES
 ('f0000000-0000-0000-0000-000000000003',:'or_guide','d0000000-0000-0000-0000-000000000001',4,NULL,'published','2090-01-01T01:00:00.123456Z',true,'none'),
 ('f0000000-0000-0000-0000-000000000002',:'wa_guide','d0000000-0000-0000-0000-000000000002',3,'First WA text','published','2090-01-01T01:00:00.123456Z',true,'financial'),
 ('f0000000-0000-0000-0000-000000000001',:'or_guide','d0000000-0000-0000-0000-000000000003',5,'Older text','published','2090-01-01T01:00:00.123455Z',true,'none'),
 ('f0000000-0000-0000-0000-000000000007',:'or_guide','d0000000-0000-0000-0000-000000000004',2,'Pending private draft','pending',NULL,true,'none'),
 ('f0000000-0000-0000-0000-000000000008','10000000-0000-0000-0000-000000000021','d0000000-0000-0000-0000-000000000005',1,'Unrelated reused slug','published','2091-01-01',true,'none'),
 ('f0000000-0000-0000-0000-000000000009',:'or_guide','d0000000-0000-0000-0000-000000000006',2,'Prior source mapping','published','2091-01-01',true,'none');
INSERT INTO rmg_private.review_equipment_origins_v1 VALUES
 ('f0000000-0000-0000-0000-000000000009',:'or_guide','OR','OG.0099999');

CREATE FUNCTION pg_temp.feed(sources jsonb,requested integer,at_time timestamptz DEFAULT NULL,before_id uuid DEFAULT NULL)
RETURNS TABLE(id uuid,review_source text,quality smallint,body text,published_at timestamptz)
LANGUAGE sql STABLE AS $$
 SELECT * FROM jsonb_to_recordset(public.rmg_dock_talk_reviews_v1(sources,requested,at_time,before_id)->'items')
  AS r(id uuid,review_source text,quality smallint,body text,published_at timestamptz)
$$;
SET LOCAL ROLE anon;
SELECT public.fixture_assert(
 (public.rmg_dock_talk_reviews_v1(:'sources',1,NULL,NULL,true)->>'total')::integer=:prior_total+3
 AND public.rmg_dock_talk_reviews_v1(:'sources',1,'0001-01-01','f0000000-0000-0000-0000-000000000001',true)
     =jsonb_build_object('items','[]'::jsonb,'total',:prior_total+3)
 AND public.rmg_dock_talk_reviews_v1('{}',20,NULL,NULL,true)='{"items":[],"total":0}'::jsonb
 AND public.rmg_dock_talk_reviews_v1(:'sources',1)->'total'='null'::jsonb,
 'the exact total includes stars-only and both states before all limits or cursors; an empty source intersection returns zero');
SELECT public.fixture_assert(
 (SELECT jsonb_object_agg(key,true)='{"id":true,"review_source":true,"quality":true,"body":true,"published_at":true}'::jsonb
  FROM jsonb_object_keys(public.rmg_dock_talk_reviews_v1(:'sources',1)#>'{items,0}') key)
 AND has_function_privilege('anon','public.rmg_dock_talk_reviews_v1(jsonb,integer,timestamptz,uuid,boolean)','EXECUTE')
 AND NOT has_function_privilege('authenticated','public.rmg_dock_talk_reviews_v1(jsonb,integer,timestamptz,uuid,boolean)','EXECUTE'),
 'the anonymous wire contains only the five allowed fields and grants only its intended role');
SELECT public.fixture_assert(
 (SELECT array_agg(right(id::text,1) ORDER BY rank)=ARRAY['3','2','1'] FROM
  pg_temp.feed(:'sources',3) WITH ORDINALITY r(id,src,score,body,published,rank))
 AND (SELECT count(*)=1 FROM pg_temp.feed(:'sources',1) WHERE body IS NULL AND quality=4)
 AND (SELECT count(*)=1 FROM pg_temp.feed(:'sources',1,'2090-01-01T01:00:00.123456Z',
     'f0000000-0000-0000-0000-000000000003') WHERE review_source=:'wa_source' AND quality=3)
 AND (SELECT count(*)=1 FROM pg_temp.feed(:'sources',1,'2090-01-01T01:00:00.123456Z',
     'f0000000-0000-0000-0000-000000000002') WHERE id='f0000000-0000-0000-0000-000000000001'),
 'latest OR and WA publications keep stars-only entries, stable ties and original microseconds across pages');
SELECT public.fixture_assert(
 NOT EXISTS(SELECT 1 FROM pg_temp.feed(:'sources',51)
   WHERE id IN ('f0000000-0000-0000-0000-000000000007','f0000000-0000-0000-0000-000000000008','f0000000-0000-0000-0000-000000000009'))
 AND NOT EXISTS(SELECT 1 FROM pg_temp.feed(jsonb_build_object('wa-021@catalog:'||repeat('0',64),true),51))
 AND NOT EXISTS(SELECT 1 FROM pg_temp.feed('{"wa-021":true}',51))
 AND NOT EXISTS(SELECT 1 FROM pg_temp.feed(:'sources',52))
 AND NOT EXISTS(SELECT 1 FROM pg_temp.feed(:'sources',1,now(),NULL))
 AND NOT EXISTS(SELECT 1 FROM pg_temp.feed('{}',1))
 AND (SELECT to_jsonb(r)-ARRAY['id','review_source','quality','body','published_at']='{}'::jsonb
      FROM pg_temp.feed(:'sources',1) r)
 AND NOT has_column_privilege('anon','public.reviews','author_id','select'),
 'anonymous body is restricted to public columns, exact sources, matched cursor and bounded limit');

-- Real author revision and moderator takedown. Neither needs a feed-side write.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='d0000000-0000-0000-0000-000000000002';
SELECT public.rmg_instant_review_v1('submit_revision',gen_random_uuid(),jsonb_build_object(
 'p_review_id','f0000000-0000-0000-0000-000000000002','p_quality',5,'p_body','Edited WA text',
 'p_firsthand',true,'p_relationship','personal','p_trip_month_specified',false));
SET LOCAL ROLE anon;
SELECT public.fixture_assert((SELECT body='Edited WA text' AND quality=5 AND published_at='2090-01-01T01:00:00.123456Z'
 FROM pg_temp.feed(:'sources',2) OFFSET 1),'published edits change the text but keep the first-publication order');
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='00000000-0000-0000-0000-000000000004';
SELECT public.rmg_remove_review_v1('f0000000-0000-0000-0000-000000000002','Synthetic takedown');
SET LOCAL ROLE anon;
SELECT public.fixture_assert(NOT EXISTS(SELECT 1 FROM pg_temp.feed(:'sources',51)
 WHERE id='f0000000-0000-0000-0000-000000000002'),'a moderator takedown disappears on the next feed read');
SELECT public.fixture_assert((public.rmg_dock_talk_reviews_v1(:'sources',1,NULL,NULL,true)->>'total')::integer=:prior_total+2,
 'a moderator takedown immediately decrements the same whole-feed count');

RESET ROLE;
UPDATE public.guides SET listing_status='draft' WHERE id=:'or_guide';
SET LOCAL ROLE anon;
SELECT public.fixture_assert(NOT EXISTS(SELECT 1 FROM pg_temp.feed(:'sources',51)
 WHERE review_source='OG.0000036'),'unpublishing the Oregon listing removes its reviews');
RESET ROLE;
UPDATE rmg_private.wa_catalog_review_control_v1 SET enabled=false;
SET LOCAL ROLE anon;
SELECT public.fixture_assert(NOT EXISTS(SELECT 1 FROM pg_temp.feed(:'sources',51)),
 'disabled WA catalog and unpublished Oregon listing leave an empty feed');
RESET ROLE;
UPDATE rmg_private.wa_catalog_review_control_v1 SET enabled=true;
UPDATE public.guides SET listing_status='published' WHERE id=:'or_guide';
UPDATE rmg_private.launch_control SET enabled=false;
SET LOCAL ROLE anon;
SELECT public.fixture_assert(NOT EXISTS(SELECT 1 FROM pg_temp.feed(:'sources',51)),
 'global SQL launch control closes both states immediately');
SELECT public.fixture_assert(public.rmg_dock_talk_reviews_v1(:'sources',20,NULL,NULL,true) IS NULL,
 'a paused database read returns unavailable instead of a misleading zero count');
RESET ROLE;
UPDATE rmg_private.launch_control SET enabled=true;
UPDATE rmg_private.wa_listed_review_identity_v1 SET enabled=true WHERE source_id='wa-001';
SELECT 'wa-001@'||repeat('b',64) AS listed_source \gset
SET LOCAL ROLE anon;
SELECT public.fixture_assert(EXISTS(SELECT 1 FROM pg_temp.feed(jsonb_build_object(:'listed_source',true),1)
 WHERE review_source=:'listed_source'),'listed pilot matches only the audited public profile version');
RESET ROLE;
UPDATE rmg_private.wa_listed_review_identity_v1 SET enabled=false;
INSERT INTO public.guides(id,slug,full_name,listing_status) VALUES
 ('d1000000-0000-0000-0000-000000000187','wa-900187','Synthetic prospective guide','published');
INSERT INTO rmg_private.guide_identity_map VALUES
 ('WA','wa-900187','d1000000-0000-0000-0000-000000000187',now(),'wa-pilot-sha256:'||repeat('a',64));
UPDATE rmg_private.wa_review_pilot_v1 SET enabled=true,source_id='wa-900187',
 guide_id='d1000000-0000-0000-0000-000000000187',packet_sha256=repeat('a',64);
INSERT INTO public.reviews(id,guide_id,author_id,quality,status,published_at)
 VALUES ('d2000000-0000-0000-0000-000000000187','d1000000-0000-0000-0000-000000000187',
 'd0000000-0000-0000-0000-000000000007',4,'published',now());
SET LOCAL ROLE anon;
SELECT public.fixture_assert(EXISTS(SELECT 1 FROM pg_temp.feed('{"wa-900187":true}',1)
 WHERE id='d2000000-0000-0000-0000-000000000187'),'prospective pilot uses its audited bare source and published profile');
RESET ROLE;
UPDATE rmg_private.wa_review_pilot_v1 SET packet_sha256=repeat('c',64);
SET LOCAL ROLE anon;
SELECT public.fixture_assert(NOT EXISTS(SELECT 1 FROM pg_temp.feed('{"wa-900187":true}',1)),
 'mismatched prospective pilot packet loses feed eligibility');
RESET ROLE;
-- Verify the exact feed SELECT can seek directly in publication order, without
-- requiring a guide equality predicate. Turn off tiny-fixture sequential scans.
CREATE FUNCTION pg_temp.feed_plan(sources jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE statement text;
 plan jsonb;
BEGIN
 SELECT prosrc INTO statement FROM pg_proc WHERE oid=
  'public.rmg_dock_talk_reviews_v1(jsonb,integer,timestamptz,uuid,boolean)'::regprocedure;
 statement:=replace(replace(replace(replace(statement,'p_sources','$1'),'p_limit','$2'),'p_before_at','$3'),'p_before_id','$4');
 statement:=replace(statement,'p_include_total','false');
 EXECUTE 'EXPLAIN (ANALYZE, FORMAT JSON) '||statement INTO plan USING sources,3,
  '2090-01-01T01:00:00.123456Z'::timestamptz,'f0000000-0000-0000-0000-000000000003'::uuid;
 RETURN plan;
END $$;
SET LOCAL enable_seqscan=false;
SET LOCAL ROLE anon;
SELECT public.fixture_assert(pg_temp.feed_plan(:'sources')::text LIKE '%reviews_dock_publication_v1%',
 'the feed can seek its compound publication index through the anonymous view');
RESET ROLE;
CREATE POLICY fixture_hide_one_review ON public.reviews AS RESTRICTIVE FOR SELECT TO anon
 USING(id<>'f0000000-0000-0000-0000-000000000003');
SET LOCAL ROLE anon;
SELECT public.fixture_assert(NOT EXISTS(SELECT 1 FROM pg_temp.feed(:'sources',51)
 WHERE id='f0000000-0000-0000-0000-000000000003'), 'feed honors additional anonymous public-review RLS');
ROLLBACK;

BEGIN READ ONLY;
SET LOCAL ROLE anon;
SELECT public.fixture_assert(public.rmg_dock_talk_reviews_v1('{"OG.0001225.F&F":true}',1)#>>'{items,0,review_source}'='OG.0001225.F&F','PostgREST-style read-only transaction supports a published exact Oregon suffix');
ROLLBACK;
