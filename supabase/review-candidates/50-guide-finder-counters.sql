-- =============================================================================
-- REVIEW CANDIDATE. NOT APPLIED ANYWHERE. DO NOT RUN WITHOUT REVIEW.
--
-- Guide Finder rate-limit and budget counters (lib/guide-finder/rate-limit-supabase.ts).
-- One table, one function. Written 2026-12-06. It has not been run against any
-- database, including a local one. This file is deliberately NOT under
-- supabase/migrations/, so no migration tool will pick it up.
--
-- What it stores: a counter name and a number. Names are
--   gf:m:<ip hash>:<minute>   requests per IP per minute; written only when the assistant could answer   (expires after 2 minutes)
--   gf:d:<ip hash>            assistant requests per IP per day                                           (expires after 2 days)
--   gf:g:<utc day>            assistant requests per day                                                  (expires after 2 days)
--   gf:usd:<utc day>          estimated model spend per day, reservations included                        (expires after 2 days)
--   gf:usdm:<utc month>       estimated model spend per month, reservations included                      (expires after 40 days)
--   gf:esc:<utc day>          requests that used the escalation model                                     (expires after 2 days)
--   gf:unk:<utc day>          spend held for calls the provider accepted and then lost without usage      (expires after 2 days)
-- <ip hash> is 32 hex characters of SHA-256 over (secret salt | UTC day | IP).
-- No IP address, question, answer or listing is stored.
--
-- What to check before running it:
--   1. The table and function names do not collide with anything in the project.
--   2. Row level security is ON with NO policies: only the service role (which
--      bypasses RLS) can read or write the table.
--   3. EXECUTE on the function is revoked from PUBLIC, anon and authenticated.
--      If a visitor could call it they could exhaust or reset the budget.
--   4. The app calls it with the service-role key from the server only
--      (SUPABASE_SERVICE_ROLE_KEY is never sent to the browser).
--
-- To remove it again: see the "Rollback" block at the end.
-- =============================================================================

create table if not exists public.guide_finder_counters (
  key        text        primary key,
  value      numeric     not null,
  expires_at timestamptz not null
);

comment on table public.guide_finder_counters is
  'Guide Finder fixed-window counters (rate limits and estimated daily spend). No personal data: keys hold a salted, daily-rotating hash, never an IP.';

alter table public.guide_finder_counters enable row level security;
-- No policies on purpose: anon and authenticated get nothing; the service role bypasses RLS.
revoke all on table public.guide_finder_counters from public, anon, authenticated;

-- Atomically add p_amount to a counter and return the new total.
-- A row whose window has expired is restarted from p_amount instead of added to.
-- INSERT ... ON CONFLICT DO UPDATE takes a row lock, so concurrent callers
-- serialise per key and every caller sees a distinct, correct total.
create index if not exists guide_finder_counters_expires_at on public.guide_finder_counters (expires_at);

-- Housekeeping is built in: about 1 call in 100 also deletes up to 200 rows that expired more than an hour ago (oldest first, skipping locked rows),
-- so the table stays bounded without a scheduled job. Expired rows are harmless to correctness (they restart on next use).
create or replace function public.guide_finder_add(p_key text, p_amount numeric, p_ttl_seconds integer)
returns numeric
language plpgsql
volatile
security invoker
set search_path = public
as $$
declare
  total numeric;
begin
  insert into public.guide_finder_counters as c (key, value, expires_at)
  values (p_key, p_amount, now() + make_interval(secs => greatest(p_ttl_seconds, 1)))
  on conflict (key) do update
    set value      = case when c.expires_at <= now() then excluded.value      else c.value + excluded.value end,
        expires_at = case when c.expires_at <= now() then excluded.expires_at else c.expires_at             end
  returning value into total;
  if random() < 0.01 then
    delete from public.guide_finder_counters
    where key in (
      select key from public.guide_finder_counters
      where expires_at < now() - interval '1 hour'
      order by expires_at
      limit 200
      for update skip locked);
  end if;
  return total;
end;
$$;

revoke all on function public.guide_finder_add(text, numeric, integer) from public, anon, authenticated;
grant execute on function public.guide_finder_add(text, numeric, integer) to service_role;

-- Optional extra sweep (not required; the function above already cleans up as it is used). With pg_cron, nightly:
--   select cron.schedule('guide-finder-counters-sweep', '17 3 * * *', $$delete from public.guide_finder_counters where expires_at < now() - interval '1 day'$$);

-- Manual checks after applying (run in the SQL editor as the service role):
--   select public.guide_finder_add('gf:test', 1, 60);     -- 1
--   select public.guide_finder_add('gf:test', 2.5, 60);   -- 3.5
--   select public.guide_finder_add('gf:test', -3.5, 60);  -- 0
--   delete from public.guide_finder_counters where key = 'gf:test';
-- And as anon (must fail with "permission denied"):
--   set role anon; select public.guide_finder_add('gf:test', 1, 60); reset role;

-- Rollback:
--   drop function if exists public.guide_finder_add(text, numeric, integer);
--   drop table if exists public.guide_finder_counters;
