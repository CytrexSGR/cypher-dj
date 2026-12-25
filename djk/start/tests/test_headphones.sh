#!/usr/bin/env bash
# Headphones of the start (setting CYPHERDJ_CUE, registry audio.cue; option --cue-auto, which the cypher-dj wrapper passes): a whole djk-start of a test
# instance against stubs for systemctl, systemd-run, pactl, pw-link, ss, fuser, curl and journalctl, with stand-in core binaries. No unit is started,
# the sound server is never asked. What the core would connect is read from the --master/--cue arguments the stub systemd-run receives.
# Usage: djk/start/tests/test_headphones.sh   (exit 0 all OK, 1 at least one FAIL)
set -uo pipefail
HIER=$(cd "$(dirname "$0")" && pwd)
START=$(cd "$HIER/.." && pwd); REAL=$(cd "$START/.." && pwd)
O=$(mktemp -d "${TMPDIR:-/tmp}/djk-headphones.XXXX")
OK=0; FAIL=0
check() { if [ "$1" = 0 ]; then echo "OK   $2"; OK=$((OK + 1)); else echo "FAIL $2"; FAIL=$((FAIL + 1)); [ -z "${VERBOSE:-}" ] || cat "$O/out"; fi; }

# a test instance letter nobody holds: the start writes its cable file under /dev/shm/cypherdj-<i>
I=""
for k in i h g; do
  # the lock of a server suite (ui/tests/support/instance.mjs) counts only while its process lives
  pid=$(sed -n 's/.*"pid": *\([0-9][0-9]*\).*/\1/p' "/dev/shm/cypherdj-testinstanz-$k.sperre" 2>/dev/null)
  [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null && continue
  fuser -s "/dev/shm/cypherdj-$k/bus" 2>/dev/null && continue
  I=$k; break
done
[ -n "$I" ] || { echo "FAIL no free test instance letter (i, h, g)"; exit 1; }
SHM_DA=0; [ -e "/dev/shm/cypherdj-$I" ] && SHM_DA=1
trap 'rm -rf "$O"; [ "$SHM_DA" = 1 ] || rm -rf "/dev/shm/cypherdj-$I"' EXIT

# the djk folder of the start: the real one by links, with stand-ins for the two core programs and no Link bridge
mkdir -p "$O/djk/core/build" "$O/djk/fallback/build" "$O/bin" "$O/home" "$O/run" "$O/geraete" "$O/st" "$O/sys"
for e in "$REAL"/*; do case "${e##*/}" in core|fallback|link) ;; *) ln -s "$e" "$O/djk/${e##*/}";; esac; done
printf '#!/bin/sh\nexit 0\n' > "$O/djk/core/build/cypherdj-kern"; cp "$O/djk/core/build/cypherdj-kern" "$O/djk/fallback/build/cypherdj-notbahn"
chmod +x "$O/djk/core/build/cypherdj-kern" "$O/djk/fallback/build/cypherdj-notbahn"
for c in $(seq 0 15); do mkdir -p "$O/sys/cpu$c/topology"; echo $((c % 8)) > "$O/sys/cpu$c/topology/core_id"; echo 0 > "$O/sys/cpu$c/topology/physical_package_id"; done; echo 0-15 > "$O/sys/online"

stub() { cat > "$O/bin/$1"; chmod +x "$O/bin/$1"; }
stub systemctl <<'STUB'
#!/usr/bin/env bash
case "$*" in *list-units*) exit 0;; *is-active*) echo active;; *FragmentPath*|*LoadState*|*CPUAffinity*) echo;; *ActiveState*) echo ActiveState=active;; esac
exit 0
STUB
stub systemd-run <<'STUB'
#!/usr/bin/env bash
case " $* " in *" --pipe "*) printf '4194304\n95\n'; exit 0;; esac
printf '%s\n' "$*" >> "$STUB_STATE/units"
case "$*" in *--unit=cypherdj-kern*)
  : > "$STUB_STATE/master"; : > "$STUB_STATE/cue"
  while [ $# -gt 0 ]; do case "$1" in --master) printf '%s' "$2" > "$STUB_STATE/master";; --cue) printf '%s' "$2" > "$STUB_STATE/cue";; esac; shift; done;;
esac
exit 0
STUB
stub pw-link <<'STUB'
#!/usr/bin/env bash
# The core gets device descriptions, pw-link shows node names. As under pw-jack, a description that two devices share reaches the first of them only
# (the ports of the second are "<description>:playback_FL-<id>"). The flag file nocue: the headphone links never come up.
node_of() { [ -n "$1" ] || return 0; local d=${1%:*} n; n=$(awk -F'\t' -v d="$d" '$1 == d { print $2; exit }' "$STUB_STATE/names"); printf '%s:%s' "${n:-$d}" "${1##*:}"; }
case "${1:-}" in
  -i) cat "$STUB_STATE/inports";;
  -o) echo "cypherdj-notbahn-$STUB_I:master_L";;
  -l) m=$(node_of "$(cat "$STUB_STATE/master" 2>/dev/null)"); c=$(node_of "$(cat "$STUB_STATE/cue" 2>/dev/null)")
      [ -f "$STUB_STATE/nocue" ] && c=""
      for cl in "cypherdj-kern-$STUB_I" "cypherdj-notbahn-$STUB_I"; do
        for s in L R; do printf '%s:master_%s\n  |-> %s%s\n' "$cl" "$s" "$m" "$s"; [ -z "$c" ] || printf '%s:cue_%s\n  |-> %s%s\n' "$cl" "$s" "$c" "$s"; done
      done
      printf 'cypherdj-notbahn-%s:vor\n  |-> cypherdj-kern-%s:notbahn_vor\n' "$STUB_I" "$STUB_I";;
esac
exit 0
STUB
stub pactl <<'STUB'
#!/usr/bin/env bash
case "$*" in get-default-sink) echo quad;; load-module*) echo 1;; esac
exit 0
STUB
stub ss <<'STUB'
#!/usr/bin/env bash
case "${1:-}" in *p) ;; *) echo LISTEN;; esac
exit 0
STUB
printf '#!/bin/sh\nexit 1\n' > "$O/bin/fuser"; printf '#!/bin/sh\necho 200\n' > "$O/bin/curl"; printf '#!/bin/sh\nexit 0\n' > "$O/bin/journalctl"
printf '#!/bin/sh\ncat "$STUB_STATE/dump.json"\n' > "$O/bin/pw-dump"
chmod +x "$O/bin/fuser" "$O/bin/curl" "$O/bin/journalctl" "$O/bin/pw-dump"

# the sound server of the stub: a card with four channels, a stereo card, a second stereo card, this instance's silent sink
ports() { local s=$1; shift; for c in "$@"; do echo "$s:playback_$c"; done; }
{ ports quad FL FR RL RR; ports stereo FL FR; ports usb FL FR; ports "cypher_stumm-$I" FL FR RL RR
  ports surround FL FR FC LFE RL RR; ports seven FL FR FC LFE RL RR SL SR
  ports twin_a FL FR RL RR; for s in twin_b apo br col dol; do ports "$s" FL FR; done; } > "$O/st/inports"
# devices with a description of their own (quad, stereo and usb are not listed: their names stay as given). twin_a and twin_b are two identical
# adapters; apo_in is the microphone of apo, a source with the same description, which is no second output.
python3 - "$O/st" <<'PY'
import json, sys
devices = [("twin_a", "USB Audio Device Analog Stereo", "Audio/Sink"), ("twin_b", "USB Audio Device Analog Stereo", "Audio/Sink"),
           ("apo", "Anna's Headphones", "Audio/Sink"), ("apo_in", "Anna's Headphones", "Audio/Source"),
           ("br", "Headset [USB] and Co", "Audio/Sink"), ("col", "Kopfh\u00f6rer: B\u00fcro", "Audio/Sink"), ("dol", "Cash $HOME Phones", "Audio/Sink")]
with open(sys.argv[1] + "/dump.json", "w", encoding="utf-8") as f:
    json.dump([{"type": "PipeWire:Interface:Node", "info": {"props": {"node.name": n, "node.description": d, "media.class": c}}} for n, d, c in devices], f)
with open(sys.argv[1] + "/names", "w", encoding="utf-8") as f:
    f.write("".join(f"{d}\t{n}\n" for n, d, c in devices if c == "Audio/Sink"))
PY

# start [NAME=value ...] -- options: one start in a clean environment; output in $O/out, return code in RC, the kern's cue prefix in CUE
start() {
  local envs=()
  while [ $# -gt 0 ] && [ "$1" != -- ]; do envs+=("$1"); shift; done
  shift
  rm -f "$O/st/units" "$O/st/master" "$O/st/cue"; rm -rf "$O/run/cypherdj-$I"
  env -i PATH="$O/bin:$PATH" HOME="$O/home" XDG_RUNTIME_DIR="$O/run" STUB_STATE="$O/st" STUB_I="$I" DJK="$O/djk" CYPHERDJ_NODE=/bin/true \
    CYPHERDJ_UMGEBUNG="$O/no.env" CYPHERDJ_SYSFS_CPU="$O/sys" CYPHERDJ_STUDIO_CPUS="0-3 8-11" CYPHERDJ_BK_ORDNER="$O/geraete" \
    ${envs[@]+"${envs[@]}"} timeout 120 "$START/djk-start" --instanz "$I" "$@" > "$O/out" 2>&1
  RC=$?
  CUE=$(cat "$O/st/cue" 2>/dev/null); MASTER=$(cat "$O/st/master" 2>/dev/null)
}
warnings() { grep -c 'warning: headphones' "$O/out"; }
none_line() { grep -q '^  headphones none' "$O/out"; }
auto() { start "$@" -- --master quad:playback_F --cue-auto --ton-frei; }

# --- automatic ---
auto
[ "$RC" = 0 ] && [ "$MASTER" = quad:playback_F ] && [ "$CUE" = quad:playback_R ]; check $? "automatic: a master with a rear pair carries the headphones on it (rc $RC, cue '$CUE')"
grep -qx '  headphones quad:playback_RL + quad:playback_RR' "$O/out"; check $? "automatic: the summary names the headphone outputs"
grep -q 'kern       ready.*master -> quad' "$O/out"; check $? "automatic: the start ran to the end"
start CYPHERDJ_MASTER=stereo -- --cue-auto --ton-frei
[ "$RC" = 0 ] && [ -z "$CUE" ] && none_line && [ "$(warnings)" = 0 ]; check $? "automatic: a stereo master gives no headphones, no warning (rc $RC, cue '$CUE')"
grep -q '^  headphones none.*settings page.*Headphones' "$O/out"; check $? "no headphones: the summary says where to choose them"
start -- --cue-auto
[ "$RC" = 0 ] && [ -z "$CUE" ] && none_line; check $? "automatic: the silent sink is nobody's headphones (rc $RC, cue '$CUE')"
for s in surround seven; do
  start -- --master "$s:playback_F" --cue-auto --ton-frei
  [ "$RC" = 0 ] && [ -z "$CUE" ] && none_line && [ "$(warnings)" = 0 ]; check $? "automatic: the rear speakers of a surround card ($s) are not headphones (rc $RC, cue '$CUE')"
done
start CYPHERDJ_CUE=surround:rear -- --master surround:playback_F --cue-auto --ton-frei
[ "$RC" = 0 ] && [ "$CUE" = surround:playback_R ]; check $? "<sink>:rear: a surround card's rear pair can still be chosen (rc $RC, cue '$CUE')"

# --- the setting ---
auto CYPHERDJ_CUE=off
[ "$RC" = 0 ] && [ -z "$CUE" ] && none_line && [ "$(warnings)" = 0 ]; check $? "off: no headphones on a card that has a rear pair (rc $RC, cue '$CUE')"
auto CYPHERDJ_CUE=usb
[ "$RC" = 0 ] && [ "$CUE" = usb:playback_F ]; check $? "a sink name: its front pair (rc $RC, cue '$CUE')"
start CYPHERDJ_CUE=quad:rear -- --master stereo:playback_F --cue-auto --ton-frei
[ "$RC" = 0 ] && [ "$CUE" = quad:playback_R ]; check $? "<sink>:rear: the rear pair of another card (rc $RC, cue '$CUE')"
# the file of the settings page: the instance's own umgebung.env is read; a test instance never takes the owner's headphones
OWN="$O/home/.config/cypherdj/instanz-$I/umgebung.env"
printf 'CYPHERDJ_CUE="usb"\n' > "$O/owner.env"
auto CYPHERDJ_UMGEBUNG="$O/owner.env"
[ "$RC" = 0 ] && [ "$CUE" = quad:playback_R ]; check $? "a test instance does not take CYPHERDJ_CUE from the owner's file (rc $RC, cue '$CUE')"
printf 'CYPHERDJ_CUE="usb"\n' > "$OWN"
auto
[ "$RC" = 0 ] && [ "$CUE" = usb:playback_F ]; check $? "the setting from the instance's umgebung file (rc $RC, cue '$CUE')"
rm -rf "$O/home/.config"

# --- never stops the start ---
for case in "gone|a sink that is not there" "stereo:rear|a rear pair the card does not have" "quad|the master outputs themselves" "a:b|a name that cannot be a sink" "cypher_stumm|the silent sink beside a real master"; do
  auto CYPHERDJ_CUE="${case%%|*}"
  [ "$RC" = 0 ] && [ -z "$CUE" ] && [ "$(warnings)" = 1 ] && none_line; check $? "${case#*|}: the start runs, one warning, no headphones (rc $RC, cue '$CUE', $(warnings) warnings)"
done
start CYPHERDJ_CUE=usb -- --cue-auto
[ "$RC" = 0 ] && [ -z "$CUE" ] && [ "$(warnings)" = 1 ]; check $? "a real headphone sink without --ton-frei: the start runs without it (rc $RC, cue '$CUE')"

# --- two outputs with the same device name ---
refused() { [ "$RC" = 0 ] && [ -z "$CUE" ] && [ "$(warnings)" = 1 ] && none_line; }
start CYPHERDJ_CUE=twin_b -- --master twin_a:playback_F --cue-auto --ton-frei
refused && grep -q 'warning: headphones.*CYPHERDJ_CUE=twin_b.*same device name' "$O/out"
check $? "the second of two identical adapters beside the first: the start runs, the warning names the setting and the reason (rc $RC, cue '$CUE', $(warnings) warnings)"
grep -q '^  headphones none: the chosen ones could not be used.*settings page.*Headphones' "$O/out"; check $? "a refused choice: the summary does not ask to choose what was chosen"
auto CYPHERDJ_CUE=twin_b
refused; check $? "one of two identical adapters beside another master: refused, the core could reach the other one (rc $RC, cue '$CUE')"
start CYPHERDJ_CUE=twin_a:rear -- --master twin_a:playback_F --cue-auto --ton-frei
[ "$RC" = 0 ] && [ "$CUE" = "USB Audio Device Analog Stereo:playback_R" ] && [ "$(warnings)" = 0 ]; check $? "the rear pair of the card the master plays on: the shared name does not matter (rc $RC, cue '$CUE')"

# --- device names with quotes, brackets, colons ---
status() {
  env -i PATH="$O/bin:$PATH" HOME="$O/home" XDG_RUNTIME_DIR="$O/run" STUB_STATE="$O/st" STUB_I="$I" CYPHERDJ_UMGEBUNG="$O/no.env" CYPHERDJ_SYSFS_CPU="$O/sys" CYPHERDJ_STUDIO_CPUS="0-3 8-11" \
    "$START/djk-start" --zustand --instanz "$I" > "$O/out" 2>&1
}
for case in "apo|Anna's Headphones" "br|Headset [USB] and Co" "col|Kopfhörer: Büro"; do
  sink=${case%%|*}; desc=${case#*|}
  auto CYPHERDJ_CUE="$sink"
  [ "$RC" = 0 ] && [ "$CUE" = "$desc:playback_F" ] && [ "$(warnings)" = 0 ] && grep -qx "  headphones $sink:playback_FL + $sink:playback_FR" "$O/out"
  check $? "device name '$desc': the headphones are connected (rc $RC, cue '$CUE', $(warnings) warnings)"
  back=$(bash -c '. "$1" && printf %s "$KERN_CUE"' _ "$O/run/cypherdj-$I/start.env" 2>&1)
  status
  [ "$back" = "$desc:playback_F" ] && grep -qx "  headphones $sink:playback_FL + $sink:playback_FR" "$O/out"; check $? "device name '$desc': the state file reads back ('$back')"
done
auto CYPHERDJ_CUE=dol
refused && grep -q 'warning: headphones.*CYPHERDJ_CUE=dol.*character' "$O/out"; check $? "a device name with a dollar sign: refused with the reason, the start runs (rc $RC, cue '$CUE')"
start CYPHERDJ_CUE=off -- --master quad:playback_F --cue dol:playback_F --ton-frei
[ "$RC" = 2 ] && grep -q 'unsupported characters' "$O/out"; check $? "explicit --cue: a name with a dollar sign refuses (rc $RC)"

# --- the master output with such a name (the default output of the system: a monitor on HDMI, a pair of earphones) ---
for case in "apo|Anna's Headphones" "br|Headset [USB] and Co" "col|Kopfhörer: Büro"; do
  sink=${case%%|*}; desc=${case#*|}
  start -- --master "$sink:playback_F" --cue-auto --ton-frei
  [ "$RC" = 0 ] && [ "$MASTER" = "$desc:playback_F" ] && grep -q "kern       ready.*master -> $sink:playback_FL/R" "$O/out"
  check $? "master '$desc': the studio starts and is connected (rc $RC, master '$MASTER')"
  back=$(bash -c '. "$1" && printf "%s|%s" "$MASTER" "$KERN_MASTER"' _ "$O/run/cypherdj-$I/start.env" 2>&1)
  status; r=$?
  [ "$back" = "$sink:playback_F|$desc:playback_F" ] && [ "$r" = 0 ] && grep -q "^  output   master $sink:playback_FL" "$O/out"; check $? "master '$desc': the state file reads back ('$back')"
done
start -- --master dol:playback_F --cue-auto --ton-frei
[ "$RC" = 2 ] && grep -q 'choose another output' "$O/out" && [ ! -s "$O/st/units" ]; check $? "master with a dollar sign: refused with what to do, nothing started (rc $RC)"
start -- --master twin_b:playback_F --cue-auto --ton-frei
[ "$RC" = 5 ] && grep -q 'note: twin_b and twin_a have the same device name' "$O/out"; check $? "master = the second of two identical adapters: the core reaches the first one, the start stops and the note says why (rc $RC)"

# --- headphone links that do not come up ---
: > "$O/st/nocue"
auto CYPHERDJ_CUE=usb
[ "$RC" = 0 ] && grep -q 'kern       ready' "$O/out" && grep -q 'warning: headphones.*not connected' "$O/out" && ! grep -q 'rolled back' "$O/out"
check $? "chosen headphones that do not get linked: a warning, the studio stays up (rc $RC)"
grep -q '^  headphones usb:playback_FL + usb:playback_FR  (not connected' "$O/out"; check $? "not linked: the summary says so"
start -- --master quad:playback_F --cue usb:playback_F --ton-frei
[ "$RC" = 5 ] && grep -q 'cue_L not connected' "$O/out"; check $? "explicit --cue that does not get linked still stops the start (rc $RC)"
rm -f "$O/st/nocue"

# --- a direct djk-start keeps its behaviour ---
start CYPHERDJ_CUE=usb -- --master quad:playback_F --ton-frei
[ "$RC" = 0 ] && [ -z "$CUE" ] && ! grep -q '^  headphones' "$O/out"; check $? "without --cue-auto the setting and the automatic are not used (rc $RC, cue '$CUE')"
start CYPHERDJ_CUE=off -- --master quad:playback_F --cue usb:playback_F --ton-frei
[ "$RC" = 0 ] && [ "$CUE" = usb:playback_F ]; check $? "explicit --cue: untouched by the setting (rc $RC, cue '$CUE')"
start CYPHERDJ_CUE=usb -- --master quad:playback_F --cue gone:playback_F --ton-frei
[ "$RC" = 2 ] && grep -q 'output gone:playback_FL/R not found' "$O/out"; check $? "explicit --cue on a missing sink still refuses (rc $RC)"
start -- --master quad:playback_F --cue usb:playback_F --cue-auto --ton-frei
[ "$RC" = 2 ] && grep -q 'exclude each other' "$O/out"; check $? "--cue with --cue-auto is refused (rc $RC)"
start -- --master quad:playback_F --ohne-cue --cue-auto --ton-frei
[ "$RC" = 2 ] && grep -q 'exclude each other' "$O/out"; check $? "--ohne-cue with --cue-auto is refused (rc $RC)"

# --- the status repeats it ---
auto
env -i PATH="$O/bin:$PATH" HOME="$O/home" XDG_RUNTIME_DIR="$O/run" STUB_STATE="$O/st" STUB_I="$I" CYPHERDJ_UMGEBUNG="$O/no.env" CYPHERDJ_SYSFS_CPU="$O/sys" CYPHERDJ_STUDIO_CPUS="0-3 8-11" \
  "$START/djk-start" --zustand --instanz "$I" > "$O/out" 2>&1
grep -qx '  headphones quad:playback_RL + quad:playback_RR' "$O/out"; check $? "djk-start --zustand repeats the headphones of the running start"

echo "$OK OK, $FAIL FAIL"; [ "$FAIL" = 0 ]
