-- Keep-alive ping for the free Supabase plan.
-- Free projects are paused after about 7 days without database activity.
-- The GitHub Actions workflow .github/workflows/supabase-keep-alive.yml calls
-- this function every day with the public anon key, so the database stays active.
-- It reads no data and changes nothing.

create or replace function public.keep_alive()
returns timestamptz
language sql
stable
security invoker
set search_path = ''
as $$
  select now();
$$;

revoke all on function public.keep_alive() from public;
grant execute on function public.keep_alive() to anon, authenticated;
