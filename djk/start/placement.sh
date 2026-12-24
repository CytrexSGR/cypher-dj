#!/usr/bin/env bash
# Placement of the transient studio units. Sourced by djk-start, djk-baustein, djk-demo, djk-insert, djk-instrumente and djk-stroeme.
#
#   placement_args <instance-letter-or-empty>   sets two global arrays:
#     SLICE       the placement of every transient unit of the caller (the name is a contract with the sourced generator.sh and the
#                 systemd-run lines, which read "${SLICE[@]}")
#     KERN_SLICE  the slice part only, used for the kern unit by djk-start
#   Both carry the private sound server of a test instance when the caller's environment names one, never for production.
#
# The production studio runs in its own user slice cypherdj.slice, beside app.slice (owner decision 2026-12-08): the machine holds app.slice
# and background.slice (browser, terminals, agents, tests) on the CPUs off the kern, so the studio must not sit in app.slice. A test instance
# stays in app.slice and, when a studio is loaded on the same machine, gets CPUAffinity= off the studio CPUs. The kern unit takes the slice
# part only, because its drop-in already sets CPUAffinity= and systemd merges repeated CPUAffinity= lines into a union.
# The studio set is CYPHERDJ_STUDIO_CPUS when that variable is set (test seam, may be empty), else the CPUAffinity of the loaded unit
# cypherdj-kern.service, else empty: a machine without a studio (the test runner) gets no CPU property at all.
# Return 0 on success (also when no CPU is left off the studio: a note, the units run unpinned), 2 on a malformed studio CPU list.

PLACEMENT_HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)

placement_args() {  # $1 instance letter, empty for production
  local letter=${1:-} set="" out rc free n sound=()
  SLICE=(); KERN_SLICE=()
  if [ -z "$letter" ]; then
    SLICE=(--slice=cypherdj.slice); KERN_SLICE=(--slice=cypherdj.slice)
    return 0
  fi
  # The own sound server of a test instance (tools/tour/private_sound.py): the units do not inherit the environment, so it is named here for all of them.
  # So is the slot of the holder (tools/tour/slots.py): it later stops only units that carry it.
  for n in PIPEWIRE_RUNTIME_DIR PULSE_SERVER CYPHERDJ_SLOT; do [ -n "${!n:-}" ] && sound+=("--setenv=$n=${!n}"); done
  SLICE=("${sound[@]}"); KERN_SLICE=("${sound[@]}")
  if [ -n "${CYPHERDJ_STUDIO_CPUS+x}" ]; then
    set=$CYPHERDJ_STUDIO_CPUS
  elif [ "$(systemctl --user show -p LoadState --value cypherdj-kern.service 2>/dev/null)" = loaded ]; then
    set=$(systemctl --user show -p CPUAffinity --value cypherdj-kern.service 2>/dev/null)
  fi
  [ -n "$set" ] || return 0
  [[ "$set" =~ ^[0-9,\ -]*$ ]] || { echo "placement: studio CPU list '$set' malformed. Nothing started." >&2; return 2; }
  out=$(python3 "$PLACEMENT_HERE/cores.py" --sysfs "${CYPHERDJ_SYSFS_CPU:-/sys/devices/system/cpu}" --free --meide "$set"); rc=$?
  case "$rc" in
    0) free=${out#FREE_CPUS=}; SLICE=(-p "CPUAffinity=$free" "${sound[@]}"); return 0;;
    3) echo "placement: note: instance $letter: no CPU outside the studio CPUs '$set', its units run unpinned" >&2; return 0;;
    *) return 2;;
  esac
}
