# Trip amenities rollout

Status: review candidate. Nothing here has been applied to a hosted database or deployed. Which SQL candidates are applied to the hosted database cannot be determined from this repository; confirm with the pre-checks below before any step.

## What the feature is

Captains can declare, per trip, which of six fixed amenities are available: `drinking-water`, `snacks`, `meals`, `hot-drinks`, `loaner-coats`, `seasickness-wristbands` (`lib/guide-offerings/amenities.mjs:4-11`). The selection is stored as `amenityIds: string[]` on each trip inside the existing JSONB `payload` of structured offerings. There is no new table or column.

- Captain editor: "Trip amenities" checkboxes in `components/launch/CaptainTripFields.tsx`.
- Public trip cards and the captain preview show "Available on this trip: ..." only when the list is not empty (`components/CaptainTripCards.tsx`).
- SQL: `supabase/review-candidates/structured-guide-offerings-amenities-v1.sql` adds the helper `rmg_private.guide_offerings_with_amenities_v1(jsonb)`, backfills `amenityIds: []` into every stored draft and proposal trip that lacks the key, and replaces the write validator `rmg_private.valid_guide_offerings_v1` so `amenityIds` is a required trip key checked against the allowlist.

## Drafts stay private until admin approval

The amenities change adds no read path. Amenities travel inside the proposal payload and are published only by the existing gating:

- `supabase/review-candidates/structured-guide-offerings-v1.sql:261-270`: the public projection reads only `guide_offerings_publications_v1` joined to a proposal with `p.status='approved' AND p.published_version=a.version` (line 267) on a guide with `listing_status='published'` (line 269). `guide_offerings_drafts_v1` is never read by a public function.
- `supabase/review-candidates/structured-guide-offerings-v1.sql:197`: only `public.is_site_admin()` can run the moderator operations, and `moderator_decide` is the only writer of publications (lines 238-241).
- `supabase/review-candidates/structured-guide-offerings-v1.sql:162-165`: owner reads and writes require the approved claim for the exact source and exactly one approved claim for the guide.
- `supabase/review-candidates/structured-guide-offerings-v1.sql:277,288,299`: public reads return nothing unless `guide_offerings_control_v1.enabled` is true (default false, line 12).
- `lib/guide-offerings/handler.mjs:67-69`: without `RMG_GUIDE_OFFERINGS_ENABLED=true` the route returns `{profile:null}` or an empty batch for public reads and 503 for private operations.
- Fixture assertion "pending amenity clear stays private until approval" in `tests/backend-launch/structured-guide-offerings-v1.sql:156-157`.

## Two-way deploy coupling

The frontend and the SQL must ship in the same window. Owner saves fail in the gap in either order:

| Database | Frontend | Owner save | Public read |
|---|---|---|---|
| base validator | new (sends `amenityIds`) | fails, `invalid_input`: the base validator rejects unknown trip keys (`structured-guide-offerings-v1.sql:104`) | works, missing key reads as `[]` |
| amenities validator | old (omits `amenityIds`) | fails, `invalid_input`: the key is required (`structured-guide-offerings-amenities-v1.sql:59`) | works |
| amenities validator | new | works | works |

A failed save is rejected whole; nothing is partially written. If the offerings gate is closed (control row `enabled=false`, or `RMG_GUIDE_OFFERINGS_ENABLED` not `true`), there are no owner saves and the gap has no user-visible effect.

## Order of operations

1. Confirm the frontend commit that will be deployed contains the amenities change and that all pull request checks are green on it. Production is built from a separate source line; port the diff there first and verify it.
2. Run the pre-check (below) against the target database. Stop if the validator fingerprint is not the base value or the base offerings objects are missing.
3. Prepare the frontend deployment so that only the promotion step remains.
4. In a low-traffic window, apply `structured-guide-offerings-amenities-v1.sql` in a single transaction (`psql -X -v ON_ERROR_STOP=1 -1 -f ...`). It must come after `structured-guide-offerings-v1.sql`.
5. Promote the frontend immediately. Do not leave the window with only one side shipped.
6. Run the post-apply verification. Then, as an approved owner, save a draft with one amenity, reload it, and confirm that the public profile is unchanged until a site admin approves the proposal.

SQL goes first because it is the step that can abort; if it does, nothing has changed and the frontend is not promoted.

## Verification queries

All read-only.

```sql
-- V1. Which validator is installed, is the helper present, is the gate open.
SELECT md5(p.prosrc) AS validator_md5,
  to_regprocedure('rmg_private.guide_offerings_with_amenities_v1(jsonb)') IS NOT NULL AS helper_present,
  (SELECT enabled FROM rmg_private.guide_offerings_control_v1 WHERE singleton) AS offerings_enabled
FROM pg_catalog.pg_proc p
WHERE p.oid=to_regprocedure('rmg_private.valid_guide_offerings_v1(jsonb,boolean)');
-- e14fc3fc9a13fdc5c5e76e51280821ad = base validator (expected before apply and after rollback)
-- c9ecdefb95f38c3521e98fe76a7b867f = amenities validator (expected after apply)

-- V2. Trips that lack the amenityIds key. Expected after apply: 0 and 0.
SELECT
 (SELECT count(*) FROM rmg_private.guide_offerings_drafts_v1 d,
   jsonb_array_elements(CASE WHEN jsonb_typeof(d.payload->'offerings')='array' THEN d.payload->'offerings' ELSE '[]'::jsonb END) AS item(trip)
  WHERE jsonb_typeof(item.trip)='object' AND NOT (item.trip ? 'amenityIds')) AS draft_trips_without_key,
 (SELECT count(*) FROM rmg_private.guide_offerings_proposals_v1 p,
   jsonb_array_elements(CASE WHEN jsonb_typeof(p.payload->'offerings')='array' THEN p.payload->'offerings' ELSE '[]'::jsonb END) AS item(trip)
  WHERE jsonb_typeof(item.trip)='object' AND NOT (item.trip ? 'amenityIds')) AS proposal_trips_without_key;

-- V3. Stored rows still pass the installed validator. Expected: 0 and 0.
SELECT
 (SELECT count(*) FROM rmg_private.guide_offerings_drafts_v1 d
  WHERE NOT rmg_private.valid_guide_offerings_v1(d.payload,false)) AS invalid_drafts,
 (SELECT count(*) FROM rmg_private.guide_offerings_proposals_v1 p
  WHERE p.status='pending' AND NOT rmg_private.valid_guide_offerings_v1(p.payload,true)) AS invalid_pending_proposals;

-- V4. The validator and helper are not callable by API roles. Expected: all false.
SELECT r,has_function_privilege(r,'rmg_private.valid_guide_offerings_v1(jsonb,boolean)','EXECUTE')
FROM unnest(ARRAY['anon','authenticated','service_role']) r;
```

The fingerprints are `md5` of the function body exactly as written in the two candidate files. `tests/backend-launch/structured-guide-offerings.test.mjs` fails if they drift from the files.

## Rollback

`supabase/review-candidates/structured-guide-offerings-amenities-v1-rollback.sql`. Its header carries the pre-check and post-check queries. In one transaction it blocks owner and moderator writes on the control row, removes `amenityIds` from every trip in drafts and in pending and rejected proposals, restores the base validator byte for byte, drops the helper and verifies the result. Approved proposals are left untouched by default. It is idempotent, and it aborts without changes if the installed validator is neither of the two bodies in this repository.

Steps, again in one window:

1. Run the rollback pre-check queries (A1, A2 in the file header) and keep the output. If captain selections may be wanted later, export them first: the rollback deletes them.
2. Prepare the frontend revert (the build that does not send `amenityIds`) so that only promotion remains.
3. Run the rollback: `psql -X -v ON_ERROR_STOP=1 -f supabase/review-candidates/structured-guide-offerings-amenities-v1-rollback.sql`. Do not pass `-1`; the file has its own `BEGIN` and `COMMIT`.
4. Promote the reverted frontend immediately. A frontend that still sends `amenityIds` gets `invalid_input` on owner save against the restored validator.
5. Run the post-check (B1 to B3 in the file header): fingerprint `e14fc3fc9a13fdc5c5e76e51280821ad`, helper absent, and `amenityIds` remaining only in approved proposals.

### Strip scope

The proposal statuses in the schema are `pending`, `approved` and `rejected` (`structured-guide-offerings-v1.sql:28`).

| Rows | Default | Why |
|---|---|---|
| Drafts | stripped | The base validator checks the draft on every save and submit (lines 174, 180) and rejects the unknown key. |
| Pending proposals | stripped | The base validator checks the payload at approval (line 236). |
| Rejected proposals | stripped | Not public and never read again; stripped for consistency. |
| Approved proposals | **left unchanged** | They back live publications. Changing them would change public cards without a moderation decision. |

Leaving approved proposals alone is safe with the unmodified base validator, because that validator is never evaluated against an approved row. Its only callers are `owner_save` on the submitted draft (`structured-guide-offerings-v1.sql:174`), `owner_submit` on the stored draft (line 180) and `moderator_decide` on a proposal that is still pending (line 236, reached only after the status check at line 227). No statement updates the payload of a decided proposal. So an approved row that keeps `amenityIds` cannot cause a later write to fail, and the restored validator text did not have to be altered to tolerate it; the "restored exactly" guarantee holds.

Readers tolerate the extra key as well. The SQL projection passes the payload through, and the pre-amenities `parseTrip` in `lib/public-captain-trips.ts` on main reads named keys and ignores the rest. After a rollback with the pre-amenities frontend, public cards do not show amenities and the approved data stays as moderated. If the amenities frontend is left in place, public cards keep showing the approved amenities.

The script prints a NOTICE with the number of approved proposals that still carry `amenityIds`.

To strip approved proposals too, which changes live published payloads and needs an explicit decision, set this in the same session before running the file:

```sql
SET rmg.amenities_rollback_strip_approved = 'on';
\i supabase/review-candidates/structured-guide-offerings-amenities-v1-rollback.sql
RESET rmg.amenities_rollback_strip_approved;
```

Only `on` and `off` (or unset) are accepted; any other value aborts without changes.

What the rollback costs:

- Captain-declared amenity selections are removed from drafts and from pending and rejected proposals. Re-applying the forward candidate restores only empty selections. Export them first if they may be wanted.
- An owner whose approved trips carry amenities and who edits after the rollback saves a draft without amenities; once approved, that new version replaces the old one through normal moderation.
- With the opt-in, approved proposals lose their selections as well and public cards change without a moderation decision.

To pause the feature without losing data, do not roll back: revert only the frontend display, or close the offerings gate with `structured-guide-offerings-disable-v1.sql` (this pauses all structured offerings, not only amenities).

## What CI proves

- `site-build.yml`: `tests/public-captain-trips.test.mjs`, `tests/public-captain-trip-source-ids.test.mjs` and `tests/backend-launch/structured-guide-offerings.test.mjs` (round trip, legacy payloads, unknown and duplicate IDs, SQL allowlist pinned to the module, rollback validator text pinned to the base candidate).
- `automatic-review-publication.yml` (PostgreSQL 17 service): installs the base and amenities candidates in sequence, then runs `tests/backend-launch/structured-guide-offerings-amenities-rollback.sql`, which runs the default rollback twice and the opt-in rollback twice. It asserts that the default strips drafts, pending and rejected proposals and leaves the approved proposal unchanged, that the opt-in strips it, that second runs rewrite no row, and that the definition and privileges are restored exactly with the gate unchanged.
- Not in CI: `tests/backend-launch/run-structured-guide-offerings-v1.sh` and the HTTP and race harnesses it calls. They create their own PostgreSQL 17 cluster with `initdb`, which no existing job provides. Run locally as described in `docs/structured-guide-offerings-v1.md`.
