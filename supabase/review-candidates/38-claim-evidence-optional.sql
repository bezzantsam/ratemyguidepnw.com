-- Migration 38: claim evidence is optional (claim website upsell, patch 38).
-- Apply in ONE transaction (SQL editor runs a batch as one; with psql use -1 / --single-transaction).
-- Requires the live claim foundation: public.claim_evidence, public.rmg_submit_claim_v1 (Oregon / national /
-- Washington, wa-listed-claims-v1) and public.rmg_decide_claim_v1 (with migration 31's one-click approval).
--
-- Sam approves every claim by hand in one click, so a minimum evidence length only adds friction: guides typed
-- filler ("yo its me I am fishug here") to pass it. The claim form now asks "Do you have a website?" and an optional
-- "Anything else that shows it's you"; the app stores both in the existing public_evidence text (first line
-- "Website: <url>" / "Website: none — wants one built" / "Website: none", then the note), which may now be empty.
--
-- Changed (exact text replacement of the LIVE function bodies; each old text must match exactly once or nothing
-- is applied):
--   rmg_submit_claim_v1  evidence 20..1200 characters  ->  0..1200 (empty allowed; NULL stored as '').
--   rmg_decide_claim_v1  approval no longer needs 20 characters of evidence; the claim_evidence row must still exist.
--   claim_evidence       CHECK length 8..1200          ->  length <= 1200.
-- Unchanged: name 2..120, business <= 160, evidence <= 1200, sign-in and confirmed-email actor check, the
-- 3-claims-per-24-hours limit, one claim per account per listing, no claim once a listing has an approved owner,
-- admin-only decisions, the 500-character note limit, the claimant-review conflict check, and the Washington rules:
-- the application must bind the current verified listing version, and approval still requires independent applicant
-- verification (wa_current_claim_application_v1.verified_at). Those Washington checks are not evidence-length rules
-- and are kept byte-for-byte.

ALTER TABLE public.claim_evidence DROP CONSTRAINT claim_evidence_public_evidence_check;
ALTER TABLE public.claim_evidence ADD CONSTRAINT claim_evidence_public_evidence_check CHECK (length(public_evidence) <= 1200);

DO $optional$
DECLARE def text; hits int; e record; fn regprocedure;
BEGIN
  FOR fn IN SELECT unnest(ARRAY['public.rmg_submit_claim_v1(text,text,text,text,text)'::regprocedure,
                                'public.rmg_decide_claim_v1(uuid,boolean,text)'::regprocedure]) LOOP
    def := pg_catalog.pg_get_functiondef(fn);
    FOR e IN SELECT * FROM (VALUES
      ('public.rmg_submit_claim_v1(text,text,text,text,text)',
       $old$OR length(btrim(coalesce(p_evidence,''))) NOT BETWEEN 20 AND 1200 THEN$old$,
       $new$OR length(btrim(coalesce(p_evidence,''))) > 1200 THEN$new$),
      ('public.rmg_submit_claim_v1(text,text,text,text,text)',
       $old$VALUES (cid,btrim(p_name),btrim(coalesce(p_business,'')),btrim(p_evidence));$old$,
       $new$VALUES (cid,btrim(p_name),btrim(coalesce(p_business,'')),btrim(coalesce(p_evidence,'')));$new$),
      ('public.rmg_decide_claim_v1(uuid,boolean,text)',
       $old$SELECT 1 FROM public.claim_evidence e WHERE e.claim_id=p_id AND length(btrim(e.public_evidence))>=20) THEN$old$,
       $new$SELECT 1 FROM public.claim_evidence e WHERE e.claim_id=p_id) THEN$new$)
    ) AS t(target, old_text, new_text) WHERE t.target::regprocedure = fn LOOP
      hits := (length(def) - length(replace(def, e.old_text, ''))) / length(e.old_text);
      IF hits <> 1 THEN
        RAISE EXCEPTION 'migration 38: expected 1 match in % for %, found %', fn, e.old_text, hits USING ERRCODE = 'P0001';
      END IF;
      def := replace(def, e.old_text, e.new_text);
    END LOOP;
    EXECUTE def;
  END LOOP;
END $optional$;

NOTIFY pgrst, 'reload schema';
