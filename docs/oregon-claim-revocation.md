# Revoke one approved Oregon guide claim

Use this owner-run maintenance operation for an erroneous approval or a verified transfer. The ordinary moderator claim RPC decides pending requests. This operation uses its existing claim status and audit history, and installs no schema objects or API. It works with the verified Oregon claims foundation even while the claims gate is paused. 01 owns execution on hosted targets.

1. Confirm the database target and verify the exact Oregon registration, approved claim UUID, and requester or transfer evidence in the private case record. Record the independent verified moderator who authorized the change. An approver UUID in this procedure is an audit attribution, so the database operator must use the actual authorizer.
2. From a direct `psql -X` session with an owner role for the claim and moderation audit tables, enter the following. Use the absolute path to the reviewed SQL file. The reason should be 20–350 characters and reference the private case without copying sensitive evidence.

   ```psql
   \set ON_ERROR_STOP on
   \prompt 'Exact Oregon registration: ' source_id
   \prompt 'Approved claim UUID: ' claim_id
   \prompt 'Authorizing verified moderator UUID: ' operator_id
   \prompt 'Reason and private case reference: ' reason
   BEGIN;
   \i /absolute/path/to/supabase/maintenance/revoke-oregon-guide-claim.sql
   COMMIT;
   ```

   Save the audit UUID from the success notice only after `COMMIT` succeeds. If any statement fails, `ROLLBACK;` and re-read the exact claim and case before attempting again. A repeated request for an already-revoked claim fails without adding a duplicate audit row. An unattended private input runner may instead execute the file with `psql -X -v ON_ERROR_STOP=1 --single-transaction` and all four variables supplied as a single argument each.

3. Verify the bound claim now reads `denied` and `public.moderation_audit` has a matching `claim` event with `approved → denied`, the authorizing moderator, and the exact registration in the reason. Leave the claim and evidence rows in place. For a transfer, use the standard evidence submission and independent approval workflow for the successor's own account. A successor receives a fresh claim-scoped private draft.

The transaction locks the claim gate, guide and expected approved claim in application lock order. Writes admitted first finish before revocation. After revocation takes the guide lock, old-owner saves and submissions fail and pending trip proposals from that claim cannot be approved. Reject any such proposal through the normal offerings moderator queue to clear the pending slot for the next owner. The last approved trip publication stays visible on a verified transfer if the existing trip attribution remains valid. If moderation establishes mistaken identity, use the separate withdrawal below. Claim revocation itself preserves publications, proposal history, guide mapping, ratings and reviews. Ratings and Oregon review eligibility are independent of the claim gate.

The disposable structured-offerings runner exercises this exact maintenance file. It verifies exact suffixed source binding, mismatch and actor denials, duplicate-revocation denial, concurrent owner and moderator ordering, unchanged public projection and reviews, and the successor's separate claim.

## Withdraw trips for mistaken identity

Use the separate withdrawal transaction when moderation establishes that public trips were published under mistaken ownership. For a verified transfer where the prior trip attribution is still valid, run the revocation alone and retain the existing moderated publication until the successor replaces it.

Obtain the current pointer from `rmg_private.guide_offerings_publications_v1` for the exact `source_id`. Join `proposal_id` to `rmg_private.guide_offerings_proposals_v1.id` to confirm the source, claim, proposal and published version together. Never substitute IDs from a newer publication. The withdrawal requires an audited revoked claim, the exact approved proposal UUID and expected version, and the independent verified moderator and reason.

Use the same direct owner session and the four prompts above. The withdrawal reason is 20–300 characters. Also enter:

```psql
\prompt 'Approved proposal UUID: ' proposal_id
\prompt 'Expected published version: ' version
BEGIN;
\i /absolute/path/to/supabase/maintenance/withdraw-revoked-oregon-guide-trips.sql
COMMIT;
```

If the claim is still approved, commit the revocation first. Run withdrawal in a fresh transaction so it takes locks in publication order. If the pointer changed in the meantime, inspect the current publication and leave it untouched.

Withdrawal removes the exact current publication pointer. It keeps the proposal and its original decision, the claim, evidence, drafts, all review and rating rows, and the existing audit events. The new claim audit event records the exact source, proposal, expected version and reason. A profile returns no captain trips from this projection and the batch omits it until a new proposal is approved. If a successor has already published or an operator retries a completed withdrawal, the transaction fails without altering any publication or adding a duplicate audit.

With the existing publication allocator, the first approval after removal can reuse version 1. The claim and proposal UUIDs remain distinct and are required for any later withdrawal. Use the exact tuple for audit and maintenance. No runtime code, migration, gate, or hosted candidate changes are required.
