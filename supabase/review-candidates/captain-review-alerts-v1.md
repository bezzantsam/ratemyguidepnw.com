# Private captain review alerts

The scheduled worker emails the single owner mailbox when a verified listing owner publishes a review on another current guide’s listing. The base installer recognizes approved Oregon claims. The Washington bridge adds owners with verified claims for the exact current catalog listing. Either installation can alert on an Oregon captain’s review of a Washington listing. It records current approvals at installation and later approvals at the point of decision. Only reviews submitted after that point qualify. Retired sources, conflicting ownership, possible cross-listing self-matches, and ambiguous directory records are held. The review writer has no dependency on the worker.

## Activation

1. Apply `captain-review-alerts-v1.sql` in one transaction after `review-equipment-source-integrity-v1.sql` with the current directory mappings available. The base installer supports Oregon claims and the existing Oregon and Washington review targets. Deploy the matching app.
2. Provision a dedicated random 64-character lowercase hex `RMG_REVIEW_ALERT_DB_KEY` in the production app. Store only the SHA-256 digest of its 64 UTF-8 characters in `rmg_private.review_alert_worker_v1.key_digest` using a bound parameter. The table has a single row with `singleton=true`. The worker uses the existing Supabase URL and publishable key. Removing the digest revokes worker database access.
3. Set `RMG_REVIEW_ALERT_OWNER_EMAIL` to the owner's confirmed individual private mailbox. Set `RMG_REVIEW_ALERT_FROM` to a verified sender authorized for this use and `RMG_REVIEW_ALERT_RESEND_API_KEY` to a sending key authorized for these moderation notifications. Verify sender and credential scope with the mail operator. The login sender domain `auth.rateyourguide.com` and its SMTP setup do not establish that authorization.
4. Set a different random `RMG_REVIEW_ALERT_JOB_SECRET` (at least 32 characters) in the production app and as a GitHub Actions secret of the same name. Set the GitHub Actions variable `RMG_REVIEW_ALERT_SCHEDULE_ENABLED=true` on the repository whose default branch has the reviewed workflow. The private POST returns an empty 204 on success. The twice-hourly schedule can run later under GitHub load. Set the variable to `false` to pause scheduled delivery. Keep all credentials out of previews.
5. The email links to the selected public review inside the existing operator sign-in flow. An operator can read or flag the review or explicitly remove it with a reason. The deep link carries public review and listing identifiers only. Captain provenance appears solely in the owner email. Check that operator Auth return URLs admit the `/admin` path with its selected-review query on the canonical origin.

## Washington claim activation

After installing the version-bound `wa-listed-claims-v1.sql` foundation, apply `captain-review-alerts-wa-claims-v1.sql`. This transaction adds the verified Washington claim lookup and reconciles existing approved claims against the current source and listing version. If the Washington claims gate is closed during installation, rerun the bridge after opening it to record already-approved claims. New approvals in the open lane are recorded by the existing trigger.

The first successful reconciliation establishes the earliest eligible review submission for each Washington owner. Rerunning the bridge preserves that timestamp and the original Oregon approvals. An ordinary Washington review still publishes through its usual review workflow.

## Delivery receipts

The owner can inspect aggregate counts with `SELECT state,count(*) FROM rmg_private.captain_review_alerts_v1 GROUP BY state`. A sent receipt records the provider acceptance ID. A repeated request uses the same review ID as the provider idempotency key. An explicit provider rejection retries with backoff. A lost acknowledgement keeps the same key. After 23 hours an unresolved attempt enters `uncertain`, before Resend's 24-hour deduplication expires. Reconcile its private provider log before any manual retry. A plain scheduling outage before a first attempt leaves the review eligible when the worker resumes.

## Local receipts

Run `node --test tests/backend-launch/review-alerts.test.mjs tests/admin-flags.test.mjs tests/auth-return.test.mjs` with Node 22. For the socket-only PostgreSQL 17 rehearsal run `bash tests/backend-launch/run-structured-guide-offerings-v1.sh supabase/review-candidates/10-oregon-claims-v1.sql --wa-catalog-review '' --captain-review-alerts`. The mail test uses an in-memory transport.
