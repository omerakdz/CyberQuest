-- Race Rush: 30 players per room, polling-friendly room state, heartbeats,
-- fair finishing, idempotent host actions and automatic cleanup of stuck rooms.
--
-- Why polling instead of postgres_changes + presence for players:
-- Supabase Free allows 100 Realtime messages/s (every delivered message counts)
-- and 20 presence messages/s. With 30 players, every score update fanned out to
-- 30 subscribers (plus presence joins) exceeds that and Realtime disconnects
-- clients. One compact RPC per client per second is far cheaper and keeps
-- working when Realtime is unavailable. Realtime is still used for race_rooms
-- (start/close/finish) so that state changes arrive instantly.

-- ---------------------------------------------------------------- schema ---

alter table public.race_rooms drop constraint if exists race_rooms_max_players_check;
alter table public.race_rooms alter column max_players set default 30;
alter table public.race_rooms add constraint race_rooms_max_players_check check (max_players between 2 and 30);
update public.race_rooms set max_players = 30 where status in ('waiting', 'finished');

alter table public.race_rooms add column if not exists finish_round integer check (finish_round between 1 and 20);
alter table public.race_rooms add column if not exists results_recorded boolean not null default false;
alter table public.race_rooms add column if not exists updated_at timestamptz not null default now();

alter table public.race_room_players add column if not exists last_seen_at timestamptz not null default now();

-- Room codes only need to be unique among rooms that are still open, so closed
-- rooms no longer use up the 9000 possible codes.
alter table public.race_rooms drop constraint if exists race_rooms_code_key;
create unique index if not exists race_rooms_open_code_idx on public.race_rooms (code) where status <> 'closed';
create index if not exists race_rooms_code_idx on public.race_rooms (code, created_at desc);
create index if not exists race_rooms_host_idx on public.race_rooms (host_id) where status <> 'closed';
create index if not exists race_room_players_user_idx on public.race_room_players (user_id);

-- Players are now synchronised by get_race_room_state; Realtime only needs rooms.
do $$
begin
  if exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'race_room_players'
  ) then
    alter publication supabase_realtime drop table public.race_room_players;
  end if;
end;
$$;

-- --------------------------------------------------------------- helpers ---

-- Seconds since round 1 started (negative during the countdown).
create or replace function public._race_elapsed(p_started_at timestamptz)
returns numeric
language sql
volatile
set search_path = public, pg_temp
as $$
  select extract(epoch from (clock_timestamp() - p_started_at - interval '3 seconds'));
$$;
revoke all on function public._race_elapsed(timestamptz) from public, anon, authenticated;

-- Gives a player a name that nobody else in the room uses ("Nova", "Nova 2", ...).
create or replace function public._race_unique_name(p_room_id uuid, p_name text, p_user_id uuid)
returns text
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_base text := left(regexp_replace(btrim(p_name), '\s+', ' ', 'g'), 24);
  v_candidate text := v_base;
  v_n integer := 1;
begin
  while exists (
    select 1 from public.race_room_players
    where room_id = p_room_id and user_id <> p_user_id and lower(name) = lower(v_candidate)
  ) loop
    v_n := v_n + 1;
    v_candidate := left(v_base, 24 - char_length(' ' || v_n)) || ' ' || v_n;
  end loop;
  return v_candidate;
end;
$$;
revoke all on function public._race_unique_name(uuid, text, uuid) from public, anon, authenticated;

-- Closes or removes rooms nobody uses any more. Called opportunistically.
create or replace function public._race_cleanup()
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  delete from public.race_rooms where created_at < now() - interval '2 days';
  update public.race_rooms r
  set status = 'closed', updated_at = now()
  where r.status <> 'closed'
    and r.created_at < now() - interval '30 minutes'
    and not exists (
      select 1 from public.race_room_players p
      where p.room_id = r.id and p.last_seen_at > now() - interval '30 minutes'
    );
end;
$$;
revoke all on function public._race_cleanup() from public, anon, authenticated;

-- ---------------------------------------------------------- create / join ---

create or replace function public.create_race_room(p_name text, p_mode text)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_room_id uuid;
  v_code text;
  v_name text := btrim(p_name);
begin
  if auth.uid() is null then raise exception 'AUTHENTICATION_REQUIRED'; end if;
  if v_name is null or char_length(v_name) not between 1 and 24 then raise exception 'INVALID_PLAYER_NAME'; end if;
  if p_mode is null or p_mode not in ('class', 'play') then raise exception 'INVALID_ROOM_MODE'; end if;

  perform public._race_cleanup();

  -- A host only runs one lobby at a time; older open lobbies of this host close.
  update public.race_rooms set status = 'closed', updated_at = now()
  where host_id = auth.uid() and status in ('waiting', 'finished');

  for attempt in 1..30 loop
    v_code := 'CQ-' || lpad((floor(random() * 9000) + 1000)::integer::text, 4, '0');
    insert into public.race_rooms (code, host_id, host_name, mode, max_players)
    values (v_code, auth.uid(), v_name, p_mode, 30)
    on conflict (code) where status <> 'closed' do nothing
    returning id into v_room_id;
    exit when v_room_id is not null;
  end loop;

  if v_room_id is null then raise exception 'ROOM_CODE_GENERATION_FAILED'; end if;

  insert into public.race_room_players (room_id, user_id, name, role, is_playing)
  values (v_room_id, auth.uid(), v_name, 'host', p_mode = 'play');
  return v_room_id;
end;
$$;

create or replace function public.join_race_room(p_code text, p_name text)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_room public.race_rooms%rowtype;
  v_name text := btrim(p_name);
begin
  if auth.uid() is null then raise exception 'AUTHENTICATION_REQUIRED'; end if;
  if v_name is null or char_length(v_name) not between 1 and 24 then raise exception 'INVALID_PLAYER_NAME'; end if;

  select * into v_room
  from public.race_rooms
  where code = upper(btrim(p_code)) and status <> 'closed'
  order by created_at desc
  limit 1
  for update;
  if not found then
    if exists (select 1 from public.race_rooms where code = upper(btrim(p_code))) then
      raise exception 'ROOM_CLOSED';
    end if;
    raise exception 'ROOM_NOT_FOUND';
  end if;

  -- Rejoining (refresh, lost connection, second tab) never creates a duplicate.
  if exists (
    select 1 from public.race_room_players
    where room_id = v_room.id and user_id = auth.uid()
  ) then
    update public.race_room_players set last_seen_at = now()
    where room_id = v_room.id and user_id = auth.uid();
    return v_room.id;
  end if;

  if v_room.status <> 'waiting' then raise exception 'ROOM_ALREADY_STARTED'; end if;
  if (select count(*) from public.race_room_players
      where room_id = v_room.id and is_playing) >= v_room.max_players then
    raise exception 'ROOM_FULL';
  end if;

  insert into public.race_room_players (room_id, user_id, name, role, is_playing)
  values (v_room.id, auth.uid(), public._race_unique_name(v_room.id, v_name, auth.uid()), 'player', true);
  update public.race_rooms set updated_at = now() where id = v_room.id;
  return v_room.id;
end;
$$;

-- ------------------------------------------------------------ race flow ---

create or replace function public.start_race_room(p_room_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_room public.race_rooms%rowtype;
begin
  select * into v_room from public.race_rooms where id = p_room_id for update;
  if not found then raise exception 'ROOM_NOT_FOUND'; end if;
  if v_room.host_id <> auth.uid() then raise exception 'HOST_ONLY'; end if;
  -- A double click or a second tab must not show an error.
  if v_room.status = 'running' then return; end if;
  if v_room.status <> 'waiting' then raise exception 'ROOM_NOT_WAITING'; end if;
  if (select count(*) from public.race_room_players
      where room_id = p_room_id and is_playing and last_seen_at > now() - interval '30 seconds') < 2 then
    raise exception 'NEED_TWO_PLAYERS';
  end if;

  -- started_at lies 2 s in the future: every client gets a 5 s countdown, also
  -- the ones that only learn about the start on their next poll.
  update public.race_rooms
  set status = 'running', current_round = 1, finish_round = null, results_recorded = false,
      started_at = clock_timestamp() + interval '2 seconds', updated_at = now()
  where id = p_room_id;
end;
$$;

create or replace function public.submit_race_answer(p_room_id uuid, p_round integer, p_answer text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_room public.race_rooms%rowtype;
  v_player public.race_room_players%rowtype;
  v_round integer;
  v_elapsed numeric;
  v_answered_at timestamptz;
  v_place integer;
  v_points integer;
  v_streak integer;
  v_correct integer;
  v_finished boolean := false;
  v_word text;
  v_words text[] := array[
    'cyber', 'pixel', 'veiligheid', 'toetsenbord', 'internet',
    'kampioen', 'precisie', 'avontuur', 'samenwerken', 'doorzetten'
  ];
begin
  select * into v_room from public.race_rooms where id = p_room_id for update;
  if not found then raise exception 'ROOM_NOT_FOUND'; end if;
  if v_room.status <> 'running' then raise exception 'ROOM_NOT_RUNNING'; end if;
  select * into v_player from public.race_room_players
  where room_id = p_room_id and user_id = auth.uid() and is_playing;
  if not found then raise exception 'PLAYER_NOT_IN_GAME'; end if;
  if v_player.finished_at is not null then raise exception 'PLAYER_ALREADY_FINISHED'; end if;

  v_elapsed := public._race_elapsed(v_room.started_at);
  if v_elapsed < 0 then raise exception 'ROUND_NOT_STARTED'; end if;
  v_round := floor(v_elapsed / 11.3)::integer + 1;
  if v_round > 20 or (v_room.finish_round is not null and v_round > v_room.finish_round) then
    raise exception 'GAME_FINISHED';
  end if;
  if p_round is null or p_round <> v_round then raise exception 'ROUND_OUT_OF_SYNC'; end if;
  if mod(v_elapsed, 11.3) >= 10 then raise exception 'ROUND_TIME_EXPIRED'; end if;

  update public.race_room_players set last_seen_at = now()
  where room_id = p_room_id and user_id = auth.uid();

  v_word := v_words[((v_round - 1) % array_length(v_words, 1)) + 1];
  if p_answer is null or lower(btrim(p_answer)) <> v_word then
    return jsonb_build_object('correct', false, 'points', 0);
  end if;

  insert into public.race_room_answers (room_id, user_id, round, points)
  values (p_room_id, auth.uid(), v_round, 0)
  on conflict (room_id, user_id, round) do nothing
  returning answered_at into v_answered_at;
  if v_answered_at is null then raise exception 'ANSWER_ALREADY_SCORED'; end if;

  select count(*)::integer + 1 into v_place
  from public.race_room_answers
  where room_id = p_room_id and round = v_round and
    (answered_at, user_id) < (v_answered_at, auth.uid());
  v_points := case v_place when 1 then 100 when 2 then 80 when 3 then 60 when 4 then 40 else 20 end;

  update public.race_room_answers set points = v_points
  where room_id = p_room_id and user_id = auth.uid() and round = v_round;
  update public.race_room_players
  set score = score + v_points,
      streak = case
        when v_round = 1 or exists (
          select 1 from public.race_room_answers previous
          where previous.room_id = p_room_id
            and previous.user_id = auth.uid()
            and previous.round = v_round - 1
        ) then streak + 1
        else 1
      end,
      correct = correct + 1
  where room_id = p_room_id and user_id = auth.uid()
  returning streak, correct into v_streak, v_correct;

  -- Crossing the line no longer ends the race for everyone immediately:
  -- players who are still typing in the same round can finish too.
  if v_correct >= v_room.finish_words then
    v_finished := true;
    update public.race_room_players set finished_at = clock_timestamp()
    where room_id = p_room_id and user_id = auth.uid();
    if v_room.finish_round is null then
      update public.race_rooms set finish_round = v_round, updated_at = now() where id = p_room_id;
    end if;
  end if;

  return jsonb_build_object('correct', true, 'points', v_points, 'place', v_place, 'streak', v_streak, 'finished', v_finished);
end;
$$;

-- Placeholder; the accounts migration replaces it to store results per account.
create or replace function public._race_record_results(p_room_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  update public.race_rooms set results_recorded = true where id = p_room_id;
end;
$$;
revoke all on function public._race_record_results(uuid) from public, anon, authenticated;

-- Advances the round counter and finishes the race when it is over. Safe to call
-- by anyone, any number of times; it only locks when something has to change.
create or replace function public._race_tick(p_room_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_room public.race_rooms%rowtype;
  v_elapsed numeric;
  v_round integer;
  v_done boolean;
begin
  select * into v_room from public.race_rooms where id = p_room_id;
  if not found or v_room.status <> 'running' then return; end if;
  v_elapsed := public._race_elapsed(v_room.started_at);
  v_done := v_elapsed >= 20 * 11.3
    or (v_room.finish_round is not null and v_elapsed >= (v_room.finish_round - 1) * 11.3 + 10);
  v_round := least(20, greatest(1, floor(greatest(v_elapsed, 0) / 11.3)::integer + 1));
  if not v_done and v_round <= v_room.current_round then return; end if;

  select * into v_room from public.race_rooms where id = p_room_id for update;
  if v_room.status <> 'running' then return; end if;
  if v_done then
    update public.race_rooms
    set status = 'finished', current_round = greatest(current_round, coalesce(finish_round, 20)), updated_at = now()
    where id = p_room_id;
    perform public._race_record_results(p_room_id);
  else
    update public.race_rooms set current_round = v_round, updated_at = now()
    where id = p_room_id and current_round < v_round;
  end if;
end;
$$;
revoke all on function public._race_tick(uuid) from public, anon, authenticated;

create or replace function public.advance_race_room(p_room_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not public.is_race_room_member(p_room_id) then raise exception 'PLAYER_NOT_IN_ROOM'; end if;
  perform public._race_tick(p_room_id);
end;
$$;

-- One call returns everything a client needs. With p_known equal to the
-- previous version it returns only {unchanged: true}, which saves bandwidth.
create or replace function public.get_race_room_state(p_room_id uuid, p_known text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_room public.race_rooms%rowtype;
  v_host_seen timestamptz;
  v_body jsonb;
  v_version text;
begin
  if auth.uid() is null then raise exception 'AUTHENTICATION_REQUIRED'; end if;
  select * into v_room from public.race_rooms where id = p_room_id;
  if not found then raise exception 'ROOM_NOT_FOUND'; end if;
  if not exists (
    select 1 from public.race_room_players where room_id = p_room_id and user_id = auth.uid()
  ) then
    raise exception 'PLAYER_NOT_IN_ROOM';
  end if;

  -- Heartbeat, written at most every 4 seconds per player.
  update public.race_room_players set last_seen_at = now()
  where room_id = p_room_id and user_id = auth.uid() and last_seen_at < now() - interval '4 seconds';

  if v_room.status = 'running' then
    perform public._race_tick(p_room_id);
    select * into v_room from public.race_rooms where id = p_room_id;
  elsif v_room.status in ('waiting', 'finished') and v_room.host_id <> auth.uid() then
    -- A host who disappeared for 3 minutes would otherwise leave a lobby stuck forever.
    select last_seen_at into v_host_seen from public.race_room_players
    where room_id = p_room_id and user_id = v_room.host_id;
    if v_host_seen is null or v_host_seen < now() - interval '3 minutes' then
      update public.race_rooms set status = 'closed', updated_at = now()
      where id = p_room_id and status in ('waiting', 'finished');
      v_room.status := 'closed';
    end if;
  end if;

  v_body := jsonb_build_object(
    'room', jsonb_build_object(
      'id', v_room.id, 'code', v_room.code, 'host_id', v_room.host_id, 'host_name', v_room.host_name,
      'mode', v_room.mode, 'status', v_room.status, 'current_round', v_room.current_round,
      'started_at', v_room.started_at, 'max_players', v_room.max_players,
      'finish_words', v_room.finish_words, 'finish_round', v_room.finish_round
    ),
    'players', coalesce((
      select jsonb_agg(jsonb_build_object(
        'room_id', p.room_id, 'user_id', p.user_id, 'name', p.name, 'role', p.role,
        'is_playing', p.is_playing, 'ready', p.ready, 'score', p.score, 'streak', p.streak,
        'correct', p.correct, 'finished_at', p.finished_at,
        'online', p.last_seen_at > now() - interval '15 seconds'
      ) order by p.created_at, p.user_id)
      from public.race_room_players p where p.room_id = p_room_id
    ), '[]'::jsonb)
  );
  v_version := md5(v_body::text);

  if p_known is not null and p_known = v_version then
    return jsonb_build_object('unchanged', true, 'version', v_version, 'server_now', clock_timestamp());
  end if;
  return v_body || jsonb_build_object('unchanged', false, 'version', v_version, 'server_now', clock_timestamp());
end;
$$;

create or replace function public.set_race_room_ready(p_room_id uuid, p_ready boolean)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  update public.race_room_players
  set ready = coalesce(p_ready, true), last_seen_at = now()
  where room_id = p_room_id and user_id = auth.uid() and is_playing;
  if not found then raise exception 'PLAYER_NOT_FOUND'; end if;
end;
$$;

create or replace function public.reset_race_room(p_room_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_room public.race_rooms%rowtype;
begin
  select * into v_room from public.race_rooms where id = p_room_id for update;
  if not found then raise exception 'ROOM_NOT_FOUND'; end if;
  if v_room.host_id <> auth.uid() then raise exception 'HOST_ONLY'; end if;
  if v_room.status = 'waiting' then return; end if;
  if v_room.status <> 'finished' then raise exception 'ROOM_NOT_FINISHED'; end if;

  delete from public.race_room_answers where room_id = p_room_id;
  update public.race_room_players
  set score = 0, streak = 0, correct = 0, finished_at = null, ready = true
  where room_id = p_room_id;
  update public.race_rooms
  set status = 'waiting', current_round = 1, started_at = null, finish_round = null,
      results_recorded = false, updated_at = now()
  where id = p_room_id;
end;
$$;

create or replace function public.leave_race_room(p_room_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_room public.race_rooms%rowtype;
begin
  select * into v_room from public.race_rooms where id = p_room_id for update;
  if not found then return; end if;

  if v_room.host_id = auth.uid() then
    update public.race_rooms set status = 'closed', updated_at = now() where id = p_room_id;
  else
    delete from public.race_room_players
    where room_id = p_room_id and user_id = auth.uid();
    update public.race_rooms set updated_at = now() where id = p_room_id;
  end if;
end;
$$;

create or replace function public.close_race_room(p_room_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  update public.race_rooms set status = 'closed', updated_at = now()
  where id = p_room_id and host_id = auth.uid();
  if not found then raise exception 'HOST_ONLY'; end if;
end;
$$;

create or replace function public.kick_race_room_player(p_room_id uuid, p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_room public.race_rooms%rowtype;
begin
  select * into v_room from public.race_rooms where id = p_room_id for update;
  if not found then raise exception 'ROOM_NOT_FOUND'; end if;
  if v_room.host_id <> auth.uid() then raise exception 'HOST_ONLY'; end if;
  if v_room.status not in ('waiting', 'finished') then raise exception 'ROOM_NOT_WAITING'; end if;
  if p_user_id = v_room.host_id then raise exception 'CANNOT_KICK_HOST'; end if;

  delete from public.race_room_players where room_id = p_room_id and user_id = p_user_id;
  -- Two hosts' tabs kicking the same player: the second click is not an error.
  update public.race_rooms set updated_at = now() where id = p_room_id;
end;
$$;

revoke all on function public.get_race_room_state(uuid, text) from public, anon;
grant execute on function public.get_race_room_state(uuid, text) to authenticated;
revoke all on function public.create_race_room(text, text) from public, anon;
revoke all on function public.join_race_room(text, text) from public, anon;
revoke all on function public.start_race_room(uuid) from public, anon;
revoke all on function public.submit_race_answer(uuid, integer, text) from public, anon;
revoke all on function public.advance_race_room(uuid) from public, anon;
revoke all on function public.set_race_room_ready(uuid, boolean) from public, anon;
revoke all on function public.reset_race_room(uuid) from public, anon;
revoke all on function public.leave_race_room(uuid) from public, anon;
revoke all on function public.close_race_room(uuid) from public, anon;
revoke all on function public.kick_race_room_player(uuid, uuid) from public, anon;
grant execute on function public.create_race_room(text, text) to authenticated;
grant execute on function public.join_race_room(text, text) to authenticated;
grant execute on function public.start_race_room(uuid) to authenticated;
grant execute on function public.submit_race_answer(uuid, integer, text) to authenticated;
grant execute on function public.advance_race_room(uuid) to authenticated;
grant execute on function public.set_race_room_ready(uuid, boolean) to authenticated;
grant execute on function public.reset_race_room(uuid) to authenticated;
grant execute on function public.leave_race_room(uuid) to authenticated;
grant execute on function public.close_race_room(uuid) to authenticated;
grant execute on function public.kick_race_room_player(uuid, uuid) to authenticated;
