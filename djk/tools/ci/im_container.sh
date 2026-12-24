#!/usr/bin/env bash
# Runs a command inside the CI test container (localhost/cypherdj-test:latest).
#
#   djk/tools/ci/im_container.sh <cmd...>
#
# The repo checkout is mounted read-write at the same path it has on the host and is the working
# directory of the command. The container is removed afterwards and capped at CI_MEMORY (default 8g) of memory.
# CI_PIDS caps the processes and threads of the container (podman --pids-limit, default 32768: podman's own default of 2048 is far too low for the gate, see below).
# CI_CPUS caps the CPUs of the container (podman --cpus; unset: no cap). Parallel containers (ruhig_pakete.sh) use it so one cannot take the machine.
# CI_SCHRIFTEN: folder with the Noto Sans files, mounted as the UI font (block "The UI font" below).
# If the host has a CDI description of an NVIDIA GPU (/etc/cdi/nvidia.yaml) the GPU is passed in (CI_GPU=0 turns that off).
# Compiler and cargo caches are named volumes (cdjci-*), /dev/shm is CI_SHM (default 12g: the tests keep their instance folders there).
# The cargo target folder of the instruments workspace is a volume too, cdjci-cargo-target-<image id>: the name carries the id of the image, so a
# changed toolchain starts a fresh folder (the volumes of other images are removed). Cargo keys the workspace crates relative to the workspace
# root, so the registry and git crates stay built across jobs although every job has its own checkout path. The core build folder is NOT a volume:
# CMake refuses a cache made for another source path, and the runner gives every job a new path.
# CDJ_CI_CCACHE_VOLUME names the ccache volume (default cdjci-ccache); the count probe uses its own, so the gate's cache stays warm.
# CCACHE_BASEDIR (the checkout path) and CCACHE_NOHASHDIR make ccache keys independent of the per-job checkout path, so the cdjci-ccache volume hits across jobs;
# The checkout (and the target volume inside it) is mounted a second time at the fixed path /home/bau/repo (CDJCI_REPO_FIXED, CDJCI_REPO_REAL = the
# per-job path): cargo bakes env!("CARGO_MANIFEST_DIR") into test binaries, and the cached binaries would otherwise point at the deleted checkout of an
# earlier job; alles_cargo.sh runs cargo from the fixed path, so the path cargo sees is the same in every job.
# CDJCI_CONTAINER=1 tells alles_cargo.sh it runs in a CI checkout (mtime normalising for cargo).
# The image is only used, never built or changed here. The CI job calls this script, so a change of
# what CI runs is a change of the command in the workflow, not of this script.
set -eu
[ $# -ge 1 ] || { echo "usage: im_container.sh <cmd...>" >&2; exit 2; }
REPO=$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)
IMAGE=${CI_IMAGE:-localhost/cypherdj-test:latest}
MEM=${CI_MEMORY:-8g}
GPU=()
CPUS=()
[ -z "${CI_CPUS:-}" ] || CPUS=(--cpus "$CI_CPUS")
if [ "${CI_GPU:-1}" != 0 ] && [ -e /etc/cdi/nvidia.yaml ]; then GPU=(--device nvidia.com/gpu=all --security-opt=label=disable); fi
# Model weights are not in git (djk/workshop/gewichte is ignored): mounted read-only from CI_GEWICHTE.
GEW=()
G=${CI_GEWICHTE:-$HOME/cypherdj-ci/gewichte}
[ -d "$G" ] && GEW=(-v "$G:$REPO/djk/workshop/gewichte:ro")
# The Strudel sources (an external checkout, not in git) are mounted read-only where the generator looks for them (/home/bau/strudel).
STR=()
S=${CI_STRUDEL:-$HOME/strudel}
[ -d "$S" ] && STR=(-v "$S:/home/bau/strudel:ro")
# The UI font. The page uses `system-ui, sans-serif` and the page tests pin pixels (type chips 366 px, track rows, lane geometry), measured on the dev machines where
# that resolves to Noto Sans. The image has only DejaVu and Liberation (fonts-dejavu-*, Chrome's dependency), so there it resolves to DejaVu Sans, about 10 % wider:
# five page tests were red in CI and green on every dev machine (2026-12-17: chips 401 px instead of 366, the arrangement body squeezed to 64 px so the second lane
# was out of reach of the pointer). The Noto Sans files (four styles plus Math and Symbols: the page's arrows and operators fall back to them on a dev machine, and a different fallback font moved the
# transport row by a few px, enough to wrap its error text) are mounted read-only into the container, where fontconfig finds them under /usr/share/fonts.
# CI_SCHRIFTEN (default ~/cypherdj-ci/schriften) holds them; when it is missing it is filled from the host's own fonts-noto-core (the files are byte-identical on
# the dev machines and the runner). Changing the image instead would give a new image id and with it a cold cargo target volume (hours), so the image stays.
SCH=()
SD=${CI_SCHRIFTEN:-$HOME/cypherdj-ci/schriften}
if [ ! -s "$SD/NotoSans-Regular.ttf" ] && [ -s /usr/share/fonts/truetype/noto/NotoSans-Regular.ttf ]; then
  mkdir -p "$SD" && cp -f /usr/share/fonts/truetype/noto/NotoSans{-Regular,-Bold,-Italic,-BoldItalic,Math-Regular,Symbols-Regular,Symbols-Bold,Symbols2-Regular}.ttf "$SD"/ 2>/dev/null || true
fi
if [ -s "$SD/NotoSans-Regular.ttf" ]; then SCH=(-v "$SD:/usr/share/fonts/cdjci-noto:ro")
else echo "im_container: WARNING no Noto Sans (CI_SCHRIFTEN=$SD): the page tests measure with DejaVu Sans and five of them fail" >&2; fi
# Cache volume of the target folder, named after the image id (not the tag: `latest` moves). Without an id (stub, odd podman) a fixed suffix.
IH=$(podman image inspect --format '{{.Id}}' "$IMAGE" 2>/dev/null | head -n 1 | sed 's/^sha256://' | tr -cd 'a-f0-9' | cut -c1-12)
IH=${IH:-noid}
# "p2": layout generation 2 = the fixed in-container repo path /home/bau/repo. Test binaries bake env!("CARGO_MANIFEST_DIR") in, and cargo's
# fingerprint of a workspace member does not change with the absolute path, so binaries built under an older job path survived the switch
# (CI 238: NotFound under work/<old job>); a new name starts one cold target. Bump the generation whenever the path layout changes again.
TARGET_VOL="cdjci-cargo-target-p2-$IH"
# best effort: the target folders of earlier images are dead weight (several GB each); a volume in use is kept by podman
podman volume ls -q 2>/dev/null | grep '^cdjci-cargo-target-' | grep -vxF "$TARGET_VOL" | xargs -r podman volume rm >/dev/null 2>&1 || true
# No exec: this shell stays as the parent so a cancelled job (the runner sends TERM/INT and deletes the workdir) stops the container
# instead of leaving it running on the machine; podman stop sends TERM to the init, then KILL after 5 s.
NAME="cdjci-$$"
halt() { podman stop -t 5 "$NAME" >/dev/null 2>&1; exit 143; }
trap halt TERM INT HUP
# A trap does not run on KILL, and the runner of a cancelled job may kill the whole process group of the step: this shell dies, the container
# (under conmon, outside the group) runs on (t_41c45344). A guard in its own session outlives that and stops the container once this shell is gone.
setsid bash -c 'while kill -0 "$1" 2>/dev/null; do sleep 2; done; podman stop -t 5 "$2" >/dev/null 2>&1' im-container-waechter "$$" "$NAME" \
  </dev/null >/dev/null 2>&1 &
WAECHTER=$!
# The fixed test ports (instances a..m: 47100..60300) lie inside the ephemeral range 32768..60999: an outgoing loopback connect of any
# process could take one as its source port and a page test then fails with EADDRINUSE (CI 239, 241: whole files red, green on the rerun).
# The container has its own network namespace, so it reserves them itself, without root on the runner.
# podman gives a container 2048 pids (processes AND threads) unless told otherwise. One headless Chrome holds about 190 of them idle (measured on the runner: 6 Chromes = 1155,
# 12 = 2024), and the pool runs 8 page test files plus 11 page shards side by side in this one container: at the limit pthread_create / fork fail with EAGAIN in whatever starts
# a thread next (numpy import: KeyboardInterrupt, rustc: ICE in codegen, ffmpeg, node, Chrome itself), so unrelated suites go red (CI 265). Memory (--memory) is the real cap.
podman run --rm --init --userns=keep-id --memory "$MEM" --memory-swap "$MEM" --pids-limit "${CI_PIDS:-32768}" --shm-size "${CI_SHM:-12g}" "${CPUS[@]}" "${GPU[@]}" "${GEW[@]}" "${STR[@]}" "${SCH[@]}" \
  --name "$NAME" --ulimit nofile=65536:65536 \
  --sysctl net.ipv4.ip_local_reserved_ports=47000-60999 \
  -e CDJCI_CONTAINER=1 -e CDJCI_REPO_FIXED=/home/bau/repo -e "CDJCI_REPO_REAL=$REPO" -e "CCACHE_BASEDIR=$REPO" -e CCACHE_NOHASHDIR=1 \
  -v "${CDJ_CI_CCACHE_VOLUME:-cdjci-ccache}:/home/bau/.cache/ccache" -v cdjci-cargo-reg:/home/bau/.cargo/registry -v cdjci-cargo-git:/home/bau/.cargo/git \
  -v "$TARGET_VOL:$REPO/djk/instruments/target" \
  -v "$TARGET_VOL:/home/bau/repo/djk/instruments/target" -v "$REPO:/home/bau/repo" \
  -v "$REPO:$REPO" -w "$REPO" "$IMAGE" "$@" &
rc=0
wait $! || rc=$?   # a trap only runs between commands, so wait in the foreground of a background child; || keeps set -e from leaving before the cleanup
trap - TERM INT HUP
kill "$WAECHTER" 2>/dev/null   # the container ended by itself (--rm): nothing left to stop
exit $rc
