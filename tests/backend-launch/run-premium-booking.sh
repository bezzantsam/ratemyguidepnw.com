#!/usr/bin/env bash
# Always create an isolated PG17 cluster. Pass pairs of successor candidate/test SQL paths if needed.
set -euo pipefail
if (( $# % 2 != 0 )); then exit 2; fi
root=$(cd "$(dirname "$0")/../.." && pwd)
cd "$root"
pg_bin=$(pg_config --bindir)
if [[ $("$pg_bin/postgres" --version) != *' 17.'* ]]; then
 echo "PostgreSQL 17 is required for the local Premium tests." >&2
 exit 1
fi
umask 077
work=$(mktemp -d /tmp/ryg-premium.XXXXXXXX)
trap '"$pg_bin/pg_ctl" -D "$work/data" -m fast -w stop >/dev/null 2>&1 || true; rm -r -- "$work"' EXIT
"$pg_bin/initdb" -D "$work/data" --username=audit_owner --auth=trust --no-locale --encoding=UTF8 >"$work/init.log"
"$pg_bin/pg_ctl" -D "$work/data" -l "$work/server.log" -o "-c listen_addresses='' -c unix_socket_directories='$work'" -w start >/dev/null
ps=("$pg_bin/psql" -X -q -v ON_ERROR_STOP=1 -h "$work" -U audit_owner -d postgres)
python3 tests/backend-launch/reconstruct.py >"$work/schema.sql"
"${ps[@]}" -f "$work/schema.sql" -f tests/backend-launch/fixtures.sql
"${ps[@]}" <<'SQL'
ALTER TABLE auth.users ADD COLUMN email_confirmed_at timestamptz,
 ADD COLUMN is_anonymous boolean NOT NULL DEFAULT false, ADD COLUMN deleted_at timestamptz;
UPDATE auth.users SET email_confirmed_at=now();
CREATE TABLE public.review_flags(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), review_id uuid NOT NULL REFERENCES public.reviews(id),
 reporter_id uuid NOT NULL REFERENCES auth.users(id), reason text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(review_id,reporter_id));
ALTER TABLE public.review_flags ENABLE ROW LEVEL SECURITY;
GRANT ALL ON public.review_flags TO anon,authenticated;
SQL
for candidate in final-launch-migration-body 09-oregon-reviews-split-v1 10-oregon-claims-v1 structured-guide-offerings-v1 public-review-summaries-v1 \
 wa-review-pilot-v1 wa-listed-review-identity-proof-v1 wa-listed-review-adapter-v1 wa-listed-review-summaries-v1 \
 wa-listed-review-summaries-readonly-v1 wa-catalog-review-targets-v1 wa-listed-claims-v1 claimed-guide-photos-v1 premium-booking-v1
do
 "${ps[@]}" -f "supabase/review-candidates/$candidate.sql" >/dev/null
done
"${ps[@]}" -f tests/backend-launch/premium-booking-fixtures-v1.sql -f tests/backend-launch/premium-booking-v1.sql >/dev/null
# Two independent PostgREST-equivalent transactions for the same owner.
for worker in 1 2; do
 "${ps[@]}" -A -t >"$work/checkout-$worker" <<'SQL' &
BEGIN;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '00000000-0000-0000-0000-000000000005';
SELECT public.rmg_premium_owner_v1('checkout','OR','OG.0000001')->>'bindingId';
COMMIT;
SQL
 workers[$worker]=$!
done
for pid in "${workers[@]}"; do wait "$pid"; done
cmp "$work/checkout-1" "$work/checkout-2"
binding=$(cat "$work/checkout-1")
"${ps[@]}" -v binding="$binding" >/dev/null <<'SQL'
SET ROLE service_role;
SELECT public.rmg_pin_premium_price_v1(:'binding','00000000-0000-0000-0000-000000000005','price_concurrent',false);
SQL
for worker in 1 2; do
 "${ps[@]}" -A -t -v binding="$binding" -v event_id="evt_parallel$worker" >"$work/reconcile-$worker" <<'SQL' &
BEGIN;
CREATE FUNCTION pg_temp.reconcile(binding uuid,event_id text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
 PERFORM public.rmg_reconcile_premium_subscription_v1(binding,'sub_parallel','cus_parallel',event_id,101,true,
  now()+interval '1 year',false,false,0);
 RETURN 'accepted';
EXCEPTION WHEN serialization_failure THEN RETURN 'retry';
END $$;
SET LOCAL ROLE service_role;
SELECT pg_temp.reconcile(:'binding',:'event_id');
COMMIT;
SQL
 workers[$worker]=$!
done
for pid in "${workers[@]}"; do wait "$pid"; done
sort "$work/reconcile-1" "$work/reconcile-2" >"$work/outcomes"
diff -u <(printf 'accepted\nretry\n') "$work/outcomes"
echo "PASS: concurrent checkout reused one binding and concurrent subscription writes required a fresh snapshot" >&2
# Return to the verified-owner fixture for independent successors.
"${ps[@]}" <<'SQL'
TRUNCATE rmg_private.premium_events_v1,rmg_private.premium_bindings_v1;
SQL
if (( $# == 0 )); then
 set -- supabase/review-candidates/premium-guide-website-v1.sql tests/backend-launch/premium-guide-website-v1.sql \
        supabase/review-candidates/premium-guide-review-replies-v1.sql tests/backend-launch/premium-guide-review-replies-v1.sql \
        supabase/review-candidates/premium-search-placements-v1.sql tests/backend-launch/premium-search-placements-v1.sql \
        supabase/review-candidates/premium-owner-capabilities-v1.sql tests/backend-launch/premium-owner-capabilities-v1.sql
fi
while (( $# >= 2 )); do
 "${ps[@]}" -f "$1" -f tests/backend-launch/premium-booking-helpers-v1.sql -f "$2" >/dev/null
 shift 2
done

if [[ $("${ps[@]}" -Atc "SELECT to_regprocedure('public.rmg_sponsored_search_matches_v1(text[])') IS NOT NULL
 AND to_regprocedure('public.rmg_public_guide_review_replies_v1(text,text,text,uuid[])') IS NOT NULL") == t ]]; then
 if [[ $("${ps[@]}" -Atc "SELECT to_regprocedure('public.rmg_premium_owner_links_v1(text,text,text,text)') IS NOT NULL") == t ]]; then
  "${ps[@]}" -c 'CREATE DATABASE premium_mode_rehearsal TEMPLATE postgres'
  mode_ps=("${ps[@]}" -d premium_mode_rehearsal)
  "${mode_ps[@]}" -f tests/backend-launch/premium-review-reply-payment-mode-v1.sql >/dev/null
  "${mode_ps[@]}" -c 'UPDATE rmg_private.wa_listed_claim_control_v1 SET enabled=false WHERE singleton'
  "${mode_ps[@]}" -1 -f supabase/review-candidates/wa-verified-premium-claim-v1.sql
  "${mode_ps[@]}" -f tests/backend-launch/wa-verified-premium-claim-v1.sql >/dev/null
  "${mode_ps[@]}" -c 'UPDATE rmg_private.wa_listed_claim_control_v1 SET enabled=true WHERE singleton'
  "${mode_ps[@]}" -1 -f supabase/review-candidates/wa-verified-guide-photos-v1.sql
  "${mode_ps[@]}" -f tests/backend-launch/wa-verified-guide-photos-v1.sql >/dev/null
  # Race a real ownership transfer with two deliveries of the same live cancellation.
  "${mode_ps[@]}" -c "UPDATE public.guide_claims SET claimant_id='00000000-0000-0000-0000-000000000006'
    WHERE id='20000000-0000-0000-0000-000000000001'" &
  transfer_pid=$!
  for worker in 1 2; do
   "${mode_ps[@]}" >/dev/null <<'SQL' &
SET ROLE service_role;
SELECT public.rmg_reconcile_premium_subscription_v1(
  (public.rmg_premium_reconcile_version_v1(NULL,'sub_modeCollision',true)->>'bindingId')::uuid,
  'sub_modeCollision','cus_modeCollision','evt_modeCanceled',120,false,NULL,true,true,1);
SQL
   workers[$worker]=$!
  done
  wait "$transfer_pid"
  for pid in "${workers[@]}"; do wait "$pid"; done
  "${mode_ps[@]}" >/dev/null <<'SQL'
SELECT public.fixture_assert((SELECT count(*)=1 FROM rmg_private.premium_events_v1 WHERE event_id='evt_modeCanceled')
  AND (SELECT version=2 AND terminal AND revoked AND NOT active FROM rmg_private.premium_bindings_v1 WHERE subscription_id='sub_modeCollision' AND live_mode)
  AND (SELECT version=1 AND NOT terminal AND revoked FROM rmg_private.premium_bindings_v1 WHERE subscription_id='sub_modeCollision' AND NOT live_mode)
  AND public.rmg_public_premium_links_v1('OR','OG.0000001') IS NULL
  AND cardinality(public.rmg_sponsored_search_matches_v1(ARRAY['OG.0000001']))=0
  AND public.rmg_public_guide_review_replies_v1('OR','OG.0000001','OG.0000001',ARRAY['30000000-0000-0000-0000-000000000001'::uuid])->'items'='[]',
  'concurrent claim transfer and duplicate cancellation yield one live receipt and no public benefits');
SQL
 fi
 "${ps[@]}" -f supabase/review-candidates/premium-review-reply-payment-mode-v1.sql >/dev/null

 "${ps[@]}" <<'SQL'
UPDATE rmg_private.launch_control SET enabled=true WHERE singleton;
UPDATE rmg_private.premium_review_reply_control_v1 SET enabled=true WHERE singleton;
UPDATE rmg_private.premium_booking_control_v1 SET sponsored_search_enabled=true WHERE singleton;
SQL
 node tests/backend-launch/premium-handler-db-smoke.mjs "$work" "$pg_bin/psql"
fi
