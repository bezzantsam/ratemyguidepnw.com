-- Migration 36: one-click moderation for pending reviews, review edits and guide trip changes.
-- Apply in ONE transaction (SQL editor runs a batch as one; with psql use -1 / --single-transaction).
-- Requires: public.admin_decide_review(uuid,boolean,text) (called by rmg_decide_submission),
-- rmg_private.decide_revision(uuid,boolean,text) (called by rmg_decide_revision) and
-- rmg_private.moderate_guide_offerings_v1(text,jsonb,uuid) (called by rmg_guide_offerings_authorized_v1).
--
-- Owner decision (Sam): admin work is one click. Release 31 did this for claims; this does the same for the
-- three remaining queues that still forced a 20-character private note before approving.
--   * Approve: the note is optional. A blank approval note is recorded as 'Approved by site admin'
--     (moderation_audit.reason for reviews and review edits; guide_offerings_proposals_v1.reason for trips).
--     A note that is written is still recorded as written, at any length up to the unchanged 500 maximum.
--   * Reject: still needs a reason. A blank or whitespace-only rejection reason is refused with 22023
--     (reviews and review edits previously accepted a blank rejection reason at the database; now they do not).
--   * Trip changes: the blank-approval default is applied before the idempotency comparison, so repeating the
--     same one-click approval returns the original receipt exactly as before.
-- Everything else in each live function (locking order, auth, conflict-of-interest checks, publication rules,
-- audit shape, return values, error codes) is kept byte-for-byte: each function is patched by exact text
-- replacement of its LIVE definition, and the migration aborts unless every replaced text occurs exactly once.
-- CREATE OR REPLACE keeps each function's owner, grants and SECURITY DEFINER/search_path settings.

DO $m36$
DECLARE fn regprocedure; def text; hits int; e record;
BEGIN
  FOR fn IN SELECT unnest(ARRAY[
    'public.admin_decide_review(uuid,boolean,text)',
    'rmg_private.decide_revision(uuid,boolean,text)',
    'rmg_private.moderate_guide_offerings_v1(text,jsonb,uuid)']::regprocedure[])
  LOOP
    def := pg_catalog.pg_get_functiondef(fn);
    FOR e IN SELECT t.old_text, t.new_text FROM (VALUES
      -- Pending reviews: drop the 20-character approval rule; a rejection needs a non-blank reason.
      ('public.admin_decide_review(uuid,boolean,text)'::regprocedure,
       $old$IF p_approve AND length(btrim(coalesce(p_reason,''))) < 20 THEN RAISE EXCEPTION 'Record manual review evidence'; END IF;$old$,
       $new$IF NOT p_approve AND btrim(coalesce(p_reason,''))='' THEN RAISE EXCEPTION 'Rejection reason required' USING ERRCODE='22023'; END IF;$new$),
      ('public.admin_decide_review(uuid,boolean,text)'::regprocedure,
       $old$left(p_reason,500));$old$,
       $new$CASE WHEN p_approve AND btrim(coalesce(p_reason,''))='' THEN 'Approved by site admin' ELSE left(p_reason,500) END);$new$),
      -- Review edits: same rule; the audit line keeps its 'approved revision <id>; ' prefix.
      ('rmg_private.decide_revision(uuid,boolean,text)'::regprocedure,
       $old$ OR (p_approve AND length(btrim(coalesce(p_reason,'')))<20)$old$,
       $new$ OR (NOT p_approve AND btrim(coalesce(p_reason,''))='')$new$),
      ('rmg_private.decide_revision(uuid,boolean,text)'::regprocedure,
       $old$||coalesce(p_reason,''),500));$old$,
       $new$||CASE WHEN p_approve AND btrim(coalesce(p_reason,''))='' THEN 'Approved by site admin' ELSE coalesce(p_reason,'') END,500));$new$),
      -- Guide trip changes: default a blank approval note, then require 1..500 characters for every decision.
      ('rmg_private.moderate_guide_offerings_v1(text,jsonb,uuid)'::regprocedure,
       $old$message:=btrim(input->>'reason');$old$,
       $new$message:=btrim(input->>'reason');
 IF approve AND message='' THEN message:='Approved by site admin'; END IF;$new$),
      ('rmg_private.moderate_guide_offerings_v1(text,jsonb,uuid)'::regprocedure,
       $old$NOT BETWEEN (CASE WHEN approve THEN 20 ELSE 1 END) AND 500$old$,
       $new$NOT BETWEEN 1 AND 500$new$)
    ) AS t(target, old_text, new_text) WHERE t.target = fn
    LOOP
      hits := (length(def) - length(replace(def, e.old_text, ''))) / length(e.old_text);
      IF hits <> 1 THEN
        RAISE EXCEPTION 'migration 36: expected 1 match in % for %, found %', fn, e.old_text, hits USING ERRCODE = 'P0001';
      END IF;
      def := replace(def, e.old_text, e.new_text);
    END LOOP;
    EXECUTE def;
  END LOOP;
END $m36$;

NOTIFY pgrst, 'reload schema';
