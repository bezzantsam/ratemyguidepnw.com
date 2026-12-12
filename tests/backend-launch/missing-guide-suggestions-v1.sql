-- Disposable local PostgreSQL fixture with normal anon/authenticated roles. Changes roll back.
BEGIN;
CREATE FUNCTION pg_temp.actor(n integer) RETURNS text LANGUAGE sql AS $$
 SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-'||lpad(n::text,12,'0'),true)
$$;
CREATE FUNCTION pg_temp.raises(stmt text,expected text) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
 EXECUTE stmt;
 RETURN false;
EXCEPTION WHEN OTHERS THEN RETURN SQLSTATE=expected;
END $$;
SELECT public.fixture_assert(NOT (SELECT enabled FROM rmg_private.listing_suggestion_control_v1 WHERE singleton)
 AND NOT EXISTS(SELECT FROM (VALUES ('anon'),('authenticated'),('service_role')) roles(name)
  WHERE has_table_privilege(name,'rmg_private.listing_suggestion_control_v1','SELECT,INSERT,UPDATE,DELETE')
  OR has_function_privilege(name,'rmg_private.lock_listing_suggestion_control_v1()','EXECUTE')),
 'new switch defaults closed and cannot be read or changed by client roles');
SET LOCAL ROLE authenticated;
SELECT pg_temp.actor(1);
SELECT public.fixture_assert(pg_temp.raises(
 'SELECT public.rmg_listing_suggest_v1(gen_random_uuid(),''Closed intake'',''OR'')','P5030'),
 'ordinary direct intake fails while the switch is closed with an empty verifier roster');
RESET ROLE;
SELECT public.fixture_assert((SELECT count(*)=0 FROM rmg_private.listing_suggestions_v1),
 'closed intake created no private row');
INSERT INTO rmg_private.listing_verifiers_v1(user_id) VALUES
 ('00000000-0000-0000-0000-000000000004'),('00000000-0000-0000-0000-000000000003');
SET LOCAL ROLE authenticated;
SELECT pg_temp.actor(4);
SELECT public.fixture_assert(pg_temp.raises('SELECT public.rmg_listing_queue_v1(10,0)','P5030')
 AND pg_temp.raises('SELECT public.rmg_listing_decide_v1(gen_random_uuid(),''reject'')','P5030'),
 'the enrolled moderator cannot read or decide while closed');
RESET ROLE;
UPDATE rmg_private.listing_suggestion_control_v1 SET enabled=true WHERE singleton;
SELECT count(*) AS original_guides FROM public.guides \gset
SELECT count(*) AS original_reviews FROM public.reviews \gset
SELECT count(*) AS original_claims FROM public.guide_claims \gset
SELECT public.fixture_assert(NOT (SELECT enabled FROM rmg_private.launch_control WHERE singleton),
 'existing launch control is closed throughout this independent intake fixture');
SELECT public.fixture_assert(NOT EXISTS(SELECT 1 FROM (VALUES ('anon'),('authenticated'),('service_role')) roles(name),
 (VALUES ('rmg_private.listing_verifiers_v1'),('rmg_private.listing_suggestions_v1'),('rmg_private.suggested_listings_v1')) tables(name)
 WHERE has_table_privilege(roles.name,tables.name,'SELECT,INSERT,UPDATE,DELETE')) AND
 NOT has_function_privilege('anon','public.rmg_listing_suggest_v1(uuid,text,text,text,text)','EXECUTE') AND
 NOT has_function_privilege('anon','public.rmg_listing_queue_v1(integer,integer)','EXECUTE') AND
 NOT has_function_privilege('anon','public.rmg_listing_decide_v1(uuid,text,text,text,text,text)','EXECUTE'),
 'no client role can query or change intake, approved rows or verifier enrollment directly');
SET LOCAL ROLE anon;
SELECT public.fixture_assert(public.rmg_public_suggested_listings_v1(NULL,100)='[]' AND
 public.rmg_public_suggested_listing_v1(gen_random_uuid()) IS NULL AND
 pg_temp.raises('SELECT public.rmg_listing_queue_v1(1,0)','42501'),
 'anonymous reads start empty and cannot see the verifier queue');
SET LOCAL ROLE authenticated;
SELECT pg_temp.actor(1);
SELECT gen_random_uuid() AS token \gset
SELECT public.rmg_listing_suggest_v1(:'token',' Unreviewed River Co. ','OR',' Private area ','https://private.example/path?q=contact') AS receipt \gset
SELECT public.fixture_assert(:'receipt'::jsonb=jsonb_build_object('id',:'receipt'::jsonb->'id','status','pending') AND
 public.rmg_listing_suggest_v1(:'token','Unreviewed River Co.','OR','Private area','https://private.example/path?q=contact')=:'receipt'::jsonb,
 'a verified normal user receives a private generic receipt and can retry the same request');
SELECT public.fixture_assert(pg_temp.raises(format('SELECT public.rmg_listing_suggest_v1(%L,%L,%L)',:'token','Different content','WA'),'P0001')
 AND pg_temp.raises('SELECT public.rmg_listing_suggest_v1(gen_random_uuid(),''X'',''WA'')','22023')
 AND pg_temp.raises('SELECT public.rmg_listing_suggest_v1(gen_random_uuid(),''Short'',''CA'')','22023')
 AND pg_temp.raises('SELECT public.rmg_listing_suggest_v1(gen_random_uuid(),''Short'',''WA'',repeat(''a'',101))','22023')
 AND pg_temp.raises('SELECT public.rmg_listing_suggest_v1(gen_random_uuid(),''Short'',''WA'',null,''mailto:private@example.org'')','22023')
 AND pg_temp.raises('SELECT public.rmg_listing_suggest_v1(gen_random_uuid(),''Short'',''WA'',null,''https://example.org:99999/'')','22023')
 AND pg_temp.raises('SELECT public.rmg_listing_suggest_v1(gen_random_uuid(),''Short'',''WA'',null,''https://user:pass@example.org'')','22023'),
 'changed-content retries and invalid or credential-bearing input are rejected');
SELECT pg_temp.actor(2);
SELECT public.rmg_listing_suggest_v1(:'token','Unreviewed River Co.','OR','Private area','https://private.example/path?q=contact') AS second \gset
SELECT public.fixture_assert(:'second'::jsonb->>'status'='pending' AND :'second'::jsonb->'id'<>:'receipt'::jsonb->'id',
 'two users may use the same request key and suggestion independently without a duplicate-presence signal');
SELECT pg_temp.actor(3);
SELECT public.fixture_assert(pg_temp.raises('SELECT public.rmg_listing_queue_v1(10,0)','42501'),'allowlist membership alone cannot access verifier reads');
SELECT pg_temp.actor(5);
SELECT public.fixture_assert(pg_temp.raises('SELECT public.rmg_listing_queue_v1(10,0)','42501') AND
 pg_temp.raises(format('SELECT public.rmg_listing_decide_v1(%L,''reject'')',:'receipt'::jsonb->>'id'),'42501'),
 'a site moderator outside the private allowlist cannot queue, publish, link or reject');
RESET ROLE;
UPDATE auth.users SET email_confirmed_at=NULL WHERE id='00000000-0000-0000-0000-000000000006';
SET LOCAL ROLE authenticated;
SELECT pg_temp.actor(6);
SELECT public.fixture_assert(pg_temp.raises('SELECT public.rmg_listing_suggest_v1(gen_random_uuid(),''River Co.'',''OR'')','42501'),
 'the database independently rejects an unconfirmed account');
RESET ROLE;
UPDATE auth.users SET email_confirmed_at=now(),is_anonymous=true WHERE id='00000000-0000-0000-0000-000000000006';
SET LOCAL ROLE authenticated;
SELECT public.fixture_assert(pg_temp.raises('SELECT public.rmg_listing_suggest_v1(gen_random_uuid(),''River Co.'',''OR'')','42501'),
 'an anonymous-auth account cannot submit');
RESET ROLE;
UPDATE auth.users SET is_anonymous=false,deleted_at=now() WHERE id='00000000-0000-0000-0000-000000000006';
SET LOCAL ROLE authenticated;
SELECT public.fixture_assert(pg_temp.raises('SELECT public.rmg_listing_suggest_v1(gen_random_uuid(),''River Co.'',''OR'')','42501'),
 'a deleted account cannot submit');
SELECT pg_temp.actor(1);
SAVEPOINT burst;
SELECT public.rmg_listing_suggest_v1(gen_random_uuid(),'River option '||n,'WA') FROM generate_series(1,4) n;
SELECT public.fixture_assert(pg_temp.raises('SELECT public.rmg_listing_suggest_v1(gen_random_uuid(),''Sixth suggestion'',''WA'')','P4290') AND
 public.rmg_listing_suggest_v1(:'token','Unreviewed River Co.','OR','Private area','https://private.example/path?q=contact')=:'receipt'::jsonb,
 'the sixth new request inside 24 hours is limited while an existing request still replays');
ROLLBACK TO burst;
SELECT pg_temp.actor(4);
SELECT public.rmg_listing_queue_v1(10,0) AS queue \gset
SELECT public.fixture_assert(jsonb_array_length(:'queue'::jsonb)=2 AND
 (SELECT bool_and(row-ARRAY['id','name','state','area','website','createdAt']='{}'::jsonb
 AND row->>'website'='https://private.example/path?q=contact') FROM jsonb_array_elements(:'queue'::jsonb) row)
 AND public.rmg_listing_queue_v1(1,0)->0=:'queue'::jsonb->0 AND public.rmg_listing_queue_v1(1,1)->0=:'queue'::jsonb->1,
 'the designated verifier sees an oldest-first queue with stable pages and only the submitted review fields');
SELECT public.fixture_assert(pg_temp.raises('SELECT public.rmg_listing_queue_v1(101,0)','22023') AND
 pg_temp.raises('SELECT public.rmg_listing_queue_v1(1,-1)','22023') AND
 pg_temp.raises(format('SELECT public.rmg_listing_decide_v1(%L,''publish'')',:'receipt'::jsonb->>'id'),'22023'),
 'bounded pagination and explicit reviewed publication fields are required');
SET LOCAL ROLE anon;
SELECT public.fixture_assert(public.rmg_public_suggested_listings_v1(NULL,2)='[]' AND
 public.rmg_public_suggested_listing_v1((:'receipt'::jsonb->>'id')::uuid) IS NULL,
 'pending candidates and private submission IDs do not enter public reads');
SET LOCAL ROLE authenticated;
SELECT pg_temp.actor(4);
SELECT public.rmg_listing_decide_v1((:'receipt'::jsonb->>'id')::uuid,'publish','Verified River Guides','WA','Olympic Peninsula') AS admission \gset
SELECT public.fixture_assert(:'admission'::jsonb->>'status'='published' AND :'admission'::jsonb->>'listingId'<>:'receipt'::jsonb->>'id' AND
 public.rmg_listing_decide_v1((:'receipt'::jsonb->>'id')::uuid,'publish','Verified River Guides','WA','Olympic Peninsula')=:'admission'::jsonb AND
 pg_temp.raises(format('SELECT public.rmg_listing_decide_v1(%L,''reject'')',:'receipt'::jsonb->>'id'),'P0001'),
 'publication assigns a separate community ID, replays identically and cannot be decided again with a different action');
SELECT public.fixture_assert(pg_temp.raises(format('SELECT public.rmg_listing_decide_v1(%L,''publish'',''verified   RIVER Guides'',''WA'',''olympic peninsula'')',
 :'second'::jsonb->>'id'),'P0001') AND jsonb_array_length(public.rmg_listing_queue_v1(10,0))=1,
 'publishing a normalized duplicate preserves the pending suggestion for an explicit link');
SELECT public.fixture_assert(pg_temp.raises(format('SELECT public.rmg_listing_decide_v1(%L,''link'',null,null,null,%L)',
 :'second'::jsonb->>'id','/listings/'||gen_random_uuid()),'22023') AND
 pg_temp.raises(format('SELECT public.rmg_listing_decide_v1(%L,''link'',null,null,null,%L)',:'second'::jsonb->>'id','https://example.org/other'),'22023'),
 'community links require an existing approved UUID and external link targets are rejected');
SELECT public.rmg_listing_decide_v1((:'second'::jsonb->>'id')::uuid,'link',null,null,null,'/listings/'||(:'admission'::jsonb->>'listingId')) AS linked \gset
SELECT public.fixture_assert(:'linked'::jsonb->>'status'='linked' AND public.rmg_listing_queue_v1(10,0)='[]' AND
 public.rmg_listing_decide_v1((:'second'::jsonb->>'id')::uuid,'link',null,null,null,'/listings/'||(:'admission'::jsonb->>'listingId'))=:'linked'::jsonb,
 'explicit community duplicate linking is private and idempotent');
SELECT pg_temp.actor(1);
SELECT public.fixture_assert(public.rmg_listing_suggest_v1(:'token','Unreviewed River Co.','OR','Private area','https://private.example/path?q=contact')=:'receipt'::jsonb,
 'the submitter’s repeat receipt remains generic after the private decision');
SELECT public.rmg_listing_suggest_v1(gen_random_uuid(),'Registry suggestion','OR') AS registry,
 public.rmg_listing_suggest_v1(gen_random_uuid(),'Declined suggestion','WA') AS rejected,
 public.rmg_listing_suggest_v1(gen_random_uuid(),'Private optional area','OR') AS additional \gset
SELECT pg_temp.actor(4);
SELECT public.rmg_listing_decide_v1((:'registry'::jsonb->>'id')::uuid,'link',null,null,null,'/guides/og-0000047') AS registry_link,
 public.rmg_listing_decide_v1((:'rejected'::jsonb->>'id')::uuid,'reject') AS rejection,
 public.rmg_listing_decide_v1((:'additional'::jsonb->>'id')::uuid,'publish','Public Canoe Guide','OR',null) AS additional_admission \gset
SELECT public.fixture_assert(:'registry_link'::jsonb->>'status'='linked' AND :'rejection'::jsonb->>'status'='rejected'
 AND public.rmg_listing_queue_v1(10,0)='[]','private registry disposition and rejection close their pending items');
SET LOCAL ROLE anon;
SELECT public.rmg_public_suggested_listings_v1(NULL,1) AS page_one,
 public.rmg_public_suggested_listing_v1((:'admission'::jsonb->>'listingId')::uuid) AS detail \gset
SELECT public.rmg_public_suggested_listings_v1((:'page_one'::jsonb#>>'{0,id}')::uuid,1) AS page_two \gset
SELECT public.fixture_assert(:'detail'::jsonb=jsonb_build_object('id',:'admission'::jsonb->'listingId','name','Verified River Guides','state','WA','area','Olympic Peninsula')
 AND public.rmg_public_suggested_listing_v1((:'additional_admission'::jsonb->>'listingId')::uuid)->'area'='null'
 AND jsonb_array_length(public.rmg_public_suggested_listings_v1(NULL,100))=2 AND jsonb_array_length(:'page_two')=1
 AND (:'page_one'::jsonb#>>'{0,id}')::uuid<(:'page_two'::jsonb#>>'{0,id}')::uuid
 AND public.rmg_public_suggested_listings_v1((:'page_two'::jsonb#>>'{0,id}')::uuid,1)='[]',
 'anonymous detail and UUID keyset pages contain exactly the approved public fields and only two admitted listings');
SELECT public.fixture_assert(public.rmg_public_suggested_listings_v1(NULL,100)::text !~ 'Unreviewed|Private area|private.example|contact|Declined|registry_link|submitter|website|existingPath|requestId'
 AND public.rmg_public_suggested_listing_v1((:'registry'::jsonb->>'id')::uuid) IS NULL
 AND pg_temp.raises('SELECT public.rmg_public_suggested_listings_v1(NULL,101)','22023'),
 'links, contact evidence, submitter identity, rejected suggestions and private intake IDs never appear in public reads');
RESET ROLE;
SELECT public.fixture_assert((SELECT count(*)=:'original_guides'::integer FROM public.guides) AND
 (SELECT count(*)=:'original_reviews'::integer FROM public.reviews) AND
 (SELECT count(*)=:'original_claims'::integer FROM public.guide_claims),
 'community publication creates no registry guide, review or ownership claim');
SET LOCAL ROLE authenticated;
SELECT pg_temp.actor(2);
SELECT public.rmg_listing_suggest_v1(gen_random_uuid(),'Retained pending guide','WA')->>'id' AS pending \gset
RESET ROLE;
SELECT md5(jsonb_build_array(
 (SELECT jsonb_agg(to_jsonb(s) ORDER BY s.id) FROM rmg_private.listing_suggestions_v1 s),
 (SELECT jsonb_agg(to_jsonb(s) ORDER BY s.id) FROM rmg_private.suggested_listings_v1 s),
 (SELECT jsonb_agg(to_jsonb(v) ORDER BY v.user_id) FROM rmg_private.listing_verifiers_v1 v))::text) AS before_pause \gset
UPDATE rmg_private.listing_suggestion_control_v1 SET enabled=false WHERE singleton;
SET LOCAL ROLE authenticated;
SELECT pg_temp.actor(2);
SELECT public.fixture_assert(pg_temp.raises('SELECT public.rmg_listing_suggest_v1(gen_random_uuid(),''Still closed'',''OR'')','P5030'),
 'normal direct intake remains closed after real rows exist');
SELECT pg_temp.actor(4);
SELECT public.fixture_assert(pg_temp.raises('SELECT public.rmg_listing_queue_v1(10,0)','P5030') AND
 pg_temp.raises(format('SELECT public.rmg_listing_decide_v1(%L,''reject'')',:'pending'),'P5030'),
 'closing blocks verifier access and decisions on an existing pending row');
SET LOCAL ROLE anon;
SELECT public.fixture_assert(public.rmg_public_suggested_listings_v1(NULL,100)='[]'
 AND public.rmg_public_suggested_listing_v1((:'admission'::jsonb->>'listingId')::uuid) IS NULL,
 'closed anonymous list and detail hide existing approved rows');
RESET ROLE;
SELECT public.fixture_assert(md5(jsonb_build_array(
 (SELECT jsonb_agg(to_jsonb(s) ORDER BY s.id) FROM rmg_private.listing_suggestions_v1 s),
 (SELECT jsonb_agg(to_jsonb(s) ORDER BY s.id) FROM rmg_private.suggested_listings_v1 s),
 (SELECT jsonb_agg(to_jsonb(v) ORDER BY v.user_id) FROM rmg_private.listing_verifiers_v1 v))::text)=:'before_pause',
 'pause and denied RPCs leave pending, decided, public and verifier rows byte-identical');
UPDATE rmg_private.listing_suggestion_control_v1 SET enabled=true WHERE singleton;
SET LOCAL ROLE anon;
SELECT public.fixture_assert(jsonb_array_length(public.rmg_public_suggested_listings_v1(NULL,100))=2
 AND public.rmg_public_suggested_listings_v1(NULL,1)=:'page_one'::jsonb
 AND public.rmg_public_suggested_listing_v1((:'admission'::jsonb->>'listingId')::uuid)=:'detail'::jsonb,
 'reopening restores the same anonymous list and detail evidence');
SET LOCAL ROLE authenticated;
SELECT pg_temp.actor(4);
SELECT public.fixture_assert(public.rmg_listing_queue_v1(10,0)->0->>'id'=:'pending'
 AND public.rmg_listing_decide_v1(:'pending','reject')->>'status'='rejected',
 'reopening restores the same pending item and normal independent moderation');
RESET ROLE;
ROLLBACK;
