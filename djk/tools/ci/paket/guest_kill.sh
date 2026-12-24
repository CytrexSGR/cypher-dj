#!/usr/bin/env bash
# guest_kill.sh [deb file name]: the guest side of safety_stage.sh. Runs inside the package VM as `tester`, prints "K key=value" lines
# for the machine-readable result (judged by verdict_kill.py on the host); everything else is the log.
# Installs the package, starts test instance "a" (never the unsuffixed units), runs kill_test.py --summary against it, stops the instance.
# The guest has no Surge XT (it is not part of the package), so the instance starts the instrument hosts the package ships, exactly as
# `cypher-dj start` does without Surge (--melodie baukasten --bass rb338), and the fourth kill hits one of them (kill_test.py --host bass:
# unit wirt-bass, with its probe). The default host of the kill test (wirt-arr1, Surge) is not used here.
# Exit: the kill test's code (0 pass, 1 a change was lost or a unit did not come back, 2 setup unusable). A piece the kill test needs that the
# package lacks is a setup problem (exit 2), never a run with fewer than four kills.
set -uo pipefail
HIER=$(cd "$(dirname "$0")" && pwd)
DEB=${1:-}
# shellcheck disable=SC2012
[ -n "$DEB" ] || DEB=$(ls "$HOME"/*.deb 2>/dev/null | head -1)
DEB=$(basename "$DEB")
OPT=/opt/cypher-dj
INST=a
KILL_HOST=bass   # the instrument host of the fourth kill (kill_test.py --host); with --bass rb338 below
# shellcheck disable=SC1091
. "$HIER/gast_lib.sh"
k() { echo "K $1=$2"; }
setup_problem() { k setup_problem "$1"; exit 2; }
[ -f "$HOME/$DEB" ] || setup_problem "no package file $DEB in the guest"
k deb_sha256 "$(sha256sum "$HOME/$DEB" | cut -d' ' -f1)"

echo "== provisioning (as the smoke check: only pipewire, pipewire-pulse, wireplumber; the package pulls the rest)"
sudo apt-get update -qq >/dev/null 2>&1
sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq pipewire pipewire-pulse wireplumber >/dev/null 2>&1; k provision_rc $?
sudo loginctl enable-linger tester

echo "== install"
sudo DEBIAN_FRONTEND=noninteractive apt-get install -y "./$DEB" > /tmp/install.log 2>&1; rc=$?; k install_rc $rc
tail -3 /tmp/install.log
[ "$rc" = 0 ] || setup_problem "package install failed (rc $rc)"
k installed_version "$(dpkg-query -W -f='${Version}' cypher-dj)"

echo "== real-time fix and dummy sink"
sudo usermod -aG pipewire tester; sudo systemctl restart "user@$(id -u)"
for _ in $(seq 1 30); do systemctl --user is-active pipewire.socket >/dev/null 2>&1 && break; sleep 1; done
XDG_RUNTIME_DIR=/run/user/$(id -u); export XDG_RUNTIME_DIR
systemctl --user start pipewire.socket pipewire-pulse.socket wireplumber 2>/dev/null; sleep 3
pactl load-module module-null-sink sink_name=smoke_stumm channels=2 channel_map=front-left,front-right >/dev/null
pactl set-default-sink smoke_stumm

echo "== what the kill test needs must be in the package"
for p in "$OPT/djk/start/djk-start" "$OPT/djk/tools/kill_test.py" "$OPT/djk/start/djk-instrumente"; do
  [ -e "$p" ] || setup_problem "missing $p"
done

echo "== starter material for test instance $INST (kits, graphs: a fresh install has none, and djk-start refuses to start without a kit)"
"$OPT/djk/start/djk-starter" --instanz $INST > /tmp/starter.log 2>&1; k starter_rc $?
tail -3 /tmp/starter.log

echo "== start test instance $INST (instrument hosts without Surge XT: bass rb338, melody baukasten)"
"$OPT/djk/start/djk-start" --instanz $INST --strudel --instrumente --melodie baukasten --bass rb338 > /tmp/start.log 2>&1; START_RC=$?; k start_rc $START_RC
tail -5 /tmp/start.log
up=0
for _ in $(seq 1 60); do
  "$OPT/djk/start/djk-start" --zustand --instanz $INST > /tmp/zustand.log 2>&1 && { up=1; break; }
  sleep 2
done
cat /tmp/zustand.log
[ "$up" = 1 ] || setup_problem "instance $INST did not come up (djk-start rc $START_RC: $(tail -1 /tmp/start.log))"

echo "== kill test (fourth kill: the shipped $KILL_HOST host)"
mkdir -p "$HOME/kill/out"
k kill_host "$KILL_HOST"
python3 "$OPT/djk/tools/kill_test.py" --instanz $INST --host "$KILL_HOST" --ausgabe "$HOME/kill/out" --summary > "$HOME/kill/run.log" 2>&1; KRC=$?
k kill_rc $KRC
cat "$HOME/kill/run.log"
grep '^KILL ' "$HOME/kill/run.log" | while IFS= read -r line; do k kill_line "$line"; done
[ "$KRC" != 2 ] || k setup_problem "kill test setup unusable: $(tail -1 "$HOME/kill/run.log")"

echo "== stop test instance $INST"
"$OPT/djk/start/djk-stop" --instanz $INST > /tmp/stop.log 2>&1; k stop_rc $?
tail -3 /tmp/stop.log
exit "$KRC"
