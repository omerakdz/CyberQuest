#!/usr/bin/env bash
# 30 truly parallel database sessions: join together, answer together, record twice together.
P="${PSQL:-psql}"
q() { "$P" -p "${PGPORT:-55432}" -U postgres -d cq_test -qtA -v ON_ERROR_STOP=1 "$@"; }
as() { echo "set role authenticated; select tst.as_user($1);"; }

ROOM=$(q -c "$(as 0) select create_race_room('Meester', 'class');" | tail -1)
CODE=$(q -c "select code from race_rooms where id = '$ROOM'")
echo "room $ROOM $CODE"

# 30 simultaneous joins + 10 simultaneous rejoins of the same players
for i in $(seq 1 30); do q -c "$(as $i) select join_race_room('$CODE', 'Kind');" > /dev/null 2> "join_$i.err" & done
for i in $(seq 1 10); do q -c "$(as $i) select join_race_room('$CODE', 'Kind');" > /dev/null 2> "rejoin_$i.err" & done
wait
cat join_*.err rejoin_*.err
q -c "select 'players=' || count(*) || ' distinct_names=' || count(distinct name) from race_room_players where room_id = '$ROOM'"

# 30 simultaneous polls while the host starts
for i in $(seq 1 30); do q -c "$(as $i) select get_race_room_state('$ROOM') -> 'room' ->> 'status';" > /dev/null 2> "poll_$i.err" & done
q -c "$(as 0) select start_race_room('$ROOM');" > /dev/null &
q -c "$(as 0) select start_race_room('$ROOM');" > /dev/null &
wait
cat poll_*.err
q -c "update race_rooms set started_at = clock_timestamp() - interval '3.2 seconds' where id = '$ROOM'"

# 30 simultaneous correct answers, every player twice (double submit / two tabs)
for i in $(seq 1 30); do
  q -c "$(as $i) select submit_race_answer('$ROOM', 1, 'cyber');" > /dev/null 2> "sub_a_$i.err" &
  q -c "$(as $i) select submit_race_answer('$ROOM', 1, 'cyber');" > /dev/null 2> "sub_b_$i.err" &
done
wait
echo "submit errors (expect 30 x ANSWER_ALREADY_SCORED):"
cat sub_*.err | grep -o "ERROR: *[A-Z_]*" | sort | uniq -c
q -c "select 'answers=' || count(*) || ' points=' || string_agg(points::text, ',' order by answered_at) from race_room_answers where room_id = '$ROOM'"
q -c "select 'score_sum=' || sum(score) || ' max_correct=' || max(correct) from race_room_players where room_id = '$ROOM'"

# the same result recorded by two tabs at the same moment
EV=$(q -c "select gen_random_uuid()")
for k in 1 2 3; do q -c "$(as 9) select record_game_result('$EV', 'race-solo', '{\"score\":300,\"correct\":3,\"place\":2}') ->> 'duplicate';" & done
wait
q -c "select 'events_for_id=' || count(*) from game_events where id = '$EV'"
q -c "select 'race_solo_plays=' || plays from game_stats where user_id = tst.u(9) and game_id = 'race-solo'"
rm -f *.err
echo DONE
