# Review and claim backend preflight

This preflight is read-only. It does not connect to Supabase, restore a project, apply migrations, enable writes, or claim that the app is launch-ready. The site build checks frontend code only.

## Current evidence boundary

Issue #52 records a read-only audit from November 13–14, 2026: the Supabase project was reported inactive, and the live schema could not be inventoried. Treat that as the last recorded observation, not as current project status. Recheck status only under an explicitly approved read-only audit. Until then, the current state is unknown.

The integration branch has no review submission route. Its per-profile claim pages say claim submissions are unavailable, and the published-review feed is read-only. An empty feed or a successful Next.js build is not evidence that review or claim writes are safe.

## Static schema crosswalk to resolve

The following are repository findings recorded in issue #52. They describe a known scaffold/client mismatch and are not a claim about the deployed database:

| Area | Recorded scaffold/client difference | Required evidence |
|---|---|---|
| Review inserts | `0001_initial.sql` declares a smaller `reviews` row than `createPendingReviewInsert` sends (including communication, safety, effort, equipment, professionalism, knowledge, value rating, and trip context). | Actual columns, constraints, defaults, and a reviewed mapping from each client field. |
| Published review reads | `CaptainReviews.tsx` reads `public_angler_reviews`, which the initial scaffold does not define. | Actual view definition, grants, and RLS behavior for signed-out and authenticated readers. |
| Claim evidence | `ClaimForm.tsx` writes private `claim_evidence`, absent from the initial scaffold. | Actual table, ownership policy, storage references if any, moderator-only access, and deletion/retention behavior. |
| Write authorization | The initial scaffold has public read policies but no authenticated insert policy for `guide_claims` or `reviews`. | Actual grants and RLS policies plus JWT-backed owner, non-owner, claimant, and moderator denial/allow tests. |
| Migration history | `0002_captain_media.sql` is described as a pointer to an applied migration, not replayable SQL; `0003_pending_captain_fishery_proposals.sql` is described as unapplied. | Deployed migration history reconciled to reviewed, replayable scripts. Do not replay the folder as a migration plan. |
| Identity and foreign keys | The public directory may not map to actual `guides.id` / slug rows required by review and claim clients. | Read-only identity crosswalk and foreign-key/constraint inventory; no name-only matching. |

The published Dock Talk query in `lib/dock-talk.ts` reads only reviews with `status = 'published'` and a non-null `published_at`, through the publishable key. This is a frontend read path; it does not prove the database view, grants, or RLS are correct.

## Fail-closed evidence contract

`scripts/backend-readiness-preflight.mjs` requires recent, reviewer-attributed evidence for all gates:

- Current project status
- Tables, columns, views, constraints, grants, and RLS inventory
- Migration-history reconciliation
- Application-to-schema crosswalk
- RLS and grants review
- Auth provider and redirect configuration
- Storage bucket inventory
- JWT role-isolation tests in isolated staging
- Moderation, audit, and publication tests
- Private claim-evidence isolation tests

Evidence must be no more than 30 days old, have a valid timestamp that is not in the future, and include a reviewer and reference. Do not commit credentials, reviewer identities from real accounts, claim documents, private review content, or production data. Use synthetic fixtures for offline tests. Keep any real evidence in an approved private location.

A result of `preflight_complete` only means the evidence packet is ready for a separate staging review. It always returns `canEnableSubmissions: false`. It does not authorize restoration, migration, production writes, merge, or public launch. Those remain owner-held gates in issue #52.
