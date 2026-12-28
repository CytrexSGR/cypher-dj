#!/usr/bin/env bash
# Runs the instruments workspace tests for alles.sh (suite instruments): usage alles_cargo.sh <instruments dir> <parallel crates> <build jobs>
#   1. build every test binary once: ONE `cargo test --workspace --no-run --message-format=json`, whose artifact lines name every test
#      executable and its package (a per-target `cargo test -p X --test Y` would compile again: other feature unification, and the parallel
#      cargos would queue on the build directory lock)
#   2. run those executables directly, side by side, with the package dir as cwd (the way cargo runs them) and a few test threads; the output of
#      one binary stays together in the log; the doc tests run once as `cargo test --workspace --doc`, as one more job of the pool
#   3. run the timing-asserting tests alone with one test thread, after the parallel pass (their budgets are a share of real time): their two binaries
#      are executed directly again
#   alles_cargo.sh --rerun <instruments dir> <spec file>: the flaky retry. Every line of the spec file is `dir|executable|test name`; the executables are
#   run again (no build), one at a time, one test thread, only those names (--exact). Same output format. Exit 0 only if every one passed.
#   A binary that cannot start, dies by a signal or prints no "test result:" line makes the run red (never 0 tests).
# Prints the usual cargo output, so alles_report.py reads it like a plain `cargo test --workspace`. Exit 0 only if every step passed.
SYSROOT_LIB="$(rustc --print sysroot)/lib"
# runs one executable like cargo does: package dir as cwd, CARGO_MANIFEST_DIR, the library path of the deps
fuehre_aus() { local d=$1 exe=$2; shift 2
  ( cd "$d" && CARGO_MANIFEST_DIR="$d" LD_LIBRARY_PATH="$(dirname "$exe"):$SYSROOT_LIB${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}" "$exe" "$@" ); }
if [ "${1:-}" = "--rerun" ]; then
  [ -n "${2:-}" ] && [ -f "${3:-}" ] || { echo "usage: alles_cargo.sh --rerun <instruments dir> <spec file>" >&2; exit 2; }
  cd "$2" || exit 2
  rc=0
  while IFS='|' read -r d exe; do
    namen=(); while IFS='|' read -r d2 exe2 name; do [ "$exe2" = "$exe" ] && namen+=("$name"); done < "$3"
    echo "     Running $exe  [cwd=$d]"
    fuehre_aus "$d" "$exe" --test-threads=1 --exact "${namen[@]}" > "${TMPDIR:-/tmp}/rerun.$$.log" 2>&1; r=$?
    cat "${TMPDIR:-/tmp}/rerun.$$.log"
    { [ $r = 0 ] && grep -q "^test result: " "${TMPDIR:-/tmp}/rerun.$$.log"; } || { echo "alles_cargo: rerun of $exe failed or printed no result (exit $r)"; rc=1; }
    rm -f "${TMPDIR:-/tmp}/rerun.$$.log"
  done < <(cut -d'|' -f1,2 "$3" | sort -u)
  exit $rc
fi
cd "$1" || exit 2
# CI only: cargo bakes env!("CARGO_MANIFEST_DIR") into the test binaries, and it takes it from getcwd(). The runner gives every job a new checkout path, while the
# cargo target volume (and the mtime manifest below) outlive the job: binaries kept as fresh would point at the path of an earlier, deleted job. im_container.sh
# therefore mounts the checkout (and the target volume) a second time at a path that is the same in every job (CDJCI_REPO_FIXED); cargo runs from there.
# A bind mount, not a symlink: getcwd() returns the real path. Never on a developer tree (needs CDJCI_CONTAINER=1); without the mount nothing changes.
if [ "${CDJCI_CONTAINER:-}" = 1 ] && [ -n "${CDJCI_REPO_FIXED:-}" ] && [ -d "$CDJCI_REPO_FIXED" ]; then
  wurzel_echt=$(cd -P "${CDJCI_REPO_REAL:-/nonexistent}" 2>/dev/null && pwd -P); hier_echt=$(pwd -P)
  case "$hier_echt/" in "$wurzel_echt"/*) [ -d "$CDJCI_REPO_FIXED${hier_echt#"$wurzel_echt"}" ] && cd -P "$CDJCI_REPO_FIXED${hier_echt#"$wurzel_echt"}" ;; esac
fi
PAR=${2:-4}; BAU=${3:-4}
export CARGO_NET_OFFLINE=true
# tests whose assertion is a time budget: they must not share the machine with the rest of the pass
ZEIT=(kosten_je_stimme sechzehn_treffer_gleichzeitig_weit_unter_echtzeit no_graph_has_a_block_far_above_its_settled_cost)
ZEIT_BINARIES=(baukasten_dsp/drum_synth baukasten_dsp/trommeln hall_ffi/bk_block_budget)   # package/test file they live in (modular_dsp/tests, reverb_ffi/tests)

# CI only (im_container.sh sets CDJCI_CONTAINER=1; never on a developer's studio tree): give the tracked files of the workspace stable mtimes before cargo runs.
# Cargo decides "dirty" by comparing source mtimes with its fingerprint, and a fresh checkout stamps every file with the checkout time, so every job rebuilt
# all workspace crates. Rule, with a manifest (sha256 and mtime per file) kept in the target folder, which is the cargo-target volume and so outlives the job:
# a file whose content equals the manifest entry gets the mtime the manifest recorded (older than the build that used it: cargo sees it as fresh); a new or
# changed file gets the current time (newer than every earlier build: cargo rebuilds exactly what depends on it); no manifest (first run, new volume): everything
# gets the current time, i.e. a full rebuild. A fixed old stamp or the commit time (a shallow checkout has one commit time for all files) would be unsafe or useless.
# The manifest is written before the build, so a failed build keeps the mtimes it assigned. Any problem here only costs the speed-up, never correctness.
normiere_mtimes() {
  git -C "$1" rev-parse --is-inside-work-tree >/dev/null 2>&1 || { echo "alles_cargo: mtime normalising skipped (not a git checkout)"; return 0; }
  python3 - "$1" "${CARGO_TARGET_DIR:-$1/target}/.cdjci-mtimes.tsv" <<'PY' || echo "alles_cargo: mtime normalising failed, cargo may rebuild more than needed"
import sys, os, hashlib, subprocess, time
wurzel, manifest = sys.argv[1], sys.argv[2]
jetzt = time.time()
alt = {}
try:
    for z in open(manifest, encoding="utf-8", newline="\n"):
        z = z.rstrip("\n")
        if z.count("\t") >= 2:
            h, t, pfad = z.split("\t", 2)
            alt[pfad] = (h, float(t))
except OSError:
    pass
liste = subprocess.run(["git", "-C", wurzel, "ls-files", "-z", "--", "."], check=True, capture_output=True).stdout.split(b"\0")
neu, behalten, geaendert = {}, 0, 0
for b in liste:
    if not b:
        continue
    pfad = os.fsdecode(b)
    voll = os.path.join(wurzel, pfad)
    if os.path.islink(voll) or not os.path.isfile(voll):
        continue
    with open(voll, "rb") as f:
        h = hashlib.sha256(f.read()).hexdigest()
    if pfad in alt and alt[pfad][0] == h:
        t = alt[pfad][1]
        behalten += 1
    else:
        t = jetzt
        geaendert += 1
    os.utime(voll, (t, t))
    neu[pfad] = (h, t)
os.makedirs(os.path.dirname(manifest), exist_ok=True)
tmp = manifest + ".tmp"
with open(tmp, "w", encoding="utf-8", newline="\n") as f:
    for pfad in sorted(neu):
        f.write("%s\t%.6f\t%s\n" % (neu[pfad][0], neu[pfad][1], pfad))
os.replace(tmp, manifest)
print("alles_cargo: mtimes normalised: %d files kept their old mtime, %d new or changed" % (behalten, geaendert))
PY
}
[ "${CDJCI_CONTAINER:-}" = 1 ] && normiere_mtimes "$PWD"

TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
cargo test --workspace --no-run --jobs "$BAU" --message-format=json > "$TMP/artefakte.json" || { echo "alles_cargo: the build of the test binaries failed" >&2; exit 1; }
# one job per test executable (every tests/*.rs binary, the lib's unit tests, each bin's unit tests): the biggest crate has one binary of 3 minutes
# but 15 minutes of binaries in all, so a job per crate would be bounded by the crate, not by the longest binary. Format: index|package|name|dir|exe
JOBS_LISTE=$(python3 - "$TMP/artefakte.json" <<'PY'
import sys, json, os
zuerst = ["beispiele_konvention", "bk_zuruecksetzen_alle", "synth_poly", "synth_neuro", "bass_banddrive", "synth_mono"]   # longest first, the pool fills the gaps
jobs, gesehen = [], set()
for z in open(sys.argv[1]):
    if not z.startswith("{"):
        continue
    m = json.loads(z)
    if m.get("reason") != "compiler-artifact" or not m.get("profile", {}).get("test") or not m.get("executable"):
        continue
    exe = m["executable"]
    if exe in gesehen:
        continue
    gesehen.add(exe)
    pid = m["package_id"]
    frag = pid.rsplit("#", 1)[-1]
    paket = frag.split("@")[0] if "@" in frag else pid.rsplit("#", 1)[0].rstrip("/").rsplit("/", 1)[-1]
    jobs.append((paket, m["target"]["name"], os.path.dirname(m["manifest_path"]), exe))
jobs.sort(key=lambda j: (zuerst.index(j[1]) if j[1] in zuerst else len(zuerst), j[0], j[1]))
for i, (pk, n, d, exe) in enumerate(jobs):
    print(f"{i}|{pk}|{n}|{d}|{exe}")
PY
) || exit 1
[ -n "$JOBS_LISTE" ] || { echo "alles_cargo: the build named no test executable" >&2; exit 1; }
ZEIT_LAUF=()   # the executables of the timing tests, found by package and name
while IFS='|' read -r i pk n d exe; do
  for b in "${ZEIT_BINARIES[@]}"; do [ "$pk/$n" = "$b" ] && ZEIT_LAUF+=("$d|$exe"); done
done <<< "$JOBS_LISTE"
[ "${#ZEIT_LAUF[@]}" = "${#ZEIT_BINARIES[@]}" ] || { echo "alles_cargo: the timing test binaries (${ZEIT_BINARIES[*]}) were not built" >&2; exit 1; }

skip=(); for t in "${ZEIT[@]}"; do skip+=(--skip "$t"); done
lauf() { local n=$1 d=$2 exe=$3 r
  echo "     Running $exe  [cwd=$d]" > "$TMP/$n.log"
  RUST_TEST_THREADS=${TESTFAEDEN:-4} fuehre_aus "$d" "$exe" "${skip[@]}" >> "$TMP/$n.log" 2>&1; r=$?
  if [ $r = 0 ] && ! grep -q "^test result: " "$TMP/$n.log"; then echo "alles_cargo: $exe printed no 'test result:' line, counted as failed" >> "$TMP/$n.log"; r=1; fi
  echo $r > "$TMP/$n.rc"; }
doc() {
  RUST_TEST_THREADS=${TESTFAEDEN:-4} cargo test --workspace --doc --no-fail-fast --jobs 1 -- "${skip[@]}" > "$TMP/doc.log" 2>&1; echo $? > "$TMP/doc.rc"; }
rc=0
# the doc tests go first: they compile per test, the slowest part besides the biggest binaries
doc &
while IFS='|' read -r i pk n d exe; do
  while [ "$(jobs -rp | wc -l)" -ge "$PAR" ]; do wait -n; done
  lauf "$i" "$d" "$exe" &
done <<< "$JOBS_LISTE"
wait
while IFS='|' read -r i pk n d exe; do cat "$TMP/$i.log"; [ "$(cat "$TMP/$i.rc")" = 0 ] || rc=1; done <<< "$JOBS_LISTE"
cat "$TMP/doc.log"; [ "$(cat "$TMP/doc.rc")" = 0 ] || rc=1

# the timing tests: only their test binaries, only these names, one test thread
for e in "${ZEIT_LAUF[@]}"; do
  echo "     Running ${e#*|} (timing tests)  [cwd=${e%%|*}]"
  fuehre_aus "${e%%|*}" "${e#*|}" --test-threads=1 "${ZEIT[@]}" > "$TMP/zeit.log" 2>&1; r=$?
  cat "$TMP/zeit.log"
  { [ $r = 0 ] && grep -q "^test result: " "$TMP/zeit.log"; } || { echo "alles_cargo: timing test run failed or printed no result (exit $r)" ; rc=1; }
done
exit $rc
