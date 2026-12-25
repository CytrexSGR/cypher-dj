#!/usr/bin/env bash
# safety_stage.sh <new.deb> [result dir]
# Kill stage in a fresh Ubuntu KVM VM (the gate container has no systemd): install <new.deb> as `tester`, start test instance "a", kill -9 once
# each the page server, the leitstand, the core and an instrument host (kill_test.py --summary), prove no acknowledged change is lost.
# The VM boot block is vmlib.sh; the guest side is guest_kill.sh (with gast_lib.sh); the verdict is verdict_kill.py.
# Environment: CDJ_CI_DIR (default ~/cypherdj-ci), SMOKE_RELEASE (noble), VM_CPUS (8), VM_MEM (16G), SSH_PORT (2224; the smoke VM uses 2223),
# KEEP=1 (leave the VM running).
# Result: <result dir>/guest.log, kill_bericht.json, kill_bericht.md, verdict.txt (default <CDJ_CI_DIR>/out/safety/stage-<version>/).
# Exit 0 pass, 1 a kill lost data or a unit did not come back, 2 setup problem.
set -uo pipefail
HERE=$(cd "$(dirname "$(readlink -f "$0")")" && pwd)
NEW=${1:-}; [ -f "$NEW" ] || { echo "usage: $0 <new.deb> [result dir]" >&2; exit 2; }
NEW=$(realpath "$NEW")
VERSION=$(dpkg-deb -f "$NEW" Version) || { echo "safety_stage: not a .deb" >&2; exit 2; }
CI=${CDJ_CI_DIR:-$HOME/cypherdj-ci}
RES=$(realpath -m "${2:-$CI/out/safety/stage-$VERSION}"); mkdir -p "$RES"
export SSH_PORT=${SSH_PORT:-2224}
say() { echo "$*"; }
die() { echo "SETUP PROBLEM: $*"; echo "RESULT SETUP $*" > "$RES/verdict.txt"; exit 2; }
# shellcheck disable=SC1091
. "$HERE/vmlib.sh"

vm_boot
vm_copy "$NEW" "$HERE/guest_kill.sh" "$HERE/gast_lib.sh"
echo "kill stage: $(basename "$NEW") sha256 $(sha256sum "$NEW" | cut -c1-12), version $VERSION, VM ssh port $SSH_PORT"
vm "bash ~/guest_kill.sh '$(basename "$NEW")'" > "$RES/guest.log" 2>&1
GRC=$?
[ "$GRC" -le 2 ] || echo "guest script ended with rc $GRC"
for f in kill_bericht.json kill_bericht.md; do
  vm "cat ~/kill/out/$f" > "$RES/$f" 2>/dev/null || rm -f "$RES/$f"
done
[ "${KEEP:-0}" = 1 ] || vm_stop

python3 -I "$HERE/verdict_kill.py" "$RES" > "$RES/verdict.txt"
VRC=$?
cat "$RES/verdict.txt"
exit "$VRC"
