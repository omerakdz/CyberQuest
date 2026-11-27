\set ON_ERROR_STOP 1
set client_min_messages = warning;
set role authenticated;
-- player 3 records results
select tst.as_user(3);
select record_game_result('11111111-0000-0000-0000-000000000001', 'detective:phishing', '{"level":1,"stars":3}') ->> 'xp_awarded' as xp_first_expect_125;
select record_game_result('11111111-0000-0000-0000-000000000001', 'detective:phishing', '{"level":1,"stars":3}') ->> 'duplicate' as duplicate_expect_true;
select count(*) as events_expect_1 from game_events where game_id = 'detective:phishing';
select tst.expect_error($q$select record_game_result('11111111-0000-0000-0000-000000000002', 'detective:phishing', '{"level":3,"stars":3}')$q$, 'nog niet vrijgespeeld');
select tst.expect_error($q$select record_game_result('11111111-0000-0000-0000-000000000003', 'detective:phishing', '{"level":2,"stars":4}')$q$, 'INVALID_RESULT');
select tst.expect_error($q$select record_game_result('11111111-0000-0000-0000-000000000004', 'detective:phishing', '{"level":6,"stars":1}')$q$, 'INVALID_RESULT');
select tst.expect_error($q$select record_game_result('11111111-0000-0000-0000-000000000005', 'race-online', '{"place":1}')$q$, 'INVALID_RESULT');
select tst.expect_error($q$select record_game_result('11111111-0000-0000-0000-000000000006', 'nope', '{}')$q$, 'onbekende game');
select tst.expect_error($q$select record_game_result('11111111-0000-0000-0000-000000000007', 'adventure', '{"level":1,"time":0.2,"accuracy":100,"chars":40,"medal":"gold"}')$q$, 'te snel');
select record_game_result('11111111-0000-0000-0000-000000000008', 'adventure', '{"level":1,"time":6.1,"accuracy":98,"chars":21,"medal":"gold"}') ->> 'xp_awarded' as adv_xp_100;
select record_game_result('11111111-0000-0000-0000-000000000009', 'race-solo', '{"score":1500,"correct":17,"place":1}') ->> 'xp_awarded' as solo_xp;
select tst.expect_error($q$select record_game_result('11111111-0000-0000-0000-000000000010', 'race-solo', '{"score":1999,"correct":3,"place":1}')$q$, 'INVALID_RESULT');
select record_game_result('11111111-0000-0000-0000-000000000011', 'practice', '{"wpm":55,"accuracy":96,"correct":40}') -> 'achievements' as practice_achievements;
select record_game_result('11111111-0000-0000-0000-000000000012', 'monsters', '{"wave":11,"score":5400,"killed":80,"wpm":40}') -> 'achievements' as monster_achievements;
select tst.expect_error($q$select record_game_result('11111111-0000-0000-0000-000000000013', 'practice', '{"wpm":"55","accuracy":96,"correct":40}')$q$, 'INVALID_RESULT');
select (get_my_progress() -> 'profile') as my_profile;
select jsonb_array_length(get_my_progress() -> 'stats') as stat_rows, jsonb_array_length(get_my_progress() -> 'recent') as recent_rows;
-- another user cannot see player 3's data, and nobody can write directly
select tst.as_user(4);
select count(*) as visible_profiles_expect_1 from profiles;
select count(*) as visible_events_of_others_expect_0 from game_events where user_id <> tst.u(4);
select count(*) as visible_stats_of_others_expect_0 from game_stats where user_id <> tst.u(4);
select tst.expect_error($q$insert into game_stats (user_id, game_id, plays) values (tst.u(4), 'practice', 999)$q$, 'permission denied');
select tst.expect_error($q$update profiles set xp = 999999$q$, 'permission denied');
select tst.expect_error($q$delete from game_events$q$, 'permission denied');
-- event id of another player cannot be reused to read or overwrite
select tst.expect_error($q$select record_game_result('11111111-0000-0000-0000-000000000001', 'practice', '{"wpm":10,"accuracy":90,"correct":5}')$q$, 'in gebruik');
-- guests (anonymous) cannot store progress
select tst.as_user(25);
select tst.expect_error($q$select record_game_result('11111111-0000-0000-0000-000000000020', 'practice', '{"wpm":10,"accuracy":90,"correct":5}')$q$, 'ACCOUNT_REQUIRED');
select tst.expect_error($q$select get_my_progress()$q$, 'ACCOUNT_REQUIRED');
-- import guest progress once
select tst.as_user(6);
select import_guest_progress('[{"game_id":"fact:news","level":1,"stars":2},{"game_id":"fact:news","level":9,"stars":2},{"game_id":"adventure","level":1,"medal":"silver","time":9},{"game_id":"race-online","level":1},{"game_id":"x"}]') as import_result;
select tst.expect_error($q$select import_guest_progress('[]')$q$, 'ALREADY_IMPORTED');
select tst.as_user(5);
select update_my_avatar('cat');
select tst.expect_error($q$select update_my_avatar('<script>')$q$, 'INVALID_AVATAR');
-- rate limit
select tst.as_user(8);
do $$ begin for i in 1..39 loop perform record_game_result(gen_random_uuid(), 'practice', '{"wpm":20,"accuracy":90,"correct":5}'); end loop; end $$;
select tst.expect_error($q$select record_game_result(gen_random_uuid(), 'practice', '{"wpm":20,"accuracy":90,"correct":5}')$q$, 'RATE_LIMITED');
-- anon role has no access at all
reset role;
set role anon;
select tst.expect_error($q$select get_my_progress()$q$, 'permission denied');
select tst.expect_error($q$select count(*) from profiles$q$, 'permission denied');
select tst.expect_error($q$select create_race_room('x','play')$q$, 'permission denied');
reset role;
select level_for_xp(0) l0, level_for_xp(99) l1, level_for_xp(100) l2, level_for_xp(300) l3, level_for_xp(4500) l10;
\echo ===== PROGRESS TESTS PASSED
