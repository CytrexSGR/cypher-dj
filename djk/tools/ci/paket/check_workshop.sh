#!/usr/bin/env bash
# check_workshop.sh <deb> [result dir]
# The further stage of the release check (Ubuntu 24.04 only): in a fresh VM the .deb is installed, `cypher-dj workshop` sets up preparation
# (PyTorch for the CPU, the models; about 450 MB) and one MP3 and one FLAC are prepared to READY through the page. The guest side is
# gast_workshop.sh. The wheels and models are kept in <CDJ_CI_DIR>/workshop-cache on the runner, copied into the VM and back, so a
# release does not download them again.
# Environment: CDJ_SKIP_WORKSHOP=1 leaves the stage out (exit 0, said in the result); otherwise like check_deb.sh (CDJ_CI_DIR, VM_CPUS,
# VM_MEM, SSH_PORT, KEEP). Result: <result dir>/workshop.txt, guest.log. Exit 0 all checks pass, 1 a check failed, 2 setup problem.
set -uo pipefail
HERE=$(cd "$(dirname "$(readlink -f "$0")")" && pwd)
DEB=${1:-}; [ -f "$DEB" ] || { echo "usage: $0 <deb> [result dir]" >&2; exit 2; }
DEB=$(realpath "$DEB")
VERSION=$(dpkg-deb -f "$DEB" Version) || { echo "pruefe_workshop: not a .deb" >&2; exit 2; }
CI=${CDJ_CI_DIR:-$HOME/cypherdj-ci}
RES=$(realpath -m "${2:-$CI/out/workshop-$VERSION}"); mkdir -p "$RES"
say() { echo "$*" | tee -a "$RES/workshop.txt"; }
: > "$RES/workshop.txt"
die() { say "SETUP PROBLEM: $*"; exit 2; }
if [ "${CDJ_SKIP_WORKSHOP:-0}" = 1 ]; then say "SKIPPED: CDJ_SKIP_WORKSHOP=1, preparation was not checked"; exit 0; fi
SMOKE_RELEASE=noble
. "$HERE/vmlib.sh"
CACHE=$CI/workshop-cache; mkdir -p "$CACHE"

vm_boot
vm_copy "$DEB" "$HERE/gast_workshop.sh" "$HERE/synth_track.py" "$HERE/prepare_proof.py"
tar -C "$CACHE" -cf - . | vm 'mkdir -p wcache && tar -C wcache -xf -' || die "copying the wheel cache into the VM failed"
vm 'bash ~/gast_workshop.sh' > "$RES/guest.log" 2>&1
GRC=$?
[ "$GRC" -le 1 ] || say "guest script ended with rc $GRC"
# the cache comes back whatever the result: a finished download is not fetched again (files are checked by pip and by sha256)
vm 'tar -C wcache -cf - .' | tar -C "$CACHE" -xf - || say "note: the wheel cache could not be copied back"
[ "${KEEP:-0}" = 1 ] || vm_stop

fail=0
pruefe() {   # pruefe <key> <value> <what>
  if grep -qx "K $1=$2" "$RES/guest.log"; then say "PASS  $3"; else say "FAIL  $3"; fail=1; fi
}
pruefe install_rc 0 "apt install rc 0"
pruefe workshop_rc 0 "cypher-dj workshop rc 0"
pruefe workshop_status_rc 0 "cypher-dj workshop --status says ready"
pruefe workshop_again_fetched 0 "a second run does no step again"
pruefe scan_phase fertig "ADD FOLDER with tracks reads the folder"
pruefe scan_queued 2 "both tracks are in the preparation queue"
pruefe flac_status READY "the FLAC is READY in the track list"
pruefe mp3_status READY "the MP3 is READY in the track list"
pruefe prepare_rc 0 "both have the file a deck loads"
pruefe opt_not_root 0 "nothing in /opt/cypher-dj was written by the user"
grep '^K ' "$RES/guest.log" | sed 's/^K /  /' | tee -a "$RES/workshop.txt"
[ "$fail" = 0 ] && say "RESULT PASS" || say "RESULT FAIL"
exit "$fail"
