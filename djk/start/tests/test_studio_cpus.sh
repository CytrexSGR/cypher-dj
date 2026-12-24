#!/usr/bin/env bash
# F7 task 4: studio_cpus.sh (show, check, apply, undo) tested against a stub systemctl only. The stub appends its argv to a log and answers
# from files; the sysfs tree is a throw-away 16-CPU box; the config home is a temporary folder. Nothing real is queried or changed.
# Usage: tests/test_studio_cpus.sh        Exit 0 when every point is OK, 1 otherwise.
#   C1  check on the base state: DRIFT for audio-units and session.slice, OK for the three slices, exit 1
#   C2  apply on the base state: four drop-ins, one daemon-reload, no restart, session.slice BLOCKED, exit 3
#   C3  apply --restart-audio while the kern is active: BLOCKED, no restart, exit 3
#   C4  apply --restart-audio with the kern inactive: restart of the four units, then session.slice is set, exit 0
#   C5  apply on the state after C4: only OK lines, no state-changing call
#   C6  undo: session.slice reset with an empty value, drop-ins gone, no restart
#   C7  apply --dry-run: nothing written, no state-changing call, DRY lines
#   C8  app.slice with an empty list: DRIFT on check, set-property on apply
#   C9  studio set that leaves no CPU: exit 2, BLOCKED studio-set, no state-changing call, nothing written
#   C10 CPU lists are compared as sets (comma and space separated are the same)
set -uo pipefail
HIER=$(cd "$(dirname "$0")" && pwd)
START=$(cd "$HIER/.." && pwd)
SCRIPT="$START/studio_cpus.sh"
FEHL=0
ok()   { echo "OK   $1"; }
fehl() { echo "FEHL $1"; FEHL=1; }
hat()  { # $1 label, $2 text, $3 fixed string that must be in it
  if grep -qF -- "$3" <<<"$2"; then ok "$1: $3"; else fehl "$1: missing '$3' in: $2"; fi
}
nicht() { # $1 label, $2 text, $3 fixed string that must NOT be in it
  if grep -qF -- "$3" <<<"$2"; then fehl "$1: unexpected '$3' in: $2"; else ok "$1: no '$3'"; fi
}
gleich() { # $1 label, $2 got, $3 want
  if [ "$2" = "$3" ]; then ok "$1: $3"; else fehl "$1: got '$2', want '$3'"; fi
}

T=$(mktemp -d "${TMPDIR:-/tmp}/studio-cpus-test.XXXX"); trap 'rm -rf "$T"' EXIT
mkdir -p "$T/cpu"
for c in $(seq 0 15); do
  mkdir -p "$T/cpu/cpu$c/topology"
  echo $((c % 8)) > "$T/cpu/cpu$c/topology/core_id"
  echo 0 > "$T/cpu/cpu$c/topology/physical_package_id"
done
echo 0-15 > "$T/cpu/online"

# The stub: argv logged without --user; show -p <P> --value <unit> and is-active <unit> answered from $T/state; restart moves the
# ControlGroup of the given units into audio.slice (as a real restart does once the drop-in is loaded).
cat > "$T/systemctl" <<STUB
#!/usr/bin/env bash
[ "\${1-}" = --user ] && shift
echo "\$*" >> "$T/calls"
case "\${1-}" in
  show)
    [ "\${2-}" = -p ] && [ "\${4-}" = --value ] && [ -f "$T/state/\$5.\$3" ] && cat "$T/state/\$5.\$3"
    ;;
  is-active)
    [ -f "$T/state/\$2.active" ] && cat "$T/state/\$2.active"
    ;;
  restart)
    shift
    for u in "\$@"; do
      echo "/user.slice/user-1000.slice/user@1000.service/audio.slice/\$u" > "$T/state/\$u.ControlGroup"
    done
    ;;
esac
exit 0
STUB
chmod +x "$T/systemctl"

AUDIO="pipewire.service wireplumber.service pipewire-pulse.service filter-chain.service"
export STUDIO_CPUS_SYSTEMCTL="$T/systemctl"
export XDG_CONFIG_HOME="$T/cfg"
export CYPHERDJ_SYSFS_CPU="$T/cpu"
export CYPHERDJ_STUDIO_CPUS="0-3 8-11"

base() { # the state of 2026-12-20
  rm -rf "$T/state" "$T/calls" "$T/cfg"
  mkdir -p "$T/state"
  local s u
  for s in app.slice background.slice cypherdj-vorbereitung.slice; do echo "4-7 12-15" > "$T/state/$s.AllowedCPUs"; done
  for u in $AUDIO; do echo "/user.slice/user-1000.slice/user@1000.service/session.slice/$u" > "$T/state/$u.ControlGroup"; done
  : > "$T/state/session.slice.AllowedCPUs"
  echo active > "$T/state/cypherdj-kern.service.active"
}
run() { OUT=$(bash "$SCRIPT" "$@" 2>"$T/err"); RC=$?; }
changing() { local n; n=$(grep -cE 'set-property|daemon-reload|restart' "$T/calls" 2>/dev/null); echo "${n:-0}"; }
zeile() { # $1 label, $2 text, $3 status, $4 item: a line STATUS<TAB>ITEM<TAB>... must exist
  if grep -q "^$3"$'\t'"$4"$'\t' <<<"$2"; then ok "$1: $3 $4"; else fehl "$1: no '$3 $4' line in: $2"; fi
}
nolines() { # $1 label, $2 text, $3 pattern (extended regex) that must match no line
  if grep -qE "$3" <<<"$2"; then fehl "$1: unexpected line matching '$3' in: $2"; else ok "$1: no line matching '$3'"; fi
}
dropins() { local u n=0; for u in $AUDIO; do
    [ "$(cat "$T/cfg/systemd/user/$u.d/60-studio-cpus.conf" 2>/dev/null)" = $'[Service]\nSlice=audio.slice' ] && n=$((n + 1)); done; echo "$n"; }

[ -f "$SCRIPT" ] || { fehl "studio_cpus.sh is missing"; echo "FEHL: $FEHL point(s) failed"; exit 1; }

# C1
base
run check
gleich "C1 exit" "$RC" 1
zeile C1 "$OUT" DRIFT audio-units
zeile C1 "$OUT" DRIFT session.slice
zeile C1 "$OUT" OK app.slice
zeile C1 "$OUT" OK background.slice
zeile C1 "$OUT" OK cypherdj-vorbereitung.slice
gleich "C1 no state-changing call" "$(changing)" 0

# C1b show exits 0 with the same lines
run show
gleich "C1b show exit" "$RC" 0
zeile C1b "$OUT" DRIFT session.slice

# C2
base
run apply
gleich "C2 exit" "$RC" 3
gleich "C2 drop-ins" "$(dropins)" 4
gleich "C2 daemon-reload once" "$(grep -c daemon-reload "$T/calls")" 1
nicht "C2" "$(cat "$T/calls")" "restart"
zeile C2 "$OUT" BLOCKED session.slice
hat "C2" "$OUT" "audio server still in session.slice"
nicht "C2 session.slice untouched" "$(cat "$T/calls")" "set-property session.slice"

# C3
base
run apply --restart-audio
gleich "C3 exit" "$RC" 3
nicht "C3" "$(cat "$T/calls")" "restart"
zeile C3 "$OUT" BLOCKED audio-units
hat "C3" "$OUT" "studio kern is active"

# C4
base
echo inactive > "$T/state/cypherdj-kern.service.active"
run apply --restart-audio
gleich "C4 exit" "$RC" 0
CALLS=$(cat "$T/calls")
for u in $AUDIO; do hat "C4 restart" "$(grep restart <<<"$CALLS")" "$u"; done
hat "C4" "$CALLS" "set-property session.slice AllowedCPUs=4-7 12-15"
gleich "C4 drop-ins" "$(dropins)" 4
nolines "C4" "$OUT" '^(BLOCKED|DRIFT)'

# C5 (the state after C4, a second apply; the stub does not apply set-property, so the new session.slice list is set by hand)
rm -f "$T/calls"
echo "4-7 12-15" > "$T/state/session.slice.AllowedCPUs"
run apply
gleich "C5 exit" "$RC" 0
nolines "C5 only OK lines" "$OUT" '^(DONE|DRY|DRIFT|BLOCKED)'
zeile C5 "$OUT" OK audio-units
zeile C5 "$OUT" OK session.slice
gleich "C5 no state-changing call" "$(changing)" 0
# and check agrees
run check
gleich "C5 check exit" "$RC" 0

# C6 (undo after an apply)
rm -f "$T/calls"
run undo
gleich "C6 exit" "$RC" 0
hat "C6" "$(cat "$T/calls")" "set-property session.slice AllowedCPUs="
nicht "C6" "$(cat "$T/calls")" "restart"
gleich "C6 drop-ins gone" "$(dropins)" 0
[ ! -d "$T/cfg/systemd/user/pipewire.service.d" ] && ok "C6 empty .d folder removed" || fehl "C6 .d folder is still there"
hat "C6" "$OUT" "next restart"

# C7
base
run apply --dry-run
gleich "C7 exit" "$RC" 3
[ ! -e "$T/cfg" ] && ok "C7 nothing created under the config home" || fehl "C7 created: $(find "$T/cfg")"
gleich "C7 no state-changing call" "$(changing)" 0
hat "C7" "$OUT" "DRY"
base
echo inactive > "$T/state/cypherdj-kern.service.active"
run apply --dry-run --restart-audio
gleich "C7b exit" "$RC" 0
gleich "C7b no state-changing call" "$(changing)" 0
[ ! -e "$T/cfg" ] && ok "C7b nothing created under the config home" || fehl "C7b created: $(find "$T/cfg")"
hat "C7b" "$OUT" "set-property session.slice AllowedCPUs=4-7 12-15"
base
run undo --dry-run
gleich "C7c no state-changing call" "$(changing)" 0

# C8
base
: > "$T/state/app.slice.AllowedCPUs"
run check
gleich "C8 exit" "$RC" 1
zeile C8 "$OUT" DRIFT app.slice
run apply
hat "C8" "$(cat "$T/calls")" "set-property app.slice AllowedCPUs=4-7 12-15"
nicht "C8 other slices untouched" "$(cat "$T/calls")" "set-property background.slice"
zeile C8 "$OUT" DONE app.slice

# C9
base
CYPHERDJ_STUDIO_CPUS="0-15" run apply
gleich "C9 exit" "$RC" 2
zeile C9 "$OUT" BLOCKED studio-set
gleich "C9 no state-changing call" "$(changing)" 0
[ ! -e "$T/cfg" ] && ok "C9 nothing written" || fehl "C9 created: $(find "$T/cfg")"
for m in show check undo; do
  base
  CYPHERDJ_STUDIO_CPUS="0-15" run "$m"
  gleich "C9 $m exit" "$RC" 2
  gleich "C9 $m no state-changing call" "$(changing)" 0
done
base
CYPHERDJ_STUDIO_CPUS="0-3;x" run apply
gleich "C9b malformed exit" "$RC" 2
zeile C9b "$OUT" BLOCKED studio-set

# C10
base
echo "4-7,12-15" > "$T/state/app.slice.AllowedCPUs"
run check
zeile C10 "$OUT" OK app.slice

# usage
run bogus
gleich "usage exit" "$RC" 2

echo
[ "$FEHL" = 0 ] && { echo "all points OK"; exit 0; }
echo "FEHL: at least one point failed"; exit 1
