#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
foundation=$(cd "$(dirname "${1:?supply exact 01 claim SQL}")" && pwd)/$(basename "$1")
umask 077
work=$(mktemp -d "${TMPDIR:-/tmp}/rmg-guide-offerings.XXXXXXXX")
mkdir "$work/home"
cd "$work"
clean=(env -i "PATH=$PATH" "HOME=$work/home" "TMPDIR=$work" LC_ALL=C)
run() { "${clean[@]}" "$@"; }
[[ $(run pg_config --version) == 'PostgreSQL 17.'* ]]
run initdb -D "$work/data" --username=audit_owner --auth=trust --no-locale --encoding=UTF8 >"$work/init.log" 2>&1
run pg_ctl -D "$work/data" -l "$work/server.log" -o "-c listen_addresses='' -c unix_socket_directories='$work'" -w start >/dev/null
cleanup() {
  run pg_ctl -D "$work/data" -m fast -w stop >/dev/null
  cd /
  rm -r -- "$work"
}
trap cleanup EXIT
printf 'Disposable PostgreSQL fixture %s\n' "$work"
ps=("${clean[@]}" psql -X -q -v ON_ERROR_STOP=1 -h "$work" -U audit_owner -d postgres)
run python3 "$root/tests/backend-launch/reconstruct.py" >"$work/schema.sql"
"${ps[@]}" -f "$work/schema.sql" -f "$root/tests/backend-launch/fixtures.sql"
"${ps[@]}" <<'SQL'
ALTER TABLE auth.users ADD COLUMN email_confirmed_at timestamptz,
 ADD COLUMN is_anonymous boolean NOT NULL DEFAULT false, ADD COLUMN deleted_at timestamptz;
UPDATE auth.users SET email_confirmed_at=now();
CREATE TABLE public.review_flags(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), review_id uuid NOT NULL REFERENCES public.reviews(id),
 reporter_id uuid NOT NULL REFERENCES auth.users(id), reason text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(review_id,reporter_id));
ALTER TABLE public.review_flags ENABLE ROW LEVEL SECURITY;
GRANT ALL ON public.review_flags TO anon,authenticated;
SQL
candidate="$root/supabase/review-candidates"
[[ $(shasum -a 256 "$candidate/final-launch-migration-body.sql" | awk '{print $1}') == e76030edd1cfe5d9b61ef48cf8132a96536f01f13e3030016890ab549b076f78 ]]
[[ $(shasum -a 256 "$candidate/09-oregon-reviews-split-v1.sql" | awk '{print $1}') == 28ddf1ce024b0e2ac80e550e536fdfe37c0522e41aa0b0c245be7e0515f3f032 ]]
"${ps[@]}" -1 -f "$candidate/final-launch-migration-body.sql" -f "$candidate/09-oregon-reviews-split-v1.sql"
"${ps[@]}" -f "$root/tests/backend-launch/oregon-reviews-split-v1.sql" >/dev/null
printf 'Claim foundation SHA-256 '
shasum -a 256 "$foundation" | awk '{print $1}'
"${ps[@]}" -f "$foundation"
"${ps[@]}" -1 -f "$candidate/structured-guide-offerings-v1.sql"
"${ps[@]}" -v "disable_sql=$candidate/structured-guide-offerings-disable-v1.sql"  -f "$root/tests/backend-launch/structured-guide-offerings-v1.sql"
run python3 "$root/tests/backend-launch/structured-guide-offerings-race.py" "$work"
if [[ ${2:-} != --wa-catalog-review ]]; then
  run node "$root/tests/backend-launch/structured-guide-offerings-http.mjs" "$work"
fi

if [[ ${2:-} == --review-summaries || ${2:-} == --wa-review-summaries || ${2:-} == --wa-catalog-review ]]; then
  "${ps[@]}" -1 -f "$candidate/public-review-summaries-v1.sql"
  "${ps[@]}" -f "$root/tests/backend-launch/public-review-summaries-v1.sql"
fi

if [[ ${2:-} == --wa-review-summaries || ${2:-} == --wa-catalog-review ]]; then
  "${ps[@]}" -1 -f "$candidate/wa-review-pilot-v1.sql" -f "$candidate/wa-listed-review-identity-proof-v1.sql" \
    -f "$candidate/wa-listed-review-adapter-v1.sql" -f "$candidate/wa-listed-review-summaries-v1.sql"
  "${ps[@]}" -v "listed_pause=$candidate/wa-listed-review-identity-disable-v1.sql" \
    -v "readonly_fix=$candidate/wa-listed-review-summaries-readonly-v1.sql" \
    -f "$root/tests/backend-launch/wa-listed-review-summaries-v1.sql"
fi

if [[ ${2:-} == --wa-catalog-review ]]; then
  "${ps[@]}" -1 -f "$candidate/wa-catalog-review-targets-v1.sql"
  if [[ -n ${3:-} ]]; then
    "${ps[@]}" -v "catalog_rows=$3" -f "$root/tests/backend-launch/wa-catalog-review-manifest-v1.sql"
  fi
  "${ps[@]}" -v "catalog_pause=$candidate/wa-catalog-review-disable-v1.sql" \
    -f "$root/tests/backend-launch/wa-catalog-review-v1.sql"
  run python3 "$root/tests/backend-launch/wa-review-pilot-race.py" "$work" --catalog
  "${ps[@]}" -1 -f "$candidate/richer-review-ratings-v1.sql" \
    -f "$candidate/richer-review-survey-v1.sql" \
    -f "$candidate/review-moderator-own-submission-v1.sql"
  "${ps[@]}" -f "$root/tests/backend-launch/richer-review-ratings-v1.sql"
  "${ps[@]}" -f "$root/tests/backend-launch/review-moderator-own-submission-v1.sql"
fi

if [[ ${2:-} == --wa-catalog-review && ${4:-} == --account-saved-guides ]]; then
  "${ps[@]}" <<'SQL'
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS
 $$SELECT COALESCE(NULLIF(current_setting('request.jwt.claims',true),'')::jsonb,'{}')$$;
GRANT EXECUTE ON FUNCTION auth.jwt() TO anon,authenticated;
SQL
  "${ps[@]}" -f "$candidate/account-saved-guides-v1.sql" -f "$root/tests/backend-launch/account-saved-guides-v1.sql"
  run python3 "$root/tests/backend-launch/account-saved-guides-race.py" "$work"
  "${ps[@]}" -f "$candidate/account-saved-guides-disable-v1.sql" -f - <<'SQL'
SELECT public.fixture_assert((SELECT count(*) FROM rmg_private.account_saved_guides)=50
 AND NOT has_function_privilege('authenticated','public.rmg_account_saved_guides_v1(text,jsonb)','EXECUTE')
 AND NOT has_column_privilege('authenticated','rmg_private.account_saved_guides','source_id','SELECT'),
 'rollback revokes account API access and preserves saved rows');
SQL
fi

if [[ ${2:-} == --wa-catalog-review ]]; then
  "${ps[@]}" -1 \
    -f "$candidate/automatic-review-publication-v1.sql" -f "$candidate/optional-review-narrative-v1.sql" \
    -f "$candidate/stars-only-review-booking-v1.sql" -f "$candidate/instant-author-reviews-v1.sql" \
    -f "$candidate/instant-author-reviews-pr130-bridge-v1.sql" -f "$candidate/structured-guide-offerings-launch-gear-v1.sql" \
    -f "$candidate/review-trip-details-v2.sql" -f "$candidate/booking-trip-features-v1.sql" \
    -f "$candidate/review-booking-features-v1.sql" -f "$candidate/offerings-booking-features-v1.sql" \
    -f "$candidate/review-trip-discovery-v1.sql" -f "$candidate/captain-trip-discovery-v1.sql" \
    -f "$candidate/trip-discovery-shrimping-dory-v1.sql" -f "$candidate/review-trip-discovery-booking-isolation-v1.sql"
  if [[ ${4:-} != --captain-review-alerts ]]; then
    "${ps[@]}" -1 -f "$candidate/wa-listed-claims-v1.sql" -f "$candidate/wa-approved-offerings-batch-v1.sql"
  fi
  "${ps[@]}" -1 \
    -f "$candidate/trip-discovery-boat-electronics-v1.sql" -f "$candidate/trip-discovery-equipment-first-timers-v1.sql" \
    -f "$candidate/trip-discovery-captain-unavailable-gear-v1.sql" -f "$candidate/current-angler-gear-rule-v1.sql" \
    -f "$candidate/trip-equipment-freshness-v1.sql" -f "$candidate/captain-equipment-projection-v1.sql" \
    -f "$candidate/guide-offerings-owner-equipment-v1.sql" -f "$candidate/trip-discovery-captain-product-category-guard-v1.sql" \
    -f "$candidate/trip-discovery-captain-capability-overlap-v1.sql" -f "$candidate/captain-draft-equipment-omission-v1.sql" \
    -f "$candidate/captain-draft-beginner-omission-v1.sql" -f "$candidate/review-equipment-source-integrity-v1.sql"
  if [[ ${4:-} == --dock-talk ]]; then
    "${ps[@]}" -1 -f "$candidate/dock-talk-reviews-v1.sql"
    "${ps[@]}" -f "$root/tests/backend-launch/dock-talk-reviews-v1.sql"
    exit 0
  fi
  if [[ ${4:-} == --captain-review-alerts ]]; then
    # Rehearse the current Oregon installation and its later WA bridge in a clone of this database.
    "${ps[@]}" -c 'CREATE DATABASE alert_install_rehearsal TEMPLATE postgres'
    "${ps[@]}" -d alert_install_rehearsal -f "$root/tests/backend-launch/captain-review-alerts-install-v1.sql" \
      -v "alerts_sql=$candidate/captain-review-alerts-v1.sql" -v "claims_wa=$candidate/wa-listed-claims-v1.sql" \
      -v "alerts_wa=$candidate/captain-review-alerts-wa-claims-v1.sql"
    "${ps[@]}" -1 -f "$candidate/wa-listed-claims-v1.sql" -f "$candidate/wa-approved-offerings-batch-v1.sql"
  fi
  run node "$root/tests/backend-launch/structured-guide-offerings-http.mjs" "$work" "$2" "$candidate/wa-listed-claims-disable-v1.sql"
  if [[ ${4:-} == --captain-review-alerts ]]; then
    "${ps[@]}" -f "$root/tests/backend-launch/captain-review-alerts-v1.sql" \
      -v "alerts_sql=$candidate/captain-review-alerts-v1.sql"
    run node "$root/tests/backend-launch/review-alert-delivery-fixture.mjs" "$work"
  fi
fi
