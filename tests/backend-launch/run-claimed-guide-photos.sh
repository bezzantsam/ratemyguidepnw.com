#!/usr/bin/env bash
# Only ephemeral PostgreSQL on a private local Unix socket; no connection strings or hosted clients.
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
umask 077
work=$(mktemp -d /tmp/ryg-guide-photo.XXXXXXXX)
trap 'pg_ctl -D "$work/data" -m fast -w stop >/dev/null 2>&1 || true; rm -r -- "$work"' EXIT
initdb -D "$work/data" --username=audit_owner --auth=trust --no-locale --encoding=UTF8 >"$work/init.log"
pg_ctl -D "$work/data" -l "$work/server.log" -o "-c listen_addresses='' -c unix_socket_directories='$work'" -w start >/dev/null
ps=(psql -X -q -v ON_ERROR_STOP=1 -h "$work" -U audit_owner -d postgres)
cd "$root"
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
 wa-listed-review-summaries-readonly-v1 wa-catalog-review-targets-v1 wa-listed-claims-v1 claimed-guide-photos-v1
do
 "${ps[@]}" -f "supabase/review-candidates/$candidate.sql" >/dev/null
done
"${ps[@]}" -f tests/backend-launch/claimed-guide-photos-v1.sql
