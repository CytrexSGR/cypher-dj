#!/usr/bin/env bash
# The core build of a worktree in one command:   djk/tools/core_build.sh [target...]      (no target: cypherdj-kern)
#
# Folder djk/core/build with the settings of the big test (ci/prepare.sh), so compiler objects (ccache) and libhall_ffi.a (cargo_cache.py) are
# shared with every other worktree. Runs in a systemd scope with nice 19, on CPUs 4-7,12-15 when the machine has them (0-3 and 8-11 are the studio's).
# Last line: seconds, compiler cache hits of this build, and what the Rust library did. Exit status of the build.
set -u
ROOT=$(cd "$(dirname "$(readlink -f "$0")")/../.." && pwd)
B=$ROOT/djk/core/build
[ $# -gt 0 ] || set -- cypherdj-kern
RUN=(nice -n 19)
taskset -c 4-7,12-15 true 2>/dev/null && RUN+=(taskset -c 4-7,12-15)
systemd-run --user --scope --quiet true 2>/dev/null && RUN=(systemd-run --user --scope --quiet -p MemoryMax=6G "${RUN[@]}")
JOBS=$("${RUN[@]}" nproc)
[ "$JOBS" -le 8 ] || JOBS=8
export CARGO_BUILD_JOBS=$JOBS
LOG=$(mktemp) STATS=$(mktemp)
trap 'rm -f "$LOG" "$STATS"' EXIT
export CCACHE_STATSLOG=$STATS
START=$SECONDS
if [ ! -f "$B/build.ninja" ] || ! grep -q '^CMAKE_BUILD_TYPE:.*=Release$' "$B/CMakeCache.txt"; then
  "${RUN[@]}" cmake -S "$ROOT/djk/core" -B "$ROOT/djk/core/build" -G Ninja -DCMAKE_BUILD_TYPE=Release -DHALL_FFI_TARGET_DIR="$ROOT/djk/core/build/cargo" > "$LOG" 2>&1 \
    || { cat "$LOG"; echo "core_build: configure failed" >&2; exit 1; }
fi
"${RUN[@]}" ninja -C "$B" -j "$JOBS" "$@" 2>&1 | tee "$LOG"
STATUS=${PIPESTATUS[0]}
HITS=$(grep -cE '^(direct|preprocessed)_cache_hit$' "$STATS")
ALL=$(( HITS + $(grep -c '^cache_miss$' "$STATS") ))
RATE="ccache $HITS/$ALL hits"
[ "$ALL" -eq 0 ] || RATE="$RATE ($(( 100 * HITS / ALL )) %)"
RUST=$(sed -n 's/^cargo_cache: //p' "$LOG" | tail -1)
echo "core_build: $([ "$STATUS" -eq 0 ] && echo ok || echo FAILED) in $(( SECONDS - START )) s, $RATE${RUST:+, $RUST}"
exit "$STATUS"
