#!/usr/bin/env bash
# test_box.sh [-m MEM] [--] CMD...   runs a test command sealed off from the computer, from inside a worktree; exit code of CMD.
# Inside: a network of its own (every port is free, the live studio cannot be reached), its own /tmp, /dev/shm, /run/user and /dev (no sound card,
# no controller), the owner's settings and works hidden, everything read only except the worktree you stand in and /tmp/claude-<uid>. No instance
# letter to agree on, nothing left behind. Memory cap MEM (default 3G), nice 19. At most MAX boxes at once on this machine, over all callers
# (flock marks in /run/user/<uid>/cdj-box); a further one waits. Without bwrap or a systemd user manager (a container, another computer) CMD runs
# unboxed, as before, with one line on stderr. Not for tests that need a real core with sound (tools/tour/runner.py).
set -u
MAX=10
M=3G; [ "${1:-}" = -m ] && { M=$2; shift 2; }; [ "${1:-}" = -- ] && shift
[ $# -gt 0 ] || { sed -n '2,7p' "$0" >&2; exit 2; }
U=/run/user/$(id -u)
[ -d "$U/boxed" ] && exec "$@"   # inside a box already: sealed and counted
bus() { XDG_RUNTIME_DIR=${XDG_RUNTIME_DIR:-$U} "$@"; }
if ! bus systemd-run --user --scope --quiet true 2>/dev/null || ! bwrap --unshare-net --ro-bind / / true 2>/dev/null; then
  echo "test_box: no bwrap or no systemd user manager here, running unboxed" >&2
  exec "$@"
fi
W=$(git rev-parse --show-toplevel 2>/dev/null) || { echo "test_box: stand in a worktree" >&2; exit 2; }
[ "$W" -ef "$HOME/cypher-dj" ] && { echo "test_box: not in the live checkout" >&2; exit 2; }
T=$U/cdj-box; mkdir -p "$T"; t0=$SECONDS
while :; do for i in $(seq 1 "$MAX"); do exec 9>"$T/$i"; flock -n 9 && break 2; done; kill -0 "$PPID" 2>/dev/null || exit 1; sleep 0.4; done   # a dead caller gives up its place
[ $((SECONDS - t0)) -gt 5 ] && echo "test_box: waited $((SECONDS - t0)) s for a free box" >&2
hide=()
for d in "$HOME"/.config/cypherdj* "$HOME"/cypherdj* "$HOME"/.cache/cypherdj* "$HOME"/.local/share/cypherdj*; do
  [ -d "$d" ] && [ ! -L "$d" ] && hide+=(--tmpfs "$d")
done
s=$HOME/.local/share/cypherdj/surge-daten; [ -d "$s" ] && hide+=(--ro-bind "$s" "$s")   # installed factory patches (program data, not a work)
keep=(); s=/tmp/claude-$(id -u); [ -d "$s" ] && keep+=(--bind "$s" "$s")   # the agents' scratch folders
XDG_RUNTIME_DIR=${XDG_RUNTIME_DIR:-$U} exec systemd-run --user --scope --quiet -p MemoryMax="$M" -p MemorySwapMax=0 nice -n 19 \
  bwrap --unshare-net --unshare-pid --unshare-ipc --die-with-parent --new-session --ro-bind / / --dev /dev --proc /proc \
  --tmpfs /dev/shm --tmpfs /tmp "${keep[@]}" --tmpfs "$U" --dir "$U/boxed" "${hide[@]}" --bind "$W" "$W" \
  --setenv XDG_RUNTIME_DIR "$U" --setenv CYPHERDJ_TEST_INSTANZ "${CYPHERDJ_TEST_INSTANZ:-h}" --unsetenv TMPDIR \
  --unsetenv DBUS_SESSION_BUS_ADDRESS --unsetenv PULSE_SERVER --unsetenv PIPEWIRE_REMOTE --unsetenv DISPLAY --unsetenv WAYLAND_DISPLAY \
  --chdir "$PWD" "$@"
