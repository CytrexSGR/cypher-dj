#!/usr/bin/env bash
# The start scripts read console counts from djk/start/pult.sh (generated from djk/contract/pult.json).
# Nothing real runs and no unit is started: the blocks under test are cut out of the scripts and run in a
# subshell against stubs.
# Usage: tests/test_console_counts.sh   Exit 0 when every point is OK, 1 otherwise.
#   C1 the silent sink of djk-start has PULT_RING_CHANNELS channels
#   C2 djk-instrumente builds the production host groups for the slots up to PULT_ARR_HOST_SLOTS
#   C3 djk-stroeme takes its stream list from PULT_BK_STREAMS of pult.sh
#   C4 the default host groups of djk-instrumente are the host streams of pult.sh (rueck_erz_<n>)
#   C5 generator.sh sends each of those host streams to the core MIDI out its group names
set -uo pipefail
HIER=$(cd "$(dirname "$0")" && pwd)
START=$(cd "$HIER/.." && pwd)
FAIL=0
check() { if [ "$1" = 0 ]; then echo "OK   $2"; else echo "FAIL $2"; FAIL=1; fi; }

# C1 the silent sink of djk-start has PULT_RING_CHANNELS channels (4 today); a changed value reaches the pactl call
SINK=$(sed -n '/^if ! ports_da "\$MASTER" && \[ "\$MASTER" = "\$STUMM:playback_F" \]; then$/,/^fi$/p' "$START/djk-start")
[ -n "$SINK" ]; check $? "C1 the silent-sink block is found in djk-start"
sink_call() {  # $1: a value for PULT_RING_CHANNELS, or empty for the value of pult.sh; prints the stubbed pactl call
  bash -c '. "$1/pult.sh"; [ -z "$2" ] || PULT_RING_CHANNELS=$2
    STUMM=probe-sink; MASTER=$STUMM:playback_F; CUE=$STUMM:playback_R
    ports_da() { return 1; }; sleep() { :; }; pactl() { echo "PACTL $*" >&2; echo 7; }
    eval "$3"' _ "$START" "$1" "$SINK" 2>&1 >/dev/null
}
A=$(sink_call ""); grep -q -- " channels=4 " <<<"$A"; check $? "C1 with pult.sh as generated: channels=4 ($A)"
B=$(sink_call 6); grep -q -- " channels=6 " <<<"$B"; check $? "C1 a changed PULT_RING_CHANNELS reaches the sink: channels=6 ($B)"

# C2 djk-instrumente builds the production host groups arr<n> for n up to PULT_ARR_HOST_SLOTS (2 today) from the --arr<n> choices.
# The block runs from the first GRUPPEN= at column 0 to the ist_arr definition; that anchor survives a rewrite of the first GRUPPEN= line.
# (Never name a variable GROUPS here: bash keeps GROUPS as the list of group ids and silently drops an assignment to it.)
GROUP_BLOCK=$(sed -n '/^GRUPPEN=/,/^ist_arr() /p' "$START/djk-instrumente")
grep -q '^ist_arr() ' <<<"$GROUP_BLOCK"; check $? "C2 the group block is found in djk-instrumente"
group_words() {  # $1: PULT_ARR_HOST_SLOTS or empty for pult.sh, $2 $3 $4: ARR1 ARR2 ARR3; prints groups, slots and ist_arr answers
  bash -c '. "$1/pult.sh"; [ -z "$2" ] || PULT_ARR_HOST_SLOTS=$2; ARR1=$3; ARR2=$4; ARR3=$5
    eval "$6"
    a=""; for g in arr1 arr2 arr3 bass; do if ist_arr "$g"; then a="$a $g:y"; else a="$a $g:n"; fi; done
    echo "groups:" $GRUPPEN "| slots:" ${ARR_GRUPPEN:-} "| ist_arr:$a"' _ "$START" "$1" "$2" "$3" "$4" "$GROUP_BLOCK"
}
[ "$(group_words "" 0 0 0)" = "groups: bass:midi_aus_1:rueck_erz_2 melodie:midi_aus_2:rueck_erz_3 | slots: | ist_arr: arr1:y arr2:y arr3:n bass:n" ]
check $? "C2 no option: the two DJ instrument host groups"
[ "$(group_words "" 1 0 0)" = "groups: arr1:arr_midi_1:arr_rueck_1 | slots: arr1 | ist_arr: arr1:y arr2:y arr3:n bass:n" ]
check $? "C2 --arr1: group arr1 only"
[ "$(group_words "" 0 1 0)" = "groups: arr2:arr_midi_2:arr_rueck_2 | slots: arr2 | ist_arr: arr1:y arr2:y arr3:n bass:n" ]
check $? "C2 --arr2: group arr2 only"
[ "$(group_words "" 1 1 0)" = "groups: arr1:arr_midi_1:arr_rueck_1 arr2:arr_midi_2:arr_rueck_2 | slots: arr1 arr2 | ist_arr: arr1:y arr2:y arr3:n bass:n" ]
check $? "C2 --arr1 --arr2: both groups in slot order"
# red first: a changed slot count reaches the group loop and ist_arr
[ "$(group_words 3 1 0 1)" = "groups: arr1:arr_midi_1:arr_rueck_1 arr3:arr_midi_3:arr_rueck_3 | slots: arr1 arr3 | ist_arr: arr1:y arr2:y arr3:y bass:n" ]
check $? "C2 PULT_ARR_HOST_SLOTS=3: slot 3 is a production group, arr3 is an arr group"

# C3 djk-stroeme takes the Baukasten streams from PULT_BK_STREAMS of pult.sh (5 6 7 9 10 today); a changed list reaches STROEME
STROEME_LINE=$(grep -m1 -E '^(STROEME=|read -r -a STROEME )' "$START/djk-stroeme")
[ -n "$STROEME_LINE" ]; check $? "C3 the STROEME line is found in djk-stroeme"
stroeme_words() {  # $1: a value for PULT_BK_STREAMS, or empty for the value of pult.sh; prints the STROEME array
  bash -c '. "$1/pult.sh"; [ -z "$2" ] || PULT_BK_STREAMS=$2
    eval "$3"; echo "${STROEME[*]}"' _ "$START" "$1" "$STROEME_LINE" 2>&1
}
[ "$(stroeme_words "")" = "5 6 7 9 10" ]; check $? "C3 djk-stroeme as generated: the streams 5 6 7 9 10"
[ "$(stroeme_words "5 6")" = "5 6" ]; check $? "C3 a changed PULT_BK_STREAMS reaches STROEME of djk-stroeme: 5 6"

# C4 the default host groups of djk-instrumente name the host streams of pult.sh: the rueck_erz_<n> numbers in order are PULT_HOST_STREAMS
DEFAULT_GROUPS=$(group_words "" 0 0 0 | sed -n 's/^groups: \(.*\) | slots:.*$/\1/p')
HOST_STREAMS=$(bash -c '. "$1/pult.sh"; echo "$PULT_HOST_STREAMS"' _ "$START")
GROUP_STREAMS=$(grep -o 'rueck_erz_[0-9]*' <<<"$DEFAULT_GROUPS" | sed 's/^rueck_erz_//' | tr '\n' ' ' | sed 's/ $//')
[ -n "$HOST_STREAMS" ] && [ "$GROUP_STREAMS" = "$HOST_STREAMS" ]
check $? "C4 the DJ host groups of djk-instrumente are the host streams of pult.sh (rueck_erz_<n>): groups '$GROUP_STREAMS', pult.sh '$HOST_STREAMS'"

# C5 for each default host group <name>:midi_aus_<k>:rueck_erz_<n>, the case branch <n>) of erzeuger_starten sends stream n to --ziel midi:<k>:1.
# The branches of all streams sit on one line of generator.sh; a branch ends at ';;'.
for g in $DEFAULT_GROUPS; do
  k=$(sed -n 's/^[^:]*:midi_aus_\([0-9]*\):rueck_erz_[0-9]*$/\1/p' <<<"$g")
  n=$(sed -n 's/^[^:]*:midi_aus_[0-9]*:rueck_erz_\([0-9]*\)$/\1/p' <<<"$g")
  [ -n "$k" ] && [ -n "$n" ] && grep -Eq "(^|[ ])$n\) ([^;]|;[^;])*ZIEL=\"--ziel midi:$k:1\";;" "$START/generator.sh"
  check $? "C5 generator.sh sends stream '$n' to --ziel midi:$k:1, as the group '$g' of djk-instrumente says"
done

[ "$FAIL" = 0 ] && echo "ALL OK" || echo "FAILED"
exit "$FAIL"
