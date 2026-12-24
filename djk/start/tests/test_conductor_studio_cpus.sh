#!/usr/bin/env bash
# F6 Task 5: djk-start hands the core CPUs to the leitstand as --studio-cpus, so the incident recorder watches the CPUs the core runs on.
# Everything runs through --vorlagen-nach into a temp folder (renders the drop-ins, installs nothing, starts nothing); HOME and the umgebung
# file are temp, the sound server is a recorded pw-dump (DJK_PW_DUMP), the CPU tree is a fake sysfs. Same seams as test_master_einstellung.sh.
# Usage: tests/test_conductor_studio_cpus.sh   (exit 0 all OK, 1 at least one FAIL)
set -uo pipefail
HIER=$(cd "$(dirname "$0")" && pwd)
START=$(cd "$HIER/.." && pwd)
O=$(mktemp -d "${TMPDIR:-/tmp}/djk-studio-cpus-test.XXXX")
trap 'rm -rf "$O"' EXIT
OK=0; FEHL=0
pruef() { if [ "$1" = 0 ]; then echo "OK   $2"; OK=$((OK + 1)); else echo "FAIL $2"; FEHL=$((FEHL + 1)); fi; }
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
ls_line() { grep -h '^ExecStart=/' "$O/v/cypherdj-leitstand.service.d/betrieb.conf" 2>/dev/null; }
affinity() { sed -n 's/^CPUAffinity=//p' "$O/v/cypherdj-kern.service.d/betrieb.conf" 2>/dev/null; }
# the expected argument text: the value exactly as the kern drop-in carries it (it is already double-quoted there when it has a blank),
# quoted here when it still has a blank and no quote
want() { case "$1" in \"*) printf -- '--studio-cpus %s' "$1";; *" "*) printf -- '--studio-cpus "%s"' "$1";; *) printf -- '--studio-cpus %s' "$1";; esac; }

vn; R=$?; L=$(ls_line); A=$(affinity)
[ "$R" = 0 ] && [ -n "$A" ] && [[ "$L" == *"$(want "$A")"* ]]; pruef $? "S1 leitstand gets --studio-cpus equal to the kern CPUAffinity '$A' (rc $R)"

CYPHERDJ_KERN_CPUS=4-5 vn; R=$?; L=$(ls_line); A=$(affinity)
[ "$R" = 0 ] && [[ "$L" == *"--studio-cpus 4-5"* ]] && [ "$A" = 4-5 ]; pruef $? "S2 explicit CYPHERDJ_KERN_CPUS=4-5 reaches the leitstand (rc $R, affinity '$A')"

echo "$OK OK, $FEHL FAIL"; [ "$FEHL" = 0 ]
