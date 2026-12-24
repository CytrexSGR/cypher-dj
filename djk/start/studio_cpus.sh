#!/usr/bin/env bash
# studio_cpus.sh: the user-level CPU layout of the workstation, in one place, with a check and a way back.
# Usage: studio_cpus.sh show|check|apply|undo [--dry-run] [--restart-audio]
#
# The layout keeps everything outside the studio off the studio CPUs (the "studio set": the CPUAffinity of cypherdj-kern.service, or
# CYPHERDJ_STUDIO_CPUS when set, or the production plan of cores.py when neither is known). "Off the studio" is the answer of
# `cores.py --free`. Three items:
#   1. app.slice, background.slice and cypherdj-vorbereitung.slice carry AllowedCPUs=<off-studio> (set by hand on 2026-12-08; apply only
#      repairs a drift).
#   2. audio-units: pipewire, wireplumber, pipewire-pulse and filter-chain move into their own audio.slice through a drop-in
#      60-studio-cpus.conf (Slice=audio.slice) under $XDG_CONFIG_HOME/systemd/user. audio.slice is created by this script: it has no unit
#      file, systemd makes it when the first unit names it, and it gets no CPU limit. The audio server must stay free to run on any CPU.
#   3. session.slice carries AllowedCPUs=<off-studio>. This is applied last, and only once no audio unit is still inside session.slice
#      (a cpuset there would move the PipeWire driver off the studio CPUs in the middle of playing).
#
# Output: one line per item on stdout, tab separated: STATUS<TAB>ITEM<TAB>WANT<TAB>HAVE. STATUS is OK, DRIFT, BLOCKED, DONE or DRY.
#   show   prints the lines, exit 0.        check   prints the lines, exit 0 when every item is OK, 1 on drift.
#   apply  repairs what drifted, in the order above. It never restarts a unit without --restart-audio, and it makes no state-changing
#          call when everything is already right. Exit 3 when a refusal (BLOCKED) was printed.
#   undo   session.slice AllowedCPUs= (empty value), removes the four drop-ins, daemon-reload. The audio units return to session.slice at
#          their next restart, which needs the studio stopped. Item 1 predates this script and is not touched.
#   --dry-run       every file write and every state-changing call (set-property, daemon-reload, restart) is printed as a DRY line.
#   --restart-audio restart the four audio units so that they join audio.slice. Refused (BLOCKED, exit 3) while the studio kern is active.
# Refusals: when no CPU is left outside the studio set (cores.py return 3) or the studio set is malformed (return 2), every mode stops
#   before any systemctl call with BLOCKED<TAB>studio-set and exit 2. An empty AllowedCPUs= means "all CPUs", so it is never written.
#
# Not part of the layout and not in the repo: the cpuset delegation to the user manager, /etc/systemd/system/user@.service.d/delegate-cpuset.conf.
# This script is run only by the steering instance with the owner's consent; the studio has to be stopped before --restart-audio.
# Environment (test seams): STUDIO_CPUS_SYSTEMCTL (default systemctl), XDG_CONFIG_HOME (default $HOME/.config), CYPHERDJ_STUDIO_CPUS,
#   CYPHERDJ_SYSFS_CPU (default /sys/devices/system/cpu). Every systemctl call is bounded by `timeout 10`.
set -uo pipefail
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" 2>/dev/null && pwd) || HERE=.
SYSCTL=${STUDIO_CPUS_SYSTEMCTL:-systemctl}
CFG=${XDG_CONFIG_HOME:-${HOME:-}/.config}
SYSFS=${CYPHERDJ_SYSFS_CPU:-/sys/devices/system/cpu}
SLICES=(app.slice background.slice cypherdj-vorbereitung.slice)
AUDIO=(pipewire.service wireplumber.service pipewire-pulse.service filter-chain.service)
DROPIN=60-studio-cpus.conf
BODY=$'[Service]\nSlice=audio.slice'

usage() { echo "usage: studio_cpus.sh show|check|apply|undo [--dry-run] [--restart-audio]" >&2; exit 2; }
MODE=""; DRY=0; RESTART=0
for a in "$@"; do
  case "$a" in
    --dry-run) DRY=1;;
    --restart-audio) RESTART=1;;
    show|check|apply|undo) [ -z "$MODE" ] && MODE=$a || usage;;
    *) usage;;
  esac
done
[ -n "$MODE" ] || usage

emit() { printf '%s\t%s\t%s\t%s\n' "$1" "$2" "$3" "${4-}"; }
sc() { timeout 10 "$SYSCTL" --user "$@"; }
val() { sc show -p "$1" --value "$2" 2>/dev/null; }   # one property of one unit

# CPU lists compared as sets: "4-7 12-15" equals "4-7,12-15".
norm() {
  local toks=() tok
  IFS=' ,' read -ra toks <<<"$1"
  for tok in "${toks[@]+"${toks[@]}"}"; do
    if [[ $tok =~ ^([0-9]+)-([0-9]+)$ ]]; then seq "${BASH_REMATCH[1]}" "${BASH_REMATCH[2]}"; else printf '%s\n' "$tok"; fi
  done | LC_ALL=C sort -u | tr '\n' ' '
}
same() { [ "$(norm "$1")" = "$(norm "$2")" ]; }
shown() { [ -n "$1" ] && printf '%s' "$1" || printf '(empty)'; }

# The studio set and the CPUs off it.
resolve_off() {
  local set="" out rc
  if [ -n "${CYPHERDJ_STUDIO_CPUS+x}" ]; then
    set=$CYPHERDJ_STUDIO_CPUS
  elif [ "$(val LoadState cypherdj-kern.service)" = loaded ]; then
    set=$(val CPUAffinity cypherdj-kern.service)
  fi
  out=$(python3 "$HERE/cores.py" --sysfs "$SYSFS" --free --meide "$set"); rc=$?
  if [ "$rc" -ne 0 ] || [[ $out != FREE_CPUS=?* ]]; then
    emit BLOCKED studio-set "off-studio CPUs" "none (cores.py return $rc)"
    exit 2
  fi
  OFF=${out#FREE_CPUS=}
}

RC=0
# One state-changing systemctl call: printed as DRY under --dry-run, else run. $1 item, $2 want, $3 have, rest: the arguments.
change() {
  local item=$1 want=$2 have=$3; shift 3
  if [ "$DRY" = 1 ]; then emit DRY "$item" "systemctl --user $*" "$have"; return 0; fi
  if sc "$@" >/dev/null 2>&1; then emit DONE "$item" "$want" "$have"; return 0; fi
  emit BLOCKED "$item" "$want" "systemctl $1 failed"; RC=3; return 1
}

dropin_path() { printf '%s/systemd/user/%s.d/%s' "$CFG" "$1" "$DROPIN"; }
dropin_ok() { local p; p=$(dropin_path "$1"); [ -f "$p" ] && [ "$(cat "$p")" = "$BODY" ]; }

# Reads the audio units: A_MISSING (units without a correct drop-in), A_BAD (units running in some other slice than audio.slice;
# a unit that is not running has an empty ControlGroup and is fine), A_SESSION (units whose ControlGroup is under session.slice).
audio_scan() {
  local u cg
  A_MISSING=(); A_BAD=(); A_SESSION=0
  for u in "${AUDIO[@]}"; do
    dropin_ok "$u" || A_MISSING+=("$u")
    cg=$(val ControlGroup "$u")
    [ -n "$cg" ] && [[ $cg != */audio.slice/* ]] && A_BAD+=("$u")
    [[ $cg == */session.slice/* ]] && A_SESSION=$((A_SESSION + 1))
  done
  return 0
}
audio_have() { echo "drop-ins $((${#AUDIO[@]} - ${#A_MISSING[@]}))/${#AUDIO[@]}, in audio.slice $((${#AUDIO[@]} - ${#A_BAD[@]}))/${#AUDIO[@]}"; }
audio_want() { echo "drop-ins ${#AUDIO[@]}/${#AUDIO[@]}, in audio.slice ${#AUDIO[@]}/${#AUDIO[@]}"; }

# show and check
report() {
  local drift=0 s have
  for s in "${SLICES[@]}"; do
    have=$(val AllowedCPUs "$s")
    if same "$have" "$OFF"; then emit OK "$s" "$OFF" "$(shown "$have")"; else emit DRIFT "$s" "$OFF" "$(shown "$have")"; drift=1; fi
  done
  audio_scan
  if [ ${#A_MISSING[@]} -eq 0 ] && [ ${#A_BAD[@]} -eq 0 ]; then emit OK audio-units "$(audio_want)" "$(audio_have)"
  else emit DRIFT audio-units "$(audio_want)" "$(audio_have)"; drift=1; fi
  have=$(val AllowedCPUs session.slice)
  if same "$have" "$OFF"; then emit OK session.slice "$OFF" "$(shown "$have")"; else emit DRIFT session.slice "$OFF" "$(shown "$have")"; drift=1; fi
  [ "$MODE" = check ] && [ "$drift" = 1 ] && return 1
  return 0
}

do_apply() {
  local s have u p wrote=0 moved=0 kern
  # 1. the three slices
  for s in "${SLICES[@]}"; do
    have=$(val AllowedCPUs "$s")
    if same "$have" "$OFF"; then emit OK "$s" "$OFF" "$(shown "$have")"
    else change "$s" "$OFF" "$(shown "$have")" set-property "$s" "AllowedCPUs=$OFF"; fi
  done
  # 2. audio units: drop-ins first, one daemon-reload, restart only when asked and allowed
  audio_scan
  for u in "${A_MISSING[@]+"${A_MISSING[@]}"}"; do
    p=$(dropin_path "$u")
    if [ "$DRY" = 1 ]; then emit DRY audio-units "write $p" "missing"
    elif mkdir -p "$(dirname "$p")" && printf '%s\n' "$BODY" > "$p"; then emit DONE audio-units "write $p" "missing"
    else emit BLOCKED audio-units "write $p" "write failed"; RC=3; continue; fi
    wrote=1
  done
  [ "$wrote" = 1 ] && change audio-units "daemon-reload" "drop-ins written" daemon-reload
  if [ ${#A_BAD[@]} -gt 0 ]; then
    if [ "$RESTART" = 1 ]; then
      kern=$(sc is-active cypherdj-kern.service 2>/dev/null)
      if [ "$kern" = active ]; then
        emit BLOCKED audio-units restart "studio kern is active"; RC=3
      else
        change audio-units "restart ${AUDIO[*]}" "${A_BAD[*]} not in audio.slice" restart "${AUDIO[@]}"
        if [ "$DRY" = 1 ]; then moved=1; else audio_scan; fi
      fi
    else
      emit DRIFT audio-units "$(audio_want)" "$(audio_have); restart needs --restart-audio"
    fi
  elif [ "$wrote" = 0 ]; then
    emit OK audio-units "$(audio_want)" "$(audio_have)"
  fi
  # 3. session.slice, only once no audio unit is inside it
  have=$(val AllowedCPUs session.slice)
  if same "$have" "$OFF"; then emit OK session.slice "$OFF" "$(shown "$have")"
  elif [ "$moved" = 0 ] && [ "$A_SESSION" -gt 0 ]; then
    emit BLOCKED session.slice "$OFF" "audio server still in session.slice"; RC=3
  else change session.slice "$OFF" "$(shown "$have")" set-property session.slice "AllowedCPUs=$OFF"; fi
}

do_undo() {
  local u p d
  change session.slice "AllowedCPUs=" "$(shown "$(val AllowedCPUs session.slice)")" set-property session.slice AllowedCPUs=
  for u in "${AUDIO[@]}"; do
    p=$(dropin_path "$u"); d=$(dirname "$p")
    [ -e "$p" ] || continue
    if [ "$DRY" = 1 ]; then emit DRY audio-units "remove $p" "present"
    elif rm -f "$p"; then rmdir "$d" 2>/dev/null; emit DONE audio-units "remove $p" "present"
    else emit BLOCKED audio-units "remove $p" "remove failed"; RC=3; fi
  done
  change audio-units "daemon-reload" "drop-ins removed" daemon-reload
  emit "$([ "$DRY" = 1 ] && echo DRY || echo DONE)" audio-units "audio units back in session.slice" "at their next restart, which needs the studio stopped"
}

resolve_off
case "$MODE" in
  show|check) report || exit 1;;
  apply) do_apply;;
  undo) do_undo;;
esac
exit "$RC"
