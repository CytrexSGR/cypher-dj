#!/usr/bin/env bash
# Task 10 of the settings plan: the setting CYPHERDJ_MASTER (registry id audio.master) in djk-start. Order: --master > setting > silent sink.
# Everything runs through --vorlagen-nach into a temp folder (renders the drop-ins, installs nothing, starts nothing), HOME and the umgebung file are
# temp, the sound server is a recorded pw-dump (DJK_PW_DUMP). Usage: tests/test_master_einstellung.sh   (exit 0 all OK, 1 at least one FAIL)
set -uo pipefail
HIER=$(cd "$(dirname "$0")" && pwd)
START=$(cd "$HIER/.." && pwd)
O=$(mktemp -d "${TMPDIR:-/tmp}/djk-master-test.XXXX")
trap 'rm -rf "$O"' EXIT
OK=0; FEHL=0
pruef() { if [ "$1" = 0 ]; then echo "OK   $2"; OK=$((OK + 1)); else echo "FEHL $2"; FEHL=$((FEHL + 1)); fi; }
D='Family 17h/19h HD Audio Controller Digitales Stereo (IEC958)'
N='alsa_output.pci-0000_16_00.6.iec958-stereo'
python3 - "$O/dump.json" "$N" "$D" <<'PY'
import json, sys
json.dump([{"id": 57, "type": "PipeWire:Interface:Node",
            "info": {"props": {"node.name": sys.argv[2], "node.description": sys.argv[3], "media.class": "Audio/Sink"}}}], open(sys.argv[1], "w"))
PY
export DJK_PW_DUMP="$O/dump.json" HOME="$O/home" CYPHERDJ_UMGEBUNG="$O/leer.env" CYPHERDJ_SYSFS_CPU="$O/sys" CYPHERDJ_STUDIO_CPUS="0-3 8-11"
mkdir -p "$HOME"; : > "$O/leer.env"
mkdir -p "$O/sys"; for c in $(seq 0 15); do mkdir -p "$O/sys/cpu$c/topology"; echo $((c % 8)) > "$O/sys/cpu$c/topology/core_id"; echo 0 > "$O/sys/cpu$c/topology/physical_package_id"; done; echo 0-15 > "$O/sys/online"
unset CYPHERDJ_MASTER CYPHERDJ_KERN_KERNE CYPHERDJ_KERN_CPUS CYPHERDJ_STEMS_CPUS CYPHERDJ_KERN_CPUS_TEILEN
vn() { rm -rf "$O/v"; "$START/djk-start" --instanz i --vorlagen-nach "$O/v" "$@" >"$O/aus.txt" 2>&1; }
kern() { grep -h '^ExecStart=/' "$O/v/cypherdj-kern.service.d/betrieb.conf" 2>/dev/null; }

vn; R=$?; K=$(kern)
[ "$R" = 0 ] && [[ "$K" == *"--master cypher_stumm-i:playback_F --cue cypher_stumm-i:playback_R"* ]]; pruef $? "M1 setting unset: silent sink with cue as before (rc $R)"
vn --master "$D:playback_F" --ohne-cue --ton-frei; R=$?; K=$(kern)
[ "$R" = 0 ] && [[ "$K" == *"--master \"$D:playback_F\" --ton-frei"* ]]; pruef $? "M2 setting unset: --master form as before (rc $R)"

export CYPHERDJ_MASTER="$N"
vn --ohne-cue --ton-frei; R=$?; K=$(kern)
[ "$R" = 0 ] && [[ "$K" == *"--master \"$D:playback_F\" --ton-frei"* ]] && [[ "$K" != *"--cue"* ]]; pruef $? "M3 setting = sink name: master <sink>:playback_F (rc $R)"
vn --master cypher_stumm-i:playback_F --cue cypher_stumm-i:playback_R; R=$?; K=$(kern)
[ "$R" = 0 ] && [[ "$K" == *"--master cypher_stumm-i:playback_F --cue cypher_stumm-i:playback_R"* ]]; pruef $? "M4 --master beats the setting (rc $R)"
vn --ohne-cue; R=$?
[ "$R" = 3 ] && [ ! -e "$O/v" ]; pruef $? "M5 a real sink from the setting still needs --ton-frei (rc $R)"
export CYPHERDJ_MASTER=cypher_stumm
vn; R=$?; K=$(kern)
[ "$R" = 0 ] && [[ "$K" == *"--master cypher_stumm-i:playback_F --cue cypher_stumm-i:playback_R"* ]]; pruef $? "M6 setting cypher_stumm = this instance's silent sink (rc $R)"
vn --ohne-cue; R=$?; K=$(kern)
[ "$R" = 0 ] && [[ "$K" == *"--master cypher_stumm-i:playback_F"* ]] && [[ "$K" != *"--cue"* ]]; pruef $? "M7 setting cypher_stumm with --ohne-cue: silent, no cue (rc $R)"
unset CYPHERDJ_MASTER

# the setting from the umgebung file (owner file, no instance: the file is read as before)
echo "CYPHERDJ_MASTER=\"$N\"" > "$O/eig.env"
rm -rf "$O/v"; CYPHERDJ_UMGEBUNG="$O/eig.env" "$START/djk-start" --vorlagen-nach "$O/v" --ohne-cue --ton-frei >"$O/aus.txt" 2>&1; R=$?
K=$(grep -h '^ExecStart=/' "$O/v/cypherdj-kern.service.d/betrieb.conf" 2>/dev/null)
[ "$R" = 0 ] && [[ "$K" == *"--master \"$D:playback_F\" --ton-frei"* ]]; pruef $? "M8 setting from the umgebung file (rc $R)"
# the caller's environment beats the file
rm -rf "$O/v"; CYPHERDJ_MASTER=cypher_stumm CYPHERDJ_UMGEBUNG="$O/eig.env" "$START/djk-start" --vorlagen-nach "$O/v" --ohne-cue >"$O/aus.txt" 2>&1; R=$?
K=$(grep -h '^ExecStart=/' "$O/v/cypherdj-kern.service.d/betrieb.conf" 2>/dev/null)
[ "$R" = 0 ] && [[ "$K" == *"--master cypher_stumm:playback_F"* ]]; pruef $? "M9 caller environment beats the file (rc $R)"

echo "$OK OK, $FEHL FAIL"; [ "$FEHL" = 0 ]
