#!/usr/bin/env bash
# erster_stick.sh <target-folder> <export_main.ts arguments...>
# Runs the folder-mode export (djk/cdj/export_main.ts) as a transient user unit with the properties of spec 4.5.3, so a run that decodes audio
# can never take memory or CPU from a studio that plays: MemoryMax=1G, no swap, CPUWeight=20, Nice=15, idle IO class, a hard time cap, one worker,
# one track at a time, a Node heap well below the unit cap (ffmpeg children run inside the same unit).
# Start it only while no deck plays and no arrangement runs (the page's music gate arrives with the run area; here it is the caller's rule).
# The unit starts with an empty environment: every CYPHERDJ_* variable of the caller is handed over by name (values never appear on a command line).
# Environment: CDJ_LAUFZEIT_S hard time cap in seconds (default 3600). Exit code: the one of the export (0 done, 1 refused, 2 usage error).
# Example: erster_stick.sh ./stick-1 --sha <sha> --sha <sha> --cache ./stick-1-welle
set -eu
HIER=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
MAIN="$HIER/../export_main.ts"
if [ "$#" -lt 2 ]; then
  echo "usage: erster_stick.sh <target-folder> (--sha <sha> ...)|(--liste <slug> ...) [--ohne-raster] [--cache <folder>] [--datum YYYY-MM-DD]" >&2
  exit 2
fi
ZIEL=$(realpath -m -- "$1")
shift
# a relative --cache would resolve inside the unit's working directory, which is the caller's: make it absolute here, like the target
ARGS=()
while [ "$#" -gt 0 ]; do
  if [ "$1" = "--cache" ] && [ "$#" -ge 2 ]; then ARGS+=("$1" "$(realpath -m -- "$2")"); shift 2; else ARGS+=("$1"); shift; fi
done
ENVS=()
while IFS= read -r name; do ENVS+=(-E "$name"); done < <(compgen -e | grep '^CYPHERDJ_' || true)
exec systemd-run --user --wait --collect --pipe --quiet \
  --unit "cdj-erster-stick-$$" --working-directory="$PWD" \
  -p MemoryMax=1G -p MemorySwapMax=0 -p CPUWeight=20 -p Nice=15 -p IOSchedulingClass=idle -p "RuntimeMaxSec=${CDJ_LAUFZEIT_S:-3600}" \
  -E PATH "${ENVS[@]}" \
  node --max-old-space-size=512 "$MAIN" --ordner "$ZIEL" "${ARGS[@]}"
