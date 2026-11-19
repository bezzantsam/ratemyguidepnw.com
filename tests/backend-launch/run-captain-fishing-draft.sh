#!/bin/bash
set -euo pipefail
umask 077
cd "$(dirname "$0")/../.."
unset PGHOST PGHOSTADDR PGPORT PGDATABASE PGUSER PGPASSWORD PGSERVICE PGSERVICEFILE PGOPTIONS PGSSLMODE
# Use PostgreSQL 17 binaries from PATH and an empty local cluster.
[[ $(pg_config --version) == 'PostgreSQL 17.'* ]]
work=$(mktemp -d /tmp/rmg-captain-pg.XXXXXXXX)
port=54532
initdb -D "$work/data" -U qa --auth=trust --no-locale --encoding=UTF8 > "$work/init.log" 2>&1
pg_ctl -D "$work/data" -l "$work/postgres.log" -o "-c listen_addresses='' -c unix_socket_directories='$work' -p $port" -w start >/dev/null
cleanup() {
 if [[ -n ${app:-} ]]; then kill "$app" 2>/dev/null || true; wait "$app" 2>/dev/null || true; fi
 if [[ -n ${fixture:-} ]]; then kill "$fixture" 2>/dev/null || true; wait "$fixture" 2>/dev/null || true; fi
 pg_ctl -D "$work/data" -m fast -w stop >/dev/null
 rm -rf -- "$work"
}
trap cleanup EXIT
ps=(psql -X -v ON_ERROR_STOP=1 -q -h "$work" -p "$port" -U qa -d postgres)
python3 tests/backend-launch/reconstruct.py > "$work/schema.sql"
"${ps[@]}" -f "$work/schema.sql" -f tests/backend-launch/fixtures.sql
"${ps[@]}" <<'SQL'
ALTER TABLE auth.users ADD COLUMN email_confirmed_at timestamptz DEFAULT now(), ADD COLUMN is_anonymous boolean NOT NULL DEFAULT false, ADD COLUMN deleted_at timestamptz;
CREATE TABLE public.review_flags(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), review_id uuid NOT NULL REFERENCES public.reviews(id), reporter_id uuid NOT NULL REFERENCES auth.users(id), reason text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(review_id,reporter_id));
ALTER TABLE public.review_flags ENABLE ROW LEVEL SECURITY;
GRANT ALL ON public.review_flags TO anon, authenticated;
SQL
"${ps[@]}" -1 -f supabase/review-candidates/final-launch-migration-body.sql -f supabase/review-candidates/09-oregon-reviews-split-v1.sql -f supabase/review-candidates/10-captain-fishing-draft-v1.sql
"${ps[@]}" -f tests/backend-launch/captain-fishing-draft.sql

[[ -n ${BROWSER_EXECUTABLE:-} ]] || exit 0
"${ps[@]}" <<'SQL'
UPDATE rmg_private.launch_control SET enabled=true;
UPDATE rmg_private.claim_control_v1 SET enabled=true;
INSERT INTO rmg_private.guide_identity_map(jurisdiction,source_id,guide_id,reviewed_at,review_reference)
 VALUES('OR','OG.0002254','10000000-0000-0000-0000-000000000001',now(),'local browser fixture');
SQL
python3 tests/backend-launch/captain-fishing-loopback.py "$work" "$work/rpc-port" >"$work/rpc.log" 2>&1 &
fixture=$!
for i in {1..100}; do [[ -s $work/rpc-port ]] && break; sleep 0.05; done
export TEST_API_URL="http://127.0.0.1:$(cat "$work/rpc-port")"
app_port=$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1])')
export TEST_BASE_URL="http://127.0.0.1:$app_port"
# Next writes dev types and caches. Keep them out of the source worktree.
mkdir "$work/app"
cp -R app components data lib public package.json next.config.ts next-env.d.ts tsconfig.json "$work/app/"
ln -s "$(cd node_modules && pwd -P)" "$work/app/node_modules"
env -i PATH="$PATH" HOME="$work" CI=true NEXT_TELEMETRY_DISABLED=1 \
 NEXT_PUBLIC_SUPABASE_URL="$TEST_API_URL" NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=local-test-key \
 NEXT_PUBLIC_RMG_LAUNCH_ENABLED=true NEXT_PUBLIC_RMG_CLAIMS_ENABLED=true RMG_LAUNCH_ENABLED=true RMG_CLAIMS_ENABLED=true \
 node node_modules/next/dist/bin/next dev "$work/app" -H 127.0.0.1 -p "$app_port" >"$work/next.log" 2>&1 &
app=$!
for i in {1..100}; do
 if curl -fsS --max-time 5 "$TEST_BASE_URL/guides/og-0002254" >/dev/null 2>&1; then break; fi
 if ! kill -0 "$app" 2>/dev/null; then cat "$work/next.log"; exit 1; fi
 sleep 0.2
done
if ! node --test tests/captain-fishing-browser.test.mjs; then
 cat "$work/next.log" "$work/rpc.log" >&2
 exit 1
fi
"${ps[@]}" -c "SELECT public.fixture_assert((SELECT method_ids @> ARRAY['trolling','mooching'] AND gear_ids=ARRAY['electric-pot-pullers'] AND revision=1 FROM rmg_private.captain_fishing_drafts_v1),'browser choices persisted in the approved claim private draft')"
