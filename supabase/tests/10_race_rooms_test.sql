\set ON_ERROR_STOP 1
set client_min_messages = warning;
create schema if not exists tst;
create or replace function tst.u(i int) returns uuid language sql as $$ select ('00000000-0000-0000-0000-' || lpad(i::text, 12, '0'))::uuid $$;
create or replace function tst.as_user(i int) returns void language sql as $$ select set_config('request.jwt.claim.sub', tst.u(i)::text, false) $$;
create or replace function tst.expect_error(sql text, code text) returns text language plpgsql as $$
begin
  execute sql;
  raise exception 'EXPECTED ERROR % BUT SUCCEEDED: %', code, sql;
exception when others then
  if position(code in sqlerrm) = 0 then raise exception 'WRONG ERROR for %: got "%" expected %', sql, sqlerrm, code; end if;
  return 'ok: ' || code;
end $$;
grant usage on schema tst to authenticated;
grant execute on all functions in schema tst to authenticated;
grant usage on schema tst to anon;
grant execute on all functions in schema tst to anon;

insert into auth.users (id, email, raw_user_meta_data, is_anonymous)
select tst.u(i), case when i <= 20 then 'speler' || i || '@x.app' end,
  case when i <= 20 then jsonb_build_object('username', 'Speler' || i) else '{}' end, i > 20
from generate_series(0, 32) i;
select count(*) as profiles_created_expect_21 from profiles;
select tst.expect_error($q$insert into auth.users (email, raw_user_meta_data) values ('dup@x.app', '{"username":"SPELER1"}')$q$, 'USERNAME_TAKEN');
select tst.expect_error($q$insert into auth.users (email, raw_user_meta_data) values ('bad@x.app', '{"username":"a b"}')$q$, 'INVALID_USERNAME');

set role authenticated;
select tst.as_user(0);
select create_race_room('Juf', 'class') as room \gset
select code as code from race_rooms where id = :'room' \gset
select tst.as_user(1);
select join_race_room(:'code', 'Nova') = :'room' as joined;
select set_config('my.code', :'code', false);
do $$ begin for i in 2..30 loop perform tst.as_user(i); perform join_race_room(current_setting('my.code'), 'Nova'); end loop; end $$;
select tst.as_user(0);
select count(*) as players_expect_31, count(distinct lower(name)) as distinct_names_expect_31 from race_room_players where room_id = :'room';
select string_agg(name, ', ' order by created_at) as sample_names from (select * from race_room_players where room_id = :'room' order by created_at limit 5) x;
select tst.as_user(31);
select tst.expect_error(format('select join_race_room(%L, %L)', :'code', 'Laat'), 'ROOM_FULL');
select tst.as_user(5);
select join_race_room(:'code', 'Nova') = :'room' as rejoin_ok;
select count(*) as still_31 from race_room_players where room_id = :'room';
select tst.as_user(32);
select tst.expect_error(format('select get_race_room_state(%L)', :'room'), 'PLAYER_NOT_IN_ROOM');
select count(*) as rows_visible_to_outsider_expect_0 from race_room_players;
select tst.as_user(3);
select get_race_room_state(:'room') ->> 'version' as v \gset
select get_race_room_state(:'room', :'v') ->> 'unchanged' as unchanged_expect_true;
select jsonb_array_length(get_race_room_state(:'room') -> 'players') as state_players_expect_31;
select tst.expect_error(format('select start_race_room(%L)', :'room'), 'HOST_ONLY');
select tst.as_user(0);
select start_race_room(:'room');
select start_race_room(:'room');
select tst.as_user(31);
select tst.expect_error(format('select join_race_room(%L, %L)', :'code', 'Laat'), 'ROOM_ALREADY_STARTED');
reset role;
update race_rooms set started_at = clock_timestamp() - interval '3.5 seconds' where id = :'room';
set role authenticated;
select tst.as_user(1);
select tst.expect_error(format('select submit_race_answer(%L, 2, %L)', :'room', 'pixel'), 'ROUND_OUT_OF_SYNC');
select submit_race_answer(:'room', 1, 'fout') ->> 'correct' as wrong_word_expect_false;
select set_config('my.room', :'room', false);
do $$ begin for i in 1..30 loop perform tst.as_user(i); perform submit_race_answer(current_setting('my.room')::uuid, 1, ' Cyber '); end loop; end $$;
select tst.as_user(1);
select tst.expect_error(format('select submit_race_answer(%L, 1, %L)', :'room', 'cyber'), 'ANSWER_ALREADY_SCORED');
select tst.as_user(0);
select string_agg(points::text, ',' order by answered_at) as points_order from race_room_answers where room_id = :'room';
select tst.expect_error(format('select submit_race_answer(%L, 1, %L)', :'room', 'cyber'), 'PLAYER_NOT_IN_GAME');
reset role;
update race_room_players set correct = 9 where room_id = :'room' and user_id in (tst.u(1), tst.u(2), tst.u(25));
update race_rooms set started_at = clock_timestamp() - interval '3 seconds' - interval '1 second' * (9 * 11.3 + 0.5) where id = :'room';
set role authenticated;
select tst.as_user(2);
select submit_race_answer(:'room', 10, 'doorzetten') ->> 'finished' as p2_finished;
select tst.as_user(1);
select submit_race_answer(:'room', 10, 'doorzetten') ->> 'finished' as p1_finished_same_round;
select tst.expect_error(format('select submit_race_answer(%L, 10, %L)', :'room', 'doorzetten'), 'PLAYER_ALREADY_FINISHED');
select status as still_running, finish_round from race_rooms where id = :'room';
reset role;
update race_rooms set started_at = clock_timestamp() - interval '3 seconds' - interval '1 second' * (9 * 11.3 + 10.2) where id = :'room';
set role authenticated;
select tst.as_user(25);
select tst.expect_error(format('select submit_race_answer(%L, 10, %L)', :'room', 'doorzetten'), 'ROUND_TIME_EXPIRED');
select tst.as_user(7);
select get_race_room_state(:'room') -> 'room' ->> 'status' as status_expect_finished;
select get_race_room_state(:'room') -> 'room' ->> 'status' as status_again;
reset role;
select g.user_id = tst.u(2) as winner_is_p2, g.result ->> 'place' as place, g.won, g.xp from game_events g where game_id = 'race-online' order by (g.result->>'place')::int limit 3;
select count(*) as online_events_expect_20 from game_events where game_id = 'race-online';
select count(*) as guest_events_expect_0 from game_events where user_id in (select id from auth.users where is_anonymous);
select public._race_record_results(:'room');
select count(*) as still_20 from game_events where game_id = 'race-online';
select username, xp, words_typed, streak_days from profiles where user_id in (tst.u(1), tst.u(2)) order by username;
set role authenticated;
select tst.as_user(0);
select reset_race_room(:'room');
select reset_race_room(:'room');
select status, finish_round, results_recorded from race_rooms where id = :'room';
\echo ===== RACE TESTS PASSED
