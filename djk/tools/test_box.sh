#!/usr/bin/env bash
# test_box.sh [-m MEM] [--] CMD...   runs a test command sealed off from the computer, from inside a worktree; exit code of CMD.
# Inside: a network of its own (every port is free, the live studio cannot be reached), its own /tmp, /dev/shm, /run/user and /dev (no sound card,
# no controller), no container daemon, the owner's settings and works hidden, everything real read only except the worktree you stand in. No
# instance letter to agree on, nothing left behind. Memory cap MEM (default 3G), nice 19. At most MAX boxes at once on this machine, over all callers
# (flock marks in /run/user/<uid>/cdj-box); a further one waits. Without bwrap or without a systemd user manager (a container, inside another
# sealer) CMD runs unboxed, with one line on stderr. Where both are there and the box still cannot be built, CMD does not run at all (exit 125).
# Not for tests that need a real core with sound (tools/tour/runner.py).
set -u
MAX=12   # measured 2026-12-24 on the 16-thread computer under foreign load: page files per minute 12.6 (8 boxes), 14.3 (10), 16.6 (12), 15.8 (14)
M=3G; [ "${1:-}" = -m ] && { M=$2; shift 2; }; [ "${1:-}" = -- ] && shift
[ $# -gt 0 ] || { sed -n '2,8p' "$0" >&2; exit 2; }
U=/run/user/$(id -u)
[ -d "$U/boxed" ] && exec "$@"   # inside a box already: sealed and counted
W=$(git rev-parse --show-toplevel 2>/dev/null)
[ "$W" -ef "$HOME/cypher-dj" ] && { echo "test_box: not in the live checkout" >&2; exit 2; }
# Only where there is no box to be had does the command run open. A box that is to be had and fails is an error: a test that passed against the
# real home folder, sound card and studio says nothing and may have changed them.
if ! command -v bwrap >/dev/null || [ ! -d "$U/systemd" ]; then
  echo "test_box: no bwrap or no systemd user manager here, running unboxed" >&2
  exec "$@"
fi
bus() { XDG_RUNTIME_DIR=${XDG_RUNTIME_DIR:-$U} "$@"; }
bus systemd-run --user --scope --quiet true 2>/dev/null && bwrap --unshare-net --ro-bind / / true 2>/dev/null ||
  { echo "test_box: bwrap or the systemd user manager does not answer, the command did not run" >&2; exit 125; }
[ -n "$W" ] || { echo "test_box: stand in a worktree" >&2; exit 2; }
T=$U/cdj-box; mkdir -p "$T"; t0=$SECONDS
while :; do for i in $(seq 1 "$MAX"); do exec 9>"$T/$i"; flock -n 9 && break 2; done; kill -0 "$PPID" 2>/dev/null || exit 1; sleep 0.4; done   # a dead caller gives up its place
[ $((SECONDS - t0)) -gt 5 ] && echo "test_box: waited $((SECONDS - t0)) s for a free box" >&2
# The home folder and ~/.config: a throwaway layer with every real entry read only on top, so a program may make a new file or folder there
# (headless Chrome makes its profile in ~/.config; it vanishes with the box) and nothing real can be written. The owner's works (cypherdj*) start
# empty, and so does ~/messungen (page tests save screenshots there).
hide=()
for o in "$HOME" "$HOME/.config"; do
  [ -d "$o" ] || continue
  hide+=(--tmpfs "$o")
  for e in "$o"/* "$o"/.[!.]*; do
    case "${e##*/}" in
      cypherdj*) [ -d "$e" ] && [ ! -L "$e" ] && hide+=(--dir "$e") ;;
      messungen | *-headless) hide+=(--tmpfs "$e") ;;
      *) if [ -L "$e" ]; then hide+=(--symlink "$(readlink "$e")" "$e"); elif [ -e "$e" ]; then hide+=(--ro-bind "$e" "$e"); fi ;;
    esac
  done
done
for d in "$HOME"/.config/cypherdj* "$HOME"/.cache/cypherdj* "$HOME"/.local/share/cypherdj* "$HOME"/.local/state/cypherdj*; do
  [ -d "$d" ] && [ ! -L "$d" ] && hide+=(--tmpfs "$d")
done
[ -S /run/docker.sock ] && hide+=(--ro-bind /dev/null /run/docker.sock)   # who reaches a container daemon owns the computer
# back, read only, what tests read below the hidden places: installed factory patches and one set of reference loops
for s in "$HOME/.local/share/cypherdj/surge-daten" "$HOME/messungen/2026-11-12-live-module/suno-ref"; do
  [ -d "$s" ] && hide+=(--ro-bind "$s" "$s")
done
keep=(); s=/tmp/claude-$(id -u); [ -d "$s" ] && keep+=(--ro-bind "$s" "$s")   # the agents' scratch folders, to read: other sessions live there
XDG_RUNTIME_DIR=${XDG_RUNTIME_DIR:-$U} exec systemd-run --user --scope --quiet -p MemoryMax="$M" -p MemorySwapMax=0 nice -n 19 \
  bwrap --unshare-net --unshare-pid --unshare-ipc --die-with-parent --new-session --ro-bind / / --dev /dev --proc /proc \
  --tmpfs /dev/shm --tmpfs /tmp "${keep[@]}" --tmpfs "$U" --dir "$U/boxed" "${hide[@]}" --bind "$W" "$W" \
  --setenv XDG_RUNTIME_DIR "$U" --setenv CYPHERDJ_TEST_INSTANZ "${CYPHERDJ_TEST_INSTANZ:-h}" --unsetenv TMPDIR \
  --unsetenv DBUS_SESSION_BUS_ADDRESS --unsetenv PULSE_SERVER --unsetenv PIPEWIRE_REMOTE --unsetenv DISPLAY --unsetenv WAYLAND_DISPLAY \
  --chdir "$PWD" "$@"
