#!/usr/bin/env bash
# Prepares a fresh CI checkout for djk/tools/alles.sh. Run it inside the test image (djk/tools/ci/im_container.sh djk/tools/ci/prepare.sh):
# configures the core build folder (the build itself is alles.sh's job, with ccache) and installs the node packages that have a lockfile.
# Idempotent: what is there is kept, so a persistent workdir builds incrementally.
set -eu
REPO=$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)
cd "$REPO"
if [ ! -f djk/core/build/CMakeCache.txt ]; then
  cmake -S djk/core -B djk/core/build -G Ninja -DCMAKE_BUILD_TYPE=Release -DHALL_FFI_TARGET_DIR="$REPO/djk/core/build/cargo" > /dev/null
  echo "vorbereiten: core build folder configured"
fi
# Page tests render with djk/core/build/cypherdj-render and detect notes with djk/core/build/cypherdj-noten. The core suite builds them too,
# but the page suites start at the same time as the core suite in a fresh checkout and would find them missing: build both here, once
# (ccache and the cargo volume make a repeat cheap).
ninja -C djk/core/build -j"$(( $(nproc) / 2 ))" cypherdj-render cypherdj-noten > djk/core/build/vorbereiten-render.log 2>&1 \
  || { tail -20 djk/core/build/vorbereiten-render.log; exit 1; }
echo "vorbereiten: cypherdj-render and cypherdj-noten built"
# hall_render, the wet-only reverb program of the wave pre-verb: without it the wave page tests skip. Built into the cargo target volume,
# where hallRenderPfad() finds it as djk/instruments/target/release/hall_render; cargo runs from the fixed repo path like alles_cargo.sh,
# so the cached build of the volume stays valid across jobs.
if command -v cargo > /dev/null; then
  (cd "${CDJCI_REPO_FIXED:-$REPO}/djk/instruments" && cargo build --release -q -p hall_dsp --bin hall_render) > djk/core/build/vorbereiten-hall.log 2>&1 \
    || { tail -20 djk/core/build/vorbereiten-hall.log; exit 1; }
  echo "vorbereiten: hall_render built"
  # graph_render, the effect graph program of the riser sampler (character and tremolo): without it its colour tests skip
  (cd "${CDJCI_REPO_FIXED:-$REPO}/djk/instruments" && cargo build --release -q -p baukasten_dsp --bin graph_render) > djk/core/build/vorbereiten-graph.log 2>&1 \
    || { tail -20 djk/core/build/vorbereiten-graph.log; exit 1; }
  echo "vorbereiten: graph_render built"
  # preset_breed, the program behind the BREED key of the preset browser: without it its render test skips
  (cd "${CDJCI_REPO_FIXED:-$REPO}/djk/instruments" && cargo build --release -q -p baukasten_dsp --bin preset_breed) > djk/core/build/vorbereiten-breed.log 2>&1 \
    || { tail -20 djk/core/build/vorbereiten-breed.log; exit 1; }
  echo "vorbereiten: preset_breed built"
fi
# node_modules is reinstalled when it is missing or when the lockfile it was installed from has changed (a reused workdir keeps old packages).
for p in conductor contract hand; do
  if [ -f "djk/$p/package-lock.json" ]; then
    h=$(sha256sum "djk/$p/package-lock.json" | cut -c1-16)
    if [ ! -d "djk/$p/node_modules" ] || [ "$(cat "djk/$p/node_modules/.lock-sha" 2>/dev/null)" != "$h" ]; then
      rm -rf "djk/$p/node_modules"
      (cd "djk/$p" && npm ci --no-audit --no-fund --loglevel=error)
      echo "$h" > "djk/$p/node_modules/.lock-sha"
      echo "vorbereiten: djk/$p/node_modules installed"
    fi
  fi
done
# Several node tests and the catalogue builder start djk/workshop/.venv/bin/python (a dev checkout has that venv, a fresh clone does not):
# point it at the image's werkstatt venv. .venv/ is git-ignored.
if [ -n "${CYPHERDJ_PYTHON:-}" ] && [ ! -e djk/workshop/.venv/bin/python ]; then
  VENV_DIR=$(dirname "$(dirname "$CYPHERDJ_PYTHON")")
  rm -rf djk/workshop/.venv
  ln -s "$VENV_DIR" djk/workshop/.venv
  echo "vorbereiten: djk/workshop/.venv -> $VENV_DIR"
fi
