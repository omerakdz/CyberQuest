-- CyberQuest accounts and permanent progress.
--
-- * Accounts are Supabase Auth users. Players only pick a username and a
--   password; the app maps the username to an internal e-mail address
--   (username@<domain>) that is never shown and never mailed.
-- * Every table has RLS: a player can only read their own rows. Nobody can
--   write to the tables directly; all writes go through the SECURITY DEFINER
--   functions below, which validate the values and calculate XP themselves.
-- * record_game_result is idempotent (client-generated event id), so a retry
--   after a network error never stores a result twice.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- tables ---

create table if not exists public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  username text not null check (username ~ '^[A-Za-z0-9_-]{3,20}$'),
  avatar text not null default 'robot' check (avatar ~ '^[a-z0-9-]{1,24}$'),
  xp integer not null default 0 check (xp >= 0),
  words_typed integer not null default 0 check (words_typed >= 0),
  streak_days integer not null default 0 check (streak_days >= 0),
  best_streak_days integer not null default 0 check (best_streak_days >= 0),
  last_played_on date,
  guest_imported_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists profiles_username_lower_idx on public.profiles (lower(username));

-- Which games exist and how many levels they have; used for validation.
create table if not exists public.game_catalog (
  game_id text primary key,
  kind text not null check (kind in ('levels', 'adventure', 'race', 'score')),
  max_level integer
);

insert into public.game_catalog (game_id, kind, max_level) values
  ('detective:phishing', 'levels', 5),
  ('detective:crime', 'levels', 3),
  ('detective:password', 'levels', 8),
  ('fact:news', 'levels', 3),
  ('fact:picture', 'levels', 3),
  ('fact:frenzy', 'levels', 3),
  ('lab:trainer', 'levels', 3),
  ('lab:human', 'levels', 3),
  ('lab:robot', 'levels', 3),
  ('footprint:tracker', 'levels', 3),
  ('footprint:privacy', 'levels', 3),
  ('footprint:viral', 'levels', 3),
  ('adventure', 'adventure', null),
  ('race-solo', 'race', null),
  ('race-online', 'race', null),
  ('practice', 'score', null),
  ('monsters', 'score', null)
on conflict (game_id) do update set kind = excluded.kind, max_level = excluded.max_level;

create table if not exists public.game_stats (
  user_id uuid not null references auth.users(id) on delete cascade,
  game_id text not null references public.game_catalog(game_id),
  plays integer not null default 0 check (plays >= 0),
  wins integer not null default 0 check (wins >= 0),
  losses integer not null default 0 check (losses >= 0),
  best_score integer not null default 0 check (best_score >= 0),
  total_score bigint not null default 0 check (total_score >= 0),
  best_wpm integer not null default 0 check (best_wpm >= 0),
  best_wave integer not null default 0 check (best_wave >= 0),
  best_place integer check (best_place >= 1),
  last_played_at timestamptz,
  primary key (user_id, game_id)
);

create table if not exists public.level_progress (
  user_id uuid not null references auth.users(id) on delete cascade,
  game_id text not null references public.game_catalog(game_id),
  level integer not null check (level >= 1),
  stars integer not null default 0 check (stars between 0 and 3),
  medal text check (medal in ('bronze', 'silver', 'gold')),
  best_time numeric(8, 2),
  best_accuracy integer check (best_accuracy between 0 and 100),
  completions integer not null default 1 check (completions >= 1),
  first_completed_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, game_id, level)
);

create table if not exists public.game_events (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  game_id text not null references public.game_catalog(game_id),
  result jsonb not null default '{}'::jsonb,
  won boolean,
  xp integer not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists game_events_user_idx on public.game_events (user_id, created_at desc);

create table if not exists public.achievements (
  user_id uuid not null references auth.users(id) on delete cascade,
  achievement_id text not null,
  unlocked_at timestamptz not null default now(),
  primary key (user_id, achievement_id)
);

-- ------------------------------------------------------------------- RLS ---

alter table public.profiles enable row level security;
alter table public.game_catalog enable row level security;
alter table public.game_stats enable row level security;
alter table public.level_progress enable row level security;
alter table public.game_events enable row level security;
alter table public.achievements enable row level security;

drop policy if exists "Players read their own profile" on public.profiles;
create policy "Players read their own profile" on public.profiles
  for select to authenticated using (user_id = auth.uid());
drop policy if exists "Everyone reads the game catalog" on public.game_catalog;
create policy "Everyone reads the game catalog" on public.game_catalog
  for select to authenticated using (true);
drop policy if exists "Players read their own stats" on public.game_stats;
create policy "Players read their own stats" on public.game_stats
  for select to authenticated using (user_id = auth.uid());
drop policy if exists "Players read their own levels" on public.level_progress;
create policy "Players read their own levels" on public.level_progress
  for select to authenticated using (user_id = auth.uid());
drop policy if exists "Players read their own events" on public.game_events;
create policy "Players read their own events" on public.game_events
  for select to authenticated using (user_id = auth.uid());
drop policy if exists "Players read their own achievements" on public.achievements;
create policy "Players read their own achievements" on public.achievements
  for select to authenticated using (user_id = auth.uid());

revoke all on public.profiles, public.game_catalog, public.game_stats, public.level_progress,
  public.game_events, public.achievements from anon, authenticated;
grant select on public.profiles, public.game_catalog, public.game_stats, public.level_progress,
  public.game_events, public.achievements to authenticated;

-- ------------------------------------------------------ account creation ---

-- Creates the profile in the same transaction as the auth user, so there is
-- never an account without a profile (or the other way around).
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_username text := btrim(coalesce(new.raw_user_meta_data ->> 'username', ''));
begin
  if coalesce(new.is_anonymous, false) or v_username = '' then
    return new;
  end if;
  if v_username !~ '^[A-Za-z0-9_-]{3,20}$' then
    raise exception 'INVALID_USERNAME';
  end if;
  insert into public.profiles (user_id, username) values (new.id, v_username);
  return new;
exception
  when unique_violation then raise exception 'USERNAME_TAKEN';
end;
$$;
revoke all on function public.handle_new_user() from public, anon, authenticated;

drop trigger if exists on_auth_user_created_profile on auth.users;
create trigger on_auth_user_created_profile
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ------------------------------------------------------------- helpers ---

create or replace function public.level_for_xp(p_xp integer)
returns integer
language sql
immutable
set search_path = public, pg_temp
as $$
  -- Level n needs 50 * n * (n - 1) XP: 0, 100, 300, 600, 1000, ...
  select greatest(1, floor((1 + sqrt(1 + 8 * greatest(p_xp, 0) / 100.0)) / 2)::integer);
$$;
grant execute on function public.level_for_xp(integer) to authenticated;

create or replace function public._int_field(p_result jsonb, p_key text, p_min numeric, p_max numeric)
returns integer
language plpgsql
immutable
set search_path = public, pg_temp
as $$
declare
  v_value numeric;
begin
  if p_result is null or jsonb_typeof(p_result -> p_key) <> 'number' then
    raise exception 'INVALID_RESULT: % ontbreekt', p_key;
  end if;
  v_value := (p_result ->> p_key)::numeric;
  if v_value < p_min or v_value > p_max or v_value <> trunc(v_value) then
    raise exception 'INVALID_RESULT: % buiten bereik', p_key;
  end if;
  return v_value::integer;
end;
$$;
revoke all on function public._int_field(jsonb, text, numeric, numeric) from public, anon, authenticated;

create or replace function public._num_field(p_result jsonb, p_key text, p_min numeric, p_max numeric)
returns numeric
language plpgsql
immutable
set search_path = public, pg_temp
as $$
declare
  v_value numeric;
begin
  if p_result is null or jsonb_typeof(p_result -> p_key) <> 'number' then
    raise exception 'INVALID_RESULT: % ontbreekt', p_key;
  end if;
  v_value := (p_result ->> p_key)::numeric;
  if v_value < p_min or v_value > p_max then raise exception 'INVALID_RESULT: % buiten bereik', p_key; end if;
  return v_value;
end;
$$;
revoke all on function public._num_field(jsonb, text, numeric, numeric) from public, anon, authenticated;

-- Updates XP, the daily streak and achievements. Returns the new achievements.
create or replace function public._apply_progress(p_user_id uuid, p_xp integer, p_words integer)
returns text[]
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_profile public.profiles%rowtype;
  v_today date := (now() at time zone 'Europe/Amsterdam')::date;
  v_streak integer;
  v_new text[] := '{}';
  v_id text;
  v_plays integer;
  v_wins integer;
  v_golds integer;
  v_wpm integer;
  v_wave integer;
  v_three_star integer;
  v_online_wins integer;
begin
  select * into v_profile from public.profiles where user_id = p_user_id for update;
  v_streak := case
    when v_profile.last_played_on = v_today then v_profile.streak_days
    when v_profile.last_played_on = v_today - 1 then v_profile.streak_days + 1
    else 1
  end;
  update public.profiles
  set xp = xp + greatest(p_xp, 0),
      words_typed = words_typed + greatest(p_words, 0),
      streak_days = v_streak,
      best_streak_days = greatest(best_streak_days, v_streak),
      last_played_on = v_today,
      updated_at = now()
  where user_id = p_user_id
  returning * into v_profile;

  select coalesce(sum(plays), 0), coalesce(sum(wins), 0), coalesce(max(best_wpm), 0), coalesce(max(best_wave), 0)
  into v_plays, v_wins, v_wpm, v_wave
  from public.game_stats where user_id = p_user_id;
  select count(*) filter (where medal = 'gold'), count(*) filter (where stars = 3)
  into v_golds, v_three_star
  from public.level_progress where user_id = p_user_id;
  select coalesce(max(wins), 0) into v_online_wins
  from public.game_stats where user_id = p_user_id and game_id = 'race-online';

  for v_id in
    select a from unnest(array[
      case when v_plays >= 1 then 'first-game' end,
      case when v_wins >= 1 then 'first-win' end,
      case when v_plays >= 10 then 'games-10' end,
      case when v_plays >= 50 then 'games-50' end,
      case when v_plays >= 200 then 'games-200' end,
      case when v_online_wins >= 1 then 'online-winner' end,
      case when v_online_wins >= 5 then 'online-champion' end,
      case when v_wpm >= 30 then 'wpm-30' end,
      case when v_wpm >= 50 then 'wpm-50' end,
      case when v_wave >= 10 then 'monster-wave-10' end,
      case when v_golds >= 10 then 'gold-10' end,
      case when v_three_star >= 10 then 'stars-10' end,
      case when v_profile.streak_days >= 3 then 'streak-3' end,
      case when v_profile.streak_days >= 7 then 'streak-7' end,
      case when public.level_for_xp(v_profile.xp) >= 5 then 'level-5' end,
      case when public.level_for_xp(v_profile.xp) >= 10 then 'level-10' end,
      case when v_profile.words_typed >= 500 then 'words-500' end
    ]) as a
    where a is not null
  loop
    insert into public.achievements (user_id, achievement_id) values (p_user_id, v_id)
    on conflict do nothing;
    if found then v_new := v_new || v_id; end if;
  end loop;
  return v_new;
end;
$$;
revoke all on function public._apply_progress(uuid, integer, integer) from public, anon, authenticated;

create or replace function public._bump_stats(
  p_user_id uuid, p_game_id text, p_won boolean, p_score integer, p_wpm integer, p_wave integer, p_place integer
)
returns void
language sql
security definer
set search_path = public, pg_temp
as $$
  insert into public.game_stats as s (user_id, game_id, plays, wins, losses, best_score, total_score, best_wpm, best_wave, best_place, last_played_at)
  values (p_user_id, p_game_id, 1,
    case when p_won is true then 1 else 0 end,
    case when p_won is false then 1 else 0 end,
    greatest(coalesce(p_score, 0), 0), greatest(coalesce(p_score, 0), 0),
    greatest(coalesce(p_wpm, 0), 0), greatest(coalesce(p_wave, 0), 0), p_place, now())
  on conflict (user_id, game_id) do update set
    plays = s.plays + 1,
    wins = s.wins + case when p_won is true then 1 else 0 end,
    losses = s.losses + case when p_won is false then 1 else 0 end,
    best_score = greatest(s.best_score, coalesce(p_score, 0)),
    total_score = s.total_score + greatest(coalesce(p_score, 0), 0),
    best_wpm = greatest(s.best_wpm, coalesce(p_wpm, 0)),
    best_wave = greatest(s.best_wave, coalesce(p_wave, 0)),
    best_place = case when p_place is null then s.best_place else least(coalesce(s.best_place, p_place), p_place) end,
    last_played_at = now();
$$;
revoke all on function public._bump_stats(uuid, text, boolean, integer, integer, integer, integer) from public, anon, authenticated;

-- --------------------------------------------------------- record result ---

create or replace function public.record_game_result(p_event_id uuid, p_game_id text, p_result jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_game public.game_catalog%rowtype;
  v_existing public.game_events%rowtype;
  v_prev public.level_progress%rowtype;
  v_max_level integer;
  v_level integer;
  v_stars integer;
  v_medal text;
  v_time numeric;
  v_accuracy integer;
  v_chars integer;
  v_score integer;
  v_correct integer;
  v_place integer;
  v_wpm integer;
  v_wave integer;
  v_killed integer;
  v_won boolean;
  v_xp integer := 0;
  v_words integer := 0;
  v_improved boolean;
  v_new text[];
  v_profile public.profiles%rowtype;
begin
  if v_uid is null then raise exception 'AUTHENTICATION_REQUIRED'; end if;
  if p_event_id is null then raise exception 'INVALID_RESULT: event id ontbreekt'; end if;
  -- Serialises concurrent requests of one player (two tabs, a retry racing the original).
  select * into v_profile from public.profiles where user_id = v_uid for update;
  if not found then raise exception 'ACCOUNT_REQUIRED'; end if;

  select * into v_existing from public.game_events where id = p_event_id;
  if found then
    if v_existing.user_id <> v_uid then raise exception 'INVALID_RESULT: event id in gebruik'; end if;
    return jsonb_build_object('duplicate', true, 'xp_awarded', v_existing.xp, 'xp', v_profile.xp,
      'level', public.level_for_xp(v_profile.xp), 'achievements', '[]'::jsonb);
  end if;

  if (select count(*) from public.game_events where user_id = v_uid and created_at > now() - interval '1 minute') >= 40 then
    raise exception 'RATE_LIMITED';
  end if;

  select * into v_game from public.game_catalog where game_id = p_game_id;
  if not found then raise exception 'INVALID_RESULT: onbekende game'; end if;
  if p_game_id = 'race-online' then raise exception 'INVALID_RESULT: online races worden door de server opgeslagen'; end if;

  if v_game.kind = 'levels' then
    v_level := public._int_field(p_result, 'level', 1, v_game.max_level);
    v_stars := public._int_field(p_result, 'stars', 0, 3);
    select coalesce(max(level), 0) + 1 into v_max_level from public.level_progress where user_id = v_uid and game_id = p_game_id;
    if v_level > v_max_level then raise exception 'INVALID_RESULT: level is nog niet vrijgespeeld'; end if;
    select * into v_prev from public.level_progress where user_id = v_uid and game_id = p_game_id and level = v_level;
    v_improved := v_prev.user_id is null or v_stars > v_prev.stars;
    v_xp := case when v_improved then 50 + 25 * v_stars else 10 end;
    v_won := true;
    insert into public.level_progress as l (user_id, game_id, level, stars)
    values (v_uid, p_game_id, v_level, v_stars)
    on conflict (user_id, game_id, level) do update set
      stars = greatest(l.stars, excluded.stars), completions = l.completions + 1, updated_at = now();
    perform public._bump_stats(v_uid, p_game_id, v_won, v_stars, null, null, null);

  elsif v_game.kind = 'adventure' then
    v_level := public._int_field(p_result, 'level', 1, 100000);
    v_accuracy := public._int_field(p_result, 'accuracy', 80, 100);
    v_chars := public._int_field(p_result, 'chars', 5, 1000);
    v_time := public._num_field(p_result, 'time', 0, 3600);
    v_medal := p_result ->> 'medal';
    if v_medal is null or v_medal not in ('bronze', 'silver', 'gold') then raise exception 'INVALID_RESULT: medaille'; end if;
    -- Faster than ~240 words per minute is not humanly possible.
    if v_time < v_chars / 20.0 then raise exception 'INVALID_RESULT: te snel'; end if;
    select coalesce(max(level), 0) + 1 into v_max_level from public.level_progress where user_id = v_uid and game_id = p_game_id;
    if v_level > v_max_level then raise exception 'INVALID_RESULT: level is nog niet vrijgespeeld'; end if;
    select * into v_prev from public.level_progress where user_id = v_uid and game_id = p_game_id and level = v_level;
    v_improved := v_prev.user_id is null
      or array_position(array['bronze', 'silver', 'gold'], v_medal) > array_position(array['bronze', 'silver', 'gold'], v_prev.medal)
      or v_time < v_prev.best_time;
    v_xp := case when v_improved then case v_medal when 'gold' then 100 when 'silver' then 70 else 45 end else 10 end;
    v_won := true;
    v_words := greatest(1, round(v_chars / 5.0)::integer);
    v_wpm := least(250, round((v_chars / 5.0) / greatest(v_time / 60.0, 0.01))::integer);
    insert into public.level_progress as l (user_id, game_id, level, stars, medal, best_time, best_accuracy)
    values (v_uid, p_game_id, v_level, array_position(array['bronze', 'silver', 'gold'], v_medal), v_medal, v_time, v_accuracy)
    on conflict (user_id, game_id, level) do update set
      stars = greatest(l.stars, excluded.stars),
      medal = case when array_position(array['bronze', 'silver', 'gold'], excluded.medal) > coalesce(array_position(array['bronze', 'silver', 'gold'], l.medal), 0) then excluded.medal else l.medal end,
      best_time = least(l.best_time, excluded.best_time),
      best_accuracy = greatest(l.best_accuracy, excluded.best_accuracy),
      completions = l.completions + 1,
      updated_at = now();
    perform public._bump_stats(v_uid, p_game_id, v_won, v_level, v_wpm, null, null);

  elsif p_game_id = 'race-solo' then
    v_correct := public._int_field(p_result, 'correct', 0, 20);
    v_score := public._int_field(p_result, 'score', 0, 2000);
    v_place := public._int_field(p_result, 'place', 1, 4);
    if v_score > v_correct * 100 then raise exception 'INVALID_RESULT: score'; end if;
    v_won := v_place = 1;
    v_xp := 20 + v_correct * 5 + case when v_won then 50 else 0 end;
    v_words := v_correct;
    perform public._bump_stats(v_uid, p_game_id, v_won, v_score, null, null, v_place);

  elsif p_game_id = 'practice' then
    v_wpm := public._int_field(p_result, 'wpm', 0, 250);
    v_accuracy := public._int_field(p_result, 'accuracy', 0, 100);
    v_correct := public._int_field(p_result, 'correct', 0, 2000);
    v_xp := least(150, 10 + v_correct * 2);
    v_words := v_correct;
    perform public._bump_stats(v_uid, p_game_id, null, v_correct, v_wpm, null, null);

  elsif p_game_id = 'monsters' then
    v_wave := public._int_field(p_result, 'wave', 1, 1000);
    v_score := public._int_field(p_result, 'score', 0, 100000000);
    v_killed := public._int_field(p_result, 'killed', 0, 100000);
    v_wpm := public._int_field(p_result, 'wpm', 0, 250);
    v_xp := least(400, 10 + v_wave * 15 + v_killed);
    v_words := v_killed;
    perform public._bump_stats(v_uid, p_game_id, null, v_score, v_wpm, v_wave, null);

  else
    raise exception 'INVALID_RESULT: onbekende game';
  end if;

  insert into public.game_events (id, user_id, game_id, result, won, xp)
  values (p_event_id, v_uid, p_game_id, p_result, v_won, v_xp);

  v_new := public._apply_progress(v_uid, v_xp, v_words);
  select * into v_profile from public.profiles where user_id = v_uid;
  return jsonb_build_object('duplicate', false, 'xp_awarded', v_xp, 'xp', v_profile.xp,
    'level', public.level_for_xp(v_profile.xp), 'achievements', to_jsonb(v_new));
end;
$$;
revoke all on function public.record_game_result(uuid, text, jsonb) from public, anon;
grant execute on function public.record_game_result(uuid, text, jsonb) to authenticated;

-- Online races are scored by the server, so their results are stored by the
-- server too: players cannot submit (or fake) them.
create or replace function public._race_record_results(p_room_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_room public.race_rooms%rowtype;
  v_row record;
  v_won boolean;
  v_xp integer;
  v_event uuid;
begin
  select * into v_room from public.race_rooms where id = p_room_id for update;
  if not found or v_room.results_recorded then return; end if;
  update public.race_rooms set results_recorded = true where id = p_room_id;

  for v_row in
    select p.*, row_number() over (
      order by p.finished_at asc nulls last, p.correct desc, p.score desc, p.name
    ) as place,
    count(*) over () as total
    from public.race_room_players p
    where p.room_id = p_room_id and p.is_playing
  loop
    continue when not exists (select 1 from public.profiles where user_id = v_row.user_id);
    v_won := v_row.place = 1 and v_row.total > 1;
    v_xp := 30 + v_row.correct * 5 + case when v_row.place = 1 then 100 when v_row.place <= 3 then 50 else 0 end;
    -- Deterministic id: recording the same race twice is impossible.
    v_event := md5(p_room_id::text || coalesce(v_room.started_at::text, '') || v_row.user_id::text)::uuid;
    insert into public.game_events (id, user_id, game_id, result, won, xp)
    values (v_event, v_row.user_id, 'race-online', jsonb_build_object(
      'place', v_row.place, 'players', v_row.total, 'score', v_row.score,
      'correct', v_row.correct, 'room', v_room.code, 'finished', v_row.finished_at is not null), v_won, v_xp)
    on conflict (id) do nothing;
    if found then
      perform public._bump_stats(v_row.user_id, 'race-online', v_won, v_row.score, null, null, v_row.place::integer);
      perform public._apply_progress(v_row.user_id, v_xp, v_row.correct);
    end if;
  end loop;
end;
$$;
revoke all on function public._race_record_results(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------- read / edit ---

create or replace function public.get_my_progress()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_profile public.profiles%rowtype;
begin
  if v_uid is null then raise exception 'AUTHENTICATION_REQUIRED'; end if;
  select * into v_profile from public.profiles where user_id = v_uid;
  if not found then raise exception 'ACCOUNT_REQUIRED'; end if;
  return jsonb_build_object(
    'profile', jsonb_build_object(
      'username', v_profile.username, 'avatar', v_profile.avatar, 'xp', v_profile.xp,
      'level', public.level_for_xp(v_profile.xp), 'words_typed', v_profile.words_typed,
      'streak_days', case when v_profile.last_played_on >= (now() at time zone 'Europe/Amsterdam')::date - 1 then v_profile.streak_days else 0 end,
      'best_streak_days', v_profile.best_streak_days, 'created_at', v_profile.created_at,
      'guest_imported', v_profile.guest_imported_at is not null
    ),
    'stats', coalesce((select jsonb_agg(to_jsonb(s) - 'user_id') from public.game_stats s where s.user_id = v_uid), '[]'::jsonb),
    'levels', coalesce((select jsonb_agg(jsonb_build_object('game_id', l.game_id, 'level', l.level, 'stars', l.stars,
      'medal', l.medal, 'best_time', l.best_time, 'best_accuracy', l.best_accuracy))
      from public.level_progress l where l.user_id = v_uid), '[]'::jsonb),
    'achievements', coalesce((select jsonb_agg(jsonb_build_object('id', a.achievement_id, 'unlocked_at', a.unlocked_at) order by a.unlocked_at)
      from public.achievements a where a.user_id = v_uid), '[]'::jsonb),
    'recent', coalesce((select jsonb_agg(jsonb_build_object('game_id', e.game_id, 'won', e.won, 'xp', e.xp,
      'result', e.result, 'created_at', e.created_at) order by e.created_at desc)
      from (select * from public.game_events where user_id = v_uid order by created_at desc limit 15) e), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.get_my_progress() from public, anon;
grant execute on function public.get_my_progress() to authenticated;

create or replace function public.update_my_avatar(p_avatar text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_avatar is null or p_avatar !~ '^[a-z0-9-]{1,24}$' then raise exception 'INVALID_AVATAR'; end if;
  update public.profiles set avatar = p_avatar, updated_at = now() where user_id = auth.uid();
  if not found then raise exception 'ACCOUNT_REQUIRED'; end if;
end;
$$;
revoke all on function public.update_my_avatar(text) from public, anon;
grant execute on function public.update_my_avatar(text) to authenticated;

-- One-time import of the progress a player made as a guest on this device,
-- right after creating an account. Only level progress is imported (validated
-- per game); XP is recalculated by the server, not taken from the browser.
create or replace function public.import_guest_progress(p_levels jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_profile public.profiles%rowtype;
  v_item jsonb;
  v_game public.game_catalog%rowtype;
  v_level integer;
  v_stars integer;
  v_medal text;
  v_time numeric;
  v_count integer := 0;
  v_xp integer := 0;
begin
  if v_uid is null then raise exception 'AUTHENTICATION_REQUIRED'; end if;
  select * into v_profile from public.profiles where user_id = v_uid for update;
  if not found then raise exception 'ACCOUNT_REQUIRED'; end if;
  if v_profile.guest_imported_at is not null then raise exception 'ALREADY_IMPORTED'; end if;
  if p_levels is null or jsonb_typeof(p_levels) <> 'array' or jsonb_array_length(p_levels) > 400 then
    raise exception 'INVALID_RESULT: import';
  end if;

  for v_item in select * from jsonb_array_elements(p_levels) loop
    select * into v_game from public.game_catalog where game_id = v_item ->> 'game_id';
    continue when not found or v_game.kind not in ('levels', 'adventure');
    begin
      v_level := public._int_field(v_item, 'level', 1, coalesce(v_game.max_level, 1000));
      if v_game.kind = 'levels' then
        v_stars := public._int_field(v_item, 'stars', 0, 3);
        v_medal := null; v_time := null;
      else
        v_medal := v_item ->> 'medal';
        continue when v_medal is null or v_medal not in ('bronze', 'silver', 'gold');
        v_stars := array_position(array['bronze', 'silver', 'gold'], v_medal);
        v_time := public._num_field(v_item, 'time', 1, 3600);
      end if;
    exception when others then
      continue;
    end;
    insert into public.level_progress (user_id, game_id, level, stars, medal, best_time)
    values (v_uid, v_game.game_id, v_level, v_stars, v_medal, v_time)
    on conflict (user_id, game_id, level) do nothing;
    if found then
      v_count := v_count + 1;
      v_xp := v_xp + case when v_game.kind = 'levels' then 50 + 25 * v_stars
        else case v_medal when 'gold' then 100 when 'silver' then 70 else 45 end end;
    end if;
  end loop;

  update public.profiles set guest_imported_at = now(), xp = xp + v_xp, updated_at = now() where user_id = v_uid;
  return jsonb_build_object('imported', v_count, 'xp_awarded', v_xp);
end;
$$;
revoke all on function public.import_guest_progress(jsonb) from public, anon;
grant execute on function public.import_guest_progress(jsonb) to authenticated;
