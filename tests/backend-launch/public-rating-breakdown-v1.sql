\set ON_ERROR_STOP on
BEGIN;
INSERT INTO public.guides(id,slug,full_name,listing_status) VALUES
 ('10000000-0000-0000-0000-000000000089','rating-fixture','Synthetic rating guide','published');
INSERT INTO rmg_private.guide_identity_map(jurisdiction,source_id,guide_id,reviewed_at,review_reference)
 VALUES ('OR','OG.0000089','10000000-0000-0000-0000-000000000089',now(),'synthetic ratings');
UPDATE rmg_private.launch_control SET enabled=true WHERE singleton;
SELECT rmg_private.seed_wa_review_catalog_v1(jsonb_build_array(
 jsonb_build_object('sourceId','wa-089','sourceKeySha256',repeat('db',32),'listingSha256',repeat('eb',32),'holdReason',NULL),
 jsonb_build_object('sourceId','wa-088','sourceKeySha256',repeat('dc',32),'listingSha256',repeat('ec',32),'holdReason','identity_hold')));
UPDATE rmg_private.wa_catalog_review_control_v1 SET enabled=true WHERE singleton;
SELECT 'wa-089@catalog:'||repeat('eb',32) AS wa_source \gset
CREATE FUNCTION pg_temp.ratings_map(jur text,src text) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT coalesce(jsonb_object_agg(item->>'key',jsonb_build_array(item->'average',item->'count')),'{}'::jsonb)
 FROM jsonb_array_elements(public.rmg_public_rating_breakdown_v1(jur,src)->'items') item
$$;

-- One hundred newer ratings contain no optional answers. The oldest row has
-- both effort spellings and every pre-v2 survey star, plus non-star observations.
INSERT INTO auth.users(id,email_confirmed_at) SELECT md5('rating-author-'||n)::uuid,now() FROM generate_series(1,104) n;
INSERT INTO public.reviews(guide_id,author_id,quality,status,published_at)
 SELECT '10000000-0000-0000-0000-000000000089',md5('rating-author-'||n)::uuid,4,'published',now()
 FROM generate_series(1,100) n;
INSERT INTO public.reviews(guide_id,author_id,quality,intensity,communication,professionalism,safety,equipment,
 knowledge,effort,value_rating,trip_responses,would_book_again,status,published_at)
 VALUES ('10000000-0000-0000-0000-000000000089',md5('rating-author-101')::uuid,1,2,3,4,5,1,2,5,3,
 jsonb_build_object('version',1,'answers',
  (SELECT jsonb_object_agg(key,jsonb_build_object('state','answered','value',1)) FROM unnest(ARRAY[
  'teaching_experience','guide_patience','effort','attentiveness','organization','kindness','fishiness','cleanliness',
  'response_slow_catch','respect_for_boundaries','fish_landed','actual_duration_minutes']) key)),true,'published',now()-interval '5 years');
INSERT INTO public.reviews(guide_id,author_id,quality,intensity,value_rating,trip_responses,would_book_again,status,published_at)
 VALUES ('10000000-0000-0000-0000-000000000089',md5('rating-author-102')::uuid,5,NULL,5,
 '{"version":3,"answers":{"effort":{"state":"answered","value":3},"kindness":{"state":"not_applicable"},
 "teaching_requested":{"state":"answered","value":false},"catch_iced":{"state":"answered","value":"unsure"},
 "catch_care":{"state":"answered","value":5},"boat_seating":{"state":"answered","value":2},
 "boat_comfort":{"state":"answered","value":5},"forward_sonar":{"state":"answered","value":"used"},
 "forward_sonar_skill":{"state":"answered","value":1},"forward_sonar_explanation":{"state":"answered","value":4}}}',
 false,'published',now()-interval '4 years');
INSERT INTO public.reviews(guide_id,author_id,quality,effort,status)
 VALUES ('10000000-0000-0000-0000-000000000089',md5('rating-author-103')::uuid,1,1,'pending'),
 ('10000000-0000-0000-0000-000000000089',md5('rating-author-104')::uuid,1,1,'rejected');

SET LOCAL ROLE anon;
SELECT public.fixture_assert(pg_temp.ratings_map('OR','OG.0000089')='{
 "quality":[3.98,102],"intensity":[2,1],"communication":[3,1],"professionalism":[4,1],
 "safety":[5,1],"equipment":[1,1],"knowledge":[2,1],"effort":[4,2],"value":[4,2],
 "teaching_experience":[1,1],"guide_patience":[1,1],"attentiveness":[1,1],"organization":[1,1],
 "kindness":[1,1],"fishiness":[1,1],"cleanliness":[1,1],"response_slow_catch":[1,1],"respect_for_boundaries":[1,1],
 "catch_care":[5,1],"boat_seating":[2,1],"boat_comfort":[5,1],"forward_sonar_skill":[1,1],"forward_sonar_explanation":[4,1]
 }'::jsonb,'all 23 dimensions, published-only, include older off-page scores, de-duplicate effort and skip unanswered');
SELECT public.fixture_assert(public.rmg_review_summary('OR','OG.0000089')=
 '{"count":102,"averageQuality":3.98,"wouldBookAgainPercent":50,"wouldBookAgainResponses":2}'::jsonb,
 'existing overall and two answered booking votes unaffected by the 100 stars-only reviews');
SELECT public.fixture_assert(public.rmg_public_rating_breakdown_v1('WA',:'wa_source')='{"items":[]}'::jsonb,
 'an admitted WA profile with no published answers returns an empty breakdown');
SELECT public.fixture_assert(NOT has_function_privilege('service_role','public.rmg_public_rating_breakdown_v1(text,text)','EXECUTE')
 AND (SELECT NOT prosecdef FROM pg_proc WHERE oid='public.rmg_public_rating_breakdown_v1(text,text)'::regprocedure),
 'public aggregate has invoker RLS and only the same reader roles are granted execution');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',md5('rating-author-103')::uuid::text,true);
SELECT public.fixture_assert(pg_temp.ratings_map('OR','OG.0000089')->'quality'='[3.98,102]',
 'a signed-in author cannot add their own pending score through their broader private row visibility');
SELECT public.rmg_submit_review_v3('WA',:'wa_source',3::smallint,NULL,true,'Synthetic WA trip',true,'none',
 '{"version":2,"answers":{"boat_comfort":{"state":"answered","value":2},"effort":{"state":"answered","value":1}}}',NULL,
 '{"equipment":4}')->>'id' AS wa_review \gset
SELECT public.fixture_assert(pg_temp.ratings_map('WA',:'wa_source')='{}','pending WA review stays private');
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000004',true);
SELECT public.rmg_decide_submission('review',:'wa_review',true,'Independent synthetic publication approval evidence');
SELECT public.fixture_assert(pg_temp.ratings_map('WA',:'wa_source')='{"quality":[3,1],"equipment":[4,1],"effort":[1,1],"boat_comfort":[2,1]}',
 'independent approved WA v2 answers without catch-care or other inferred votes');
SELECT set_config('request.jwt.claim.sub',md5('rating-author-103')::uuid::text,true);
-- Stage a proposal through the authenticated inner writer, as on the moderated lane.
SELECT rmg_private.submit_revision_v3(:'wa_review',4::smallint,NULL,NULL,'Synthetic updated trip',true,'none',
 '{"version":3,"answers":{"catch_care":{"state":"answered","value":5}}}',false,NULL,'{"equipment":null}')->>'id' AS revision \gset
SELECT public.fixture_assert(pg_temp.ratings_map('WA',:'wa_source')->'equipment'='[4,1]',
 'pending revision has no effect on the published aggregate');
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000004',true);
SELECT public.rmg_decide_revision(:'revision',true,'Synthetic revised approval');
SELECT public.fixture_assert(pg_temp.ratings_map('WA',:'wa_source')='{"quality":[4,1],"catch_care":[5,1]}',
 'approved edit changes quality, adds a new answer, clears optional scalar and survey answers without double-counting');
SELECT set_config('request.jwt.claim.sub',md5('rating-author-103')::uuid::text,true);
SELECT public.rmg_submit_revision_v3(:'wa_review',2::smallint,NULL,NULL,'Synthetic star change',true,'none',
 NULL,false,NULL,'{"communication":4}');
SELECT public.fixture_assert(pg_temp.ratings_map('WA',:'wa_source')='{"quality":[2,1],"communication":[4,1],"catch_care":[5,1]}',
 'current author edit replaces the quality score, preserves an omitted v3 rating and still counts one review');
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000004',true);
SELECT public.rmg_remove_review_v1(:'wa_review','Synthetic removal');
SET LOCAL ROLE anon;
SELECT public.fixture_assert(pg_temp.ratings_map('WA',:'wa_source')='{}','withdrawn review no longer contributes any scores');
DO $$ BEGIN
 PERFORM public.rmg_public_rating_breakdown_v1('WA','wa-088@catalog:'||repeat('ec',32));
 RAISE EXCEPTION 'Held WA unexpectedly available'; EXCEPTION WHEN SQLSTATE 'P5030' THEN NULL; END $$;
DO $$ BEGIN
 PERFORM public.rmg_public_rating_breakdown_v1('WA','wa-089@catalog:'||repeat('ff',32));
 RAISE EXCEPTION 'Stale WA unexpectedly available'; EXCEPTION WHEN SQLSTATE 'P5030' THEN NULL; END $$;
DO $$ BEGIN
 PERFORM public.rmg_public_rating_breakdown_v1('WA','wa-089');
 RAISE EXCEPTION 'Unversioned WA unexpectedly available'; EXCEPTION WHEN SQLSTATE 'P5030' THEN NULL; END $$;
RESET ROLE;
-- Independently exercise both earlier Washington profile lanes under direct
-- anon reads. The catalog and pilot targets are deliberately different guides.
SELECT rmg_private.prepare_wa_listed_review_identity_v1('wa-087',repeat('10',32),repeat('11',32),repeat('12',32),repeat('13',32));
SELECT rmg_private.prepare_wa_listed_review_carrier_v1('wa-087',repeat('11',32),repeat('13',32)) AS listed_gid \gset
UPDATE rmg_private.wa_listed_review_identity_v1 SET enabled=true WHERE source_id='wa-087';
INSERT INTO public.reviews(guide_id,author_id,quality,communication,status,published_at)
 VALUES (:'listed_gid',md5('rating-author-101')::uuid,5,3,'published',now());
SAVEPOINT listed_read;
SET LOCAL ROLE anon;
SET LOCAL transaction_read_only=on;
SELECT public.fixture_assert(pg_temp.ratings_map('WA','wa-087@'||repeat('11',32))='{"quality":[5,1],"communication":[3,1]}',
 'the admitted listed WA identity reads only its published rating in a read-only transaction');
ROLLBACK TO SAVEPOINT listed_read;
UPDATE rmg_private.wa_listed_review_identity_v1 SET enabled=false WHERE source_id='wa-087';
INSERT INTO public.guides(id,slug,full_name,listing_status)
 VALUES ('10000000-0000-0000-0000-000000000087','wa-900087','Synthetic prospective guide','published');
INSERT INTO rmg_private.guide_identity_map(jurisdiction,source_id,guide_id,reviewed_at,review_reference)
 VALUES ('WA','wa-900087','10000000-0000-0000-0000-000000000087',now(),'wa-pilot-sha256:'||repeat('14',32));
UPDATE rmg_private.wa_review_pilot_v1 SET source_id='wa-900087',guide_id='10000000-0000-0000-0000-000000000087',
 packet_sha256=repeat('14',32),enabled=true WHERE singleton;
INSERT INTO public.reviews(guide_id,author_id,quality,professionalism,status,published_at)
 VALUES ('10000000-0000-0000-0000-000000000087',md5('rating-author-101')::uuid,3,5,'published',now());
SET LOCAL ROLE anon;
SELECT public.fixture_assert(pg_temp.ratings_map('WA','wa-900087')='{"quality":[3,1],"professionalism":[5,1]}',
 'a separate admitted prospective WA mapping reads only its own guide');
RESET ROLE;
UPDATE rmg_private.wa_review_pilot_v1 SET enabled=false WHERE singleton;
SET LOCAL ROLE anon;
DO $$ BEGIN
 PERFORM public.rmg_public_rating_breakdown_v1('WA','wa-900087');
 RAISE EXCEPTION 'Paused prospective WA unexpectedly available'; EXCEPTION WHEN SQLSTATE 'P5030' THEN NULL; END $$;
RESET ROLE;
UPDATE rmg_private.launch_control SET enabled=false WHERE singleton;
SET LOCAL ROLE anon;
DO $$ BEGIN
 PERFORM public.rmg_public_rating_breakdown_v1('OR','OG.0000089');
 RAISE EXCEPTION 'Closed launch unexpectedly available'; EXCEPTION WHEN SQLSTATE 'P5030' THEN NULL; END $$;
ROLLBACK;
