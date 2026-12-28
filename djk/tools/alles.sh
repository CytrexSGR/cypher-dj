#!/usr/bin/env bash
# The test gate: runs every test suite of the project and writes a summary.
#
#   djk/tools/alles.sh [--repo DIR] [--nur suite,suite] [--ziel DIR] [--jobs N] [--langsam] [--betroffen [REF]] [--auch suite,suite] [--auch-dateien FILE] [--schmal] [--ohne-ruhig] [--paket N[/M]] [--liste]
#
# --repo   repo to test (default: the repo this script lives in). Needs the built core, the venvs and node_modules.
# --nur    only these suites (see --liste).
# --ziel   output folder (default ~/messungen/<yyyy-mm-dd>-alles/): <suite>.log and <suite>.meta per suite, SUMMARY.md.
# --langsam  the slow stage instead of the gate: exactly the tests labelled langsam (core: warp fuzz, long keylock and arrangement tests).
#          Run it when core changed (--betroffen does) and before a release candidate; the gate does not run them.
# --betroffen [REF]  only what the change against REF touches (default: merge base with origin/main; working tree included), chosen by
#          tools/betroffen.py: whole suites for core, instruments and start/, and only the test files that are changed or name the changed source
#          for the node and pytest suites. A change to CMake, a header, the contract, a lockfile or the gate itself runs the whole gate. When
#          core is touched the slow stage (core-langsam) does NOT run, like in the full gate; the nightly job runs it (--langsam). SUMMARY.md says what was selected. Exit codes as above.
# --auch suite,suite  with --betroffen: whole suites on top of the selection (the suites that failed in an earlier run of the branch: CI's red basis, see
#          ci/gruene_basis.sh). A suite the selection chose by files runs complete. Names as in --liste; ui-ruhig-N counts as ui-ruhig; an unknown name runs the whole gate.
# --auch-dateien FILE  with --auch: the failed test files of that earlier run (`suite<TAB>path`, see ci/sichere_ergebnis.sh): a node or pytest suite named in --auch that
#          has such files runs those files (with its own selection) instead of the whole suite; betroffen.py checks that they still exist, else the suite runs whole.
# --schmal  with --betroffen: the narrow page test selection for sources below djk/ui/areas (betroffen.py --schmal; the quick job of a branch). The folder gets an empty
#          file `schmal` when the selection was narrowed, so CI records the run as basis=delta (the full job on main then runs the wide selection itself).
# --jobs   size of the job pool (default: nproc). Suites run concurrently; every suite has a weight (the processes it keeps busy: core CORE_W =
#          CORE_J 8, instruments 8, ui-seite UI_W = TEST_J 8, core-dsp 4, shards 0, others 1); the pool fills first-fit: a suite starts as soon as its
#          weight fits, in list order. --jobs 1 runs one suite at a time, like the old gate.
# --ohne-ruhig  the pool and the flaky rerun without the quiet stage (core-ruhig, ui-ruhig, generator-ruhig): CI runs that stage afterwards in parallel containers.
# --paket N[/M]  only package N of M of the quiet stage (M defaults to $RUHIG_PAKETE, 4). Packages 1..M: the quiet page test files (djk/ui/tests/ruhig.txt) split
#          over M packages by their measured seconds (tools/alles_verteilen.py, suites ui-ruhig-1..M); package M+1 (the core package): core-ruhig and generator-ruhig, then its share of the page files too (ui-ruhig-M+1). Combines
#          with --betroffen (a package keeps only the files that selection chose) and --nur; with --liste it prints the suites of the package. Every package
#          is its own run with its own --ziel; djk/tools/ci/ruhig_pakete.sh starts them in parallel containers and merges the folders (alles_report.py --ziel A B ...).
# Each suite runs in its own systemd scope (MemoryMax=6G or its weight in GB if larger, CPUWeight=50) under nice -n 10 (core: nice 0, its tests assert real-time deadlines). The page
# suite runs its test files TEST_J at a time (default 8), every other suite one file at a time.
# Every node suite runs with --test-force-exit (a file that leaks a handle after its tests ended is killed at once instead of hanging until --test-timeout) and every pytest suite with --durations=25 (the 25 slowest tests land in <suite>.log).
# The suites that bind the live PipeWire graph (EXKLUSIV below) hold one lock ($ZIEL/.pipewire.lock): never two at once.
# Standalone CMake projects run as suites of their own in a temporary build folder: core-dsp (the DSP tests, which the core build leaves out), link, previewer
# and fallback (betroffen.py chooses them by path prefix). Not covered: the scripts that need a live PipeWire instance (fallback/tests/lauf*.sh, pruef_*.py,
# previewer/tests/measurement.py) and djk/core/tests/**/test_*.py (driven by ctest).
# Failures listed in djk/tools/quarantaene.txt are reported but do not fail the gate.
# Flaky retry: after the pool and the quiet stage, every failed unit (ctest test, pytest or node test file, cargo test) runs once more on the idle machine: the
# ctest, cargo and py-carla units one after the other first, then the node and pytest units side by side (RERUN_J at a time, default 6; each page shard keeps its own instance letter).
# Passes the second time: reported as flaky (SUMMARY.md section, flaky.txt, the job log), the gate stays green. Fails again: red. More than 30 failed units: no
# rerun, red (a breakage, not a flake). Crashed or not-run suites are never rerun. Shell suites and doc tests are not rerun.
# Exit 0: no failure outside quarantine and nothing skipped for load. 1: at least one failure. 2: usage. 3: no failure, but tests
# were skipped for load (the gate is not green).
set -u
SELF=$(readlink -f "${BASH_SOURCE[0]}")
HIER=$(dirname "$SELF")
REPO=$(cd "$HIER/../.." && pwd)
TEST_J=${TEST_J:-8}
JOBS=$(nproc 2>/dev/null || echo 4)
CORE_J=${CORE_J:-8}   # ctest -j of the core suite
# Weights in the job pool = the load a suite really puts on the machine (measured: the machine was 70 % idle from minute 10 with the old weights 8/8/8):
CORE_W=${CORE_W:-$CORE_J}   # core, core-langsam, core-ruhig: back at 8 = CORE_J (CI 5178: weight 6 let more suites run at once, mock_core 537 -> 957 s, ui-seriell-f 864 -> 1232 s)
UI_W=${UI_W:-$TEST_J}      # ui-seite: back at TEST_J for the same reason
# The serial page shards (ui-seriell-*) weigh 0 in the pool: a shard is one node process that mostly waits (receipt waits of a server without a core, poll loops, ports): on the
# runner twelve of them together held 3 to 4 of 32 cores (CI 7, ps), while twelve slots of weight 1 kept twelve other suites from starting, and the pool ended with the
# suites that had queued behind them (CI 242: py-workshop, ui-seite and hand-1 started 500 to 540 s late and ended the pool at 800 s; core and instruments took 496 s). With --jobs N
# (the caller sets a limit) a shard weighs 1 again, so --jobs 1 still runs one suite at a time.
SHARD_W=${SHARD_W:-0}
# The page server waits up to 4 s for a core's receipt (ui/areas/live/controls.ts warteQuittung); a shard has no core, so most waits ran into the full 4 s (a file of 320 s: 140 s
# measured with 1 s). CYPHERDJ_QUITTUNG_KAPPE_MS shortens that bound (and a maxMs of up to 4 s) in the shards; the stand-ins of the tests answer within milliseconds, and a
# test that wants a longer wait sets its own maxMs above 4 s. Not in ui-seite (its files run side by side, load makes their answers slower) and not in the quiet stage (timing).
QUITTUNG_KAPPE_MS=${QUITTUNG_KAPPE_MS:-1000}
LANGSAM=0
BETROFFEN=0
NUR=""
AUCH=""
AUCHD=""
SCHMAL=0
ZIEL=""
INTERN=""
# The serial page tests run in 12 shards, one per test instance letter a..h and j..m (letters are namespaces: port block, /dev/shm folder, lock file; the stack test takes
# the reserved letter i, CYPHERDJ_STAPEL_INSTANZ=i). tools/alles_verteilen.py splits djk/ui/tests/serial.txt over them. `--nur ui-seriell` runs all of them.
UI_SHARDS="ui-seriell-a ui-seriell-b ui-seriell-c ui-seriell-d ui-seriell-e ui-seriell-f ui-seriell-g ui-seriell-h ui-seriell-j ui-seriell-k ui-seriell-l ui-seriell-m"
# Start order for the 16 runner threads (CPUs 0-15 since the core split of 2026-12-12), filled first-fit by run_pool: the two weight-8 suites instruments and
# ui-seite take the 16 slots at once and the shards (weight 0) start beside them. Measured in CI 734 with the old strict order: core started at 778 s, ui-seite
# and the shards at 1191 s, pool 1799 s. Simulated for this order with first-fit: 1386 s (734) and 1336 s (743), a lower bound without the locks;
# py-workshop (about 760 s, weight 1) starts when ui-seite ends and is the critical path.
ALLE="instruments ui-seite py-workshop py-contract-1 core hand-1 hand-2 $UI_SHARDS py-tools-1 py-tools-2 py-tools-3 py-key_energy py-contract-2 \
py-sound start-sh generator conductor typen py-carla mock_core-1 mock_core-2 mock_core-3 py-starter cues cdj sendung core-hand core-dsp link previewer \
fallback py-bibliothek py-generator tools-node py-start loops py-testbench player_cli py-loops py-quellen py-vorbereitung py-structure_suggestion py-ablage \
py-inhalt py-hand_bruecke py-third_party net py-modular_dsp py-loose core-ruhig ui-ruhig generator-ruhig"
# The long single-process suites run in parts (tools/alles_parts.py: <base>-1..n, assigned by the seconds in tools/teile_zeiten.txt; betroffen.py and the reports keep the base names).
TEILBAR="mock_core py-contract py-tools hand"
# The slow stage (--langsam): the tests labelled langsam in core (warp fuzz and the other long ones, see the end of core/CMakeLists.txt). The gate leaves them out.
LANGSAM_SUITES="core-langsam"
# Run one after the other once the pool has drained: tests that assert real-time budgets or response windows fail when the other suites load the machine
# (core: ctest label ruhig; ui and generator: the files of tests/ruhig.txt).
NACH="core-ruhig ui-ruhig generator-ruhig"
# the package suites of the quiet page tests (--paket) belong to the quiet stage too
ist_nach() { case " $NACH " in *" $1 "*) return 0 ;; esac; case "$1" in ui-ruhig-[0-9]*) return 0 ;; esac; return 1; }
RUHIG_M=${RUHIG_PAKETE:-4}
PAKET=""
OHNE_RUHIG=0
# Suites that talk to the live PipeWire graph (clients, links, sinks): mutually exclusive.
EXKLUSIV="start-sh py-carla"
# core, core-langsam and core-ruhig share one build folder (ninja does not lock it) and one set of test resources: never two at once.
KERN_EXKLUSIV="core core-langsam core-ruhig"

usage() { sed -n '2,36p' "$SELF" | sed 's/^# \{0,1\}//' >&2; exit 2; }
while [ $# -gt 0 ]; do
  case "$1" in
    --repo) [ $# -ge 2 ] || usage; REPO=$(cd "$2" 2>/dev/null && pwd) || { echo "alles: no such repo folder: $2" >&2; exit 2; }; shift 2 ;;
    --jobs) [ $# -ge 2 ] || usage; case "$2" in ''|*[!0-9]*|0) echo "alles: --jobs needs a positive number" >&2; exit 2 ;; esac; JOBS=$2; SHARD_W=1; shift 2 ;;
    --nur) [ $# -ge 2 ] || usage; NUR=$2; shift 2 ;;
    --ziel) [ $# -ge 2 ] || usage; ZIEL=$2; shift 2 ;;
    --langsam) LANGSAM=1; shift ;;
    --liste) LISTE=1; shift ;;
    --betroffen) BETROFFEN=1; BASIS=""; if [ $# -ge 2 ] && [ "${2#-}" = "$2" ]; then BASIS=$2; shift; fi; shift ;;
    --auch) [ $# -ge 2 ] || usage; AUCH=$2; shift 2 ;;
    --auch-dateien) [ $# -ge 2 ] || usage; AUCHD=$2; shift 2 ;;
    --schmal) SCHMAL=1; shift ;;
    --ohne-ruhig) OHNE_RUHIG=1; shift ;;
    --paket) [ $# -ge 2 ] || usage; PAKET=$2; shift 2 ;;
    --intern) [ $# -ge 2 ] || usage; INTERN=$2; shift 2 ;;
    -h|--help) usage ;;
    *) echo "alles: unknown option $1" >&2; usage ;;
  esac
done
if [ -n "$PAKET" ]; then
  case "$PAKET" in */*) RUHIG_M=${PAKET#*/}; PAKET=${PAKET%/*} ;; esac
  case "$PAKET$RUHIG_M" in *[!0-9]*|'') echo "alles: --paket needs N or N/M (numbers)" >&2; exit 2 ;; esac
  { [ "$RUHIG_M" -ge 1 ] && [ "$PAKET" -ge 1 ] && [ "$PAKET" -le $((RUHIG_M + 1)) ]; } || { echo "alles: --paket N/M needs 1 <= N <= M+1 (M+1 is the core package: core-ruhig, generator-ruhig and a share of the page files)" >&2; exit 2; }
fi
[ "$OHNE_RUHIG" = 0 ] || [ -z "$PAKET" ] || { echo "alles: --ohne-ruhig cannot be combined with --paket" >&2; exit 2; }
# the suites of the quiet package N of M among the selected ones (stdin: the selection, stdout: the package's suites). The page files come from
# alles_verteilen.py; a package without a file has no suite (node --test with no file would run everything).
paket_suites() {
  local gew=" $1 " out="" a=()
  # package M+1 (the core package) runs core-ruhig and generator-ruhig first; they and its page share run one after the other (NACH), so the page files never load the core tests
  if [ "$PAKET" -gt "$RUHIG_M" ]; then
    for s in core-ruhig generator-ruhig; do case "$gew" in *" $s "*) out="$out $s" ;; esac; done
  fi
  case "$gew" in *" ui-ruhig "*)
    [ -z "${BETR:-}" ] || [ ! -f "$BETR/ui-ruhig.txt" ] || a=(--aus "$BETR/ui-ruhig.txt")
    [ "$(python3 "$HIER/alles_verteilen.py" --ruhig-paket "$PAKET/$RUHIG_M" "${a[@]}" | grep -c .)" -eq 0 ] || out="$out ui-ruhig-$PAKET" ;;
  esac
  echo $out
}
if [ "${LISTE:-0}" = 1 ] && [ -n "$PAKET" ]; then paket_suites " $ALLE " | tr ' ' '\n'; exit 0; fi
if [ "${LISTE:-0}" = 1 ]; then if [ "$LANGSAM" = 1 ]; then echo $LANGSAM_SUITES; else echo $ALLE; fi | tr ' ' '\n'; exit 0; fi
[ -n "$ZIEL" ] || ZIEL="$HOME/messungen/$(date +%F)-alles"
D="$REPO/djk"
PW_SCHLOSS="$ZIEL/.pipewire.lock"
BAU_J=$(( JOBS / 2 )); [ "$BAU_J" -ge 2 ] || BAU_J=2   # ninja -j of the core build
[ -d "$D" ] || { echo "alles: $REPO has no djk folder" >&2; exit 2; }

PY=${CYPHERDJ_PYTHON:-$D/workshop/.venv/bin/python}
[ -x "$PY" ] || PY=python3
PY_MIK="$REPO/cues/venv-mik/bin/python"
# the CI image carries the same interpreter (essentia-tensorflow) and the models outside any checkout
[ -x "$PY_MIK" ] || { [ -z "${CYPHERDJ_MIK:-}" ] || PY_MIK="$CYPHERDJ_MIK/bin/python"; }

# files chosen by --betroffen for a suite (one per line in $BETR/<suite>.txt, relative to the suite's folder), else the default given
dateien_oder() { [ -z "${TEIL_DATEIEN:-}" ] || { echo "$TEIL_DATEIEN"; return; }; if [ -n "${BETR:-}" ] && [ -f "$BETR/$1.txt" ]; then tr '\n' ' ' < "$BETR/$1.txt"; else echo "$2"; fi; }

# command line of one part of a split suite (s = <base>-<n>): the base's command line with the part's files (the ones --betroffen or the rerun chose for the part, else
# alles_parts.py's share); a pytest part also writes its junit file (alles_parts.py --zeiten-aus reads the seconds from it). No file: no command (a node or pytest call without a file runs everything).
teil_befehl() {
  local s=$1 b=${1%-*} spec kind cmd TEIL_DATEIEN
  TEIL_DATEIEN=$(dateien_oder "$s" "$(python3 "$HIER/alles_parts.py" --dateien "$s" | tr '\n' ' ')")
  [ -n "${TEIL_DATEIEN// /}" ] || return 1
  spec=$(suite_befehl "$b") || return 1
  kind=${spec%%|*}; cmd=${spec#*|}
  case "$kind:${BETR:-}" in pytest:*/rerun/*) ;; pytest:*) cmd="export PYTEST_ADDOPTS=\"\${PYTEST_ADDOPTS:-} --junitxml='$(readlink -f "$ZIEL")/$s.junit.xml'\"; $cmd" ;; esac
  echo "$kind|$cmd"
}

# command line of a standalone CMake project (kind ctest): <folder below djk> <ctest -j flag> <shell prefix, e.g. a PATH change>
ctest_eigen() {
  local bau="B=\$(mktemp -d) && trap 'rm -rf \"\$B\"' EXIT && $3"
  echo "ctest|${bau}cmake -S '$D/$1' -B \"\$B\" -G Ninja > /dev/null; ninja -k 0 -j$BAU_J -C \"\$B\"; b=\$?; \
ctest --test-dir \"\$B\" $2 --timeout 300 --output-on-failure; c=\$?; [ \$b = 0 ] && exit \$c; exit 1"
}

# command line of a suite: prints "<kind>|<shell command>"
suite_befehl() {
  local s=$1 serial par
  case "$s" in
    mock_core-[0-9]|hand-[0-9]|py-contract-[0-9]|py-tools-[0-9]) teil_befehl "$s"; return $? ;;
    ui-seite|ui-seriell-?)
      serial='$( { grep -v "^#" tests/serial.txt; sed "s/[[:space:]]*#.*//" tests/ruhig.txt; } | grep -v "^$" | sed "s#^#tests/#")'
      if [ "$s" = ui-seite ]; then
        local f; f=$(dateien_oder ui-seite "")
        if [ -n "$f" ]; then echo "node|cd '$D/ui' && node --test --test-force-exit --test-timeout=600000 --test-reporter=tap --test-concurrency=${TEST_J:-8} $f"
        else echo "node|cd '$D/ui' && SERIAL=$serial && node --test --test-force-exit --test-timeout=600000 --test-reporter=tap --test-concurrency=${TEST_J:-8} \$(ls tests/*.test.mjs | sort | grep -vxF -f <(echo \"\$SERIAL\"))"; fi
      else
        # one shard: its own TMPDIR (a test asserts that nothing new appears under TMPDIR; another shard's temp folders must not count), its own test instance letter, the files alles_verteilen.py assigns to it, one at a time
        local f; f=$(dateien_oder "$s" "")
        # a shard the split leaves empty (shard g when its VORLAST is as long as a whole share) runs nothing: without a file `node --test` would run every
        # test file, and a blank line made it `node --test tests/` (CI 252: ui-seriell-g red with MODULE_NOT_FOUND)
        local leer=; if [ -z "$f" ]; then f='$F'; leer="F=\$(python3 '$HIER/alles_verteilen.py' ${s##*-} | sed -n 's#^\(..*\)#tests/\1#p') && { [ -n \"\$F\" ] || { echo '1..0 # SKIP no files for this shard'; exit 0; }; } && "; fi
        echo "node|$leer""T=\$(mktemp -d) && trap 'rm -rf \"\$T\"' EXIT && export TMPDIR=\$T && cd '$D/ui' && CYPHERDJ_TEST_INSTANZ=${s##*-} CYPHERDJ_STAPEL_INSTANZ=i CYPHERDJ_QUITTUNG_KAPPE_MS=$QUITTUNG_KAPPE_MS node --test --test-force-exit --test-timeout=600000 --test-reporter=tap --test-concurrency=1 $f"
      fi ;;
    core)
      # The gate's tests in parallel (ctest
      # respects RESOURCE_LOCK), without the slow stage (label langsam) and without the PipeWire-bound tests (label pipewire), which come last under the shared lock.
      echo "ctest|cmake '$D/core/build' > /dev/null; t0=\$(date +%s); ninja -k 0 -j$BAU_J -C '$D/core/build'; b=\$?; t1=\$(date +%s); ctest --test-dir '$D/core/build' -j$CORE_J --timeout 300 --output-on-failure -LE 'langsam|pipewire|ruhig'; c=\$?; flock '$PW_SCHLOSS' ctest --test-dir '$D/core/build' --timeout 300 --output-on-failure -L pipewire; c2=\$?; t2=\$(date +%s); echo \"alles: core build \$(( t1 - t0 )) s, ctest \$(( t2 - t1 )) s\"; [ \$c = 0 ] && c=\$c2; [ \$b = 0 ] && exit \$c; exit 1" ;;
    # the quiet core package runs beside the quiet page packages: CORE_RUHIG_J (default 2) instead of CORE_J; alles_verteilen.py KERN_RUHIG_S carries its seconds (F4, 2026-12-20)
    core-ruhig)
      echo "ctest|cmake '$D/core/build' > /dev/null; ninja -k 0 -j$BAU_J -C '$D/core/build'; b=\$?; ctest --test-dir '$D/core/build' -j${CORE_RUHIG_J:-2} --timeout 600 --output-on-failure -L ruhig; c=\$?; [ \$b = 0 ] && exit \$c; exit 1" ;;
    core-langsam)
      echo "ctest|cmake '$D/core/build' > /dev/null; ninja -k 0 -j$BAU_J -C '$D/core/build'; b=\$?; ctest --test-dir '$D/core/build' -j$CORE_J --output-on-failure -L langsam; c=\$?; [ \$b = 0 ] && exit \$c; exit 1" ;;
    # the standalone hand build (djk/core/hand, HAND_TESTS=ON) in a build folder of its own, removed afterwards
    core-hand) echo "ctest|B=\$(mktemp -d) && trap 'rm -rf \"\$B\"' EXIT && cmake -S '$D/core/hand' -B \"\$B\" -DHAND_TESTS=ON -G Ninja > /dev/null && ninja -j$BAU_J -C \"\$B\" && ctest --test-dir \"\$B\" --timeout 300 --output-on-failure" ;;
    # the standalone programs, each a CMake project of its own in a temporary folder (removed afterwards). core-dsp: the DSP tests, which the core build leaves
    # out (CYPHERDJ_DSP_TESTS is on only at the top level). ninja -k 0 builds what builds, so a broken mutation build does not hide the other tests.
    core-dsp) ctest_eigen core/dsp "-j4" "" ;;
    # link's kanal test runs `python3 -m pytest`: the gate's interpreter (pytest installed) goes first on PATH
    link) ctest_eigen link "" "$(case "$PY" in /*) echo "export PATH='$(dirname "$PY")':\$PATH && " ;; esac)" ;;
    previewer|fallback) ctest_eigen "$s" "" "" ;;
    conductor) echo "node|cd '$D/conductor' && node --test --test-force-exit --test-reporter=tap --test-concurrency=1 $(dateien_oder conductor 'tests/*.test.ts ../announcement/tests/*.test.ts')" ;;
    net) echo "node|cd '$D/net' && node --test --test-force-exit --test-reporter=tap --test-concurrency=1 $(dateien_oder net 'tests/*.test.ts')" ;;
    player_cli) echo "node|cd '$D/player_cli' && node --test --test-force-exit --test-reporter=tap --test-concurrency=1 $(dateien_oder player_cli 'tests/*.test.ts')" ;;
    # hand's tests default to the test instances c, e and f, which the ui-seriell shards own: it runs on g and takes turns with shard g (lock below).
    # Not on i: with all shards a..h and hand on i at once, py-carla (then without a fixed letter) found none and skipped 52 tests (CI 5148); py-carla now has f.
    hand) echo "node|cd '$D/$s' && CYPHERDJ_TEST_INSTANZ=g node --test --test-force-exit --test-reporter=tap --test-concurrency=1 $(dateien_oder "$s" 'tests/*.test.mjs')" ;;
    generator) echo "node|cd '$D/generator' && node --test --test-force-exit --test-reporter=tap --test-concurrency=1 $(dateien_oder generator "\$(ls tests/*.test.mjs | grep -vxF -f <(sed 's/[[:space:]]*#.*//; /^\$/d; s#^#tests/#' tests/ruhig.txt))")" ;;
    # the quiet stage of the node suites: timing-sensitive test files alone, one at a time, after the pool (tests/ruhig.txt of the area)
    ui-ruhig) echo "node|T=\$(mktemp -d) && trap 'rm -rf \"\$T\"' EXIT && export TMPDIR=\$T && cd '$D/ui' && CYPHERDJ_TEST_INSTANZ=h CYPHERDJ_STAPEL_INSTANZ=i node --test --test-force-exit --test-timeout=600000 --test-reporter=tap --test-concurrency=1 $(dateien_oder ui-ruhig "\$(sed 's/[[:space:]]*#.*//; /^\$/d; s#^#tests/#' tests/ruhig.txt)")" ;;
    ui-ruhig-[0-9]*)
      # one package of the quiet page tests (--paket): its share of tests/ruhig.txt (or of the files --betroffen chose), one at a time, on instance h of its own container
      local f aus=""; f=$(dateien_oder "$s" "")
      [ -z "${BETR:-}" ] || [ ! -f "$BETR/ui-ruhig.txt" ] || aus="--aus '$BETR/ui-ruhig.txt'"
      [ -n "$f" ] || f="\$(python3 '$HIER/alles_verteilen.py' --ruhig-paket ${s##*-}/$RUHIG_M $aus)"
      echo "node|T=\$(mktemp -d) && trap 'rm -rf \"\$T\"' EXIT && export TMPDIR=\$T && cd '$D/ui' && CYPHERDJ_TEST_INSTANZ=h CYPHERDJ_STAPEL_INSTANZ=i node --test --test-force-exit --test-timeout=600000 --test-reporter=tap --test-concurrency=1 $f" ;;
    generator-ruhig) echo "node|cd '$D/generator' && node --test --test-force-exit --test-reporter=tap --test-concurrency=1 $(dateien_oder generator-ruhig "\$(sed 's/[[:space:]]*#.*//; /^\$/d; s#^#tests/#' tests/ruhig.txt)")" ;;
    cues|loops|cdj|sendung) echo "node|cd '$D/$s' && node --test --test-force-exit --test-reporter=tap --test-concurrency=1 $(dateien_oder "$s" 'tests/*.test.mjs')" ;;
    mock_core) echo "node|cd '$D/contract/mock_core' && node --test --test-force-exit --test-reporter=tap --test-concurrency=1 $(dateien_oder mock_core 'tests/*.test.mjs')" ;;
    tools-node) echo "node|cd '$D/tools' && node --test --test-force-exit --test-reporter=tap --test-concurrency=1 $(dateien_oder tools-node 'tests/*.test.mjs')" ;;
    py-*)
      local p=${s#py-} dir py=$PY env=""
      dir=$p
      case "$p" in
        # py-carla has its own test instance letter f (no page shard is planned on f: alles_verteilen.py VORLAST). Without CYPHERDJ_TEST_INSTANZ its tests take the first free
        # letter of e d c b a i h g f at import time and skip all of themselves when none is free: with every shard on a letter that was 94 skipped tests (CI 256, ceiling 42).
        modular_dsp) dir=instruments/modular_dsp ;;
        # the pytest files listed in pytest_loose.txt, run from djk/
        loose) echo "pytest|cd '$D' && '$py' -m pytest -q --durations=25 -p no:cacheprovider -rfE $(dateien_oder "$s" "$(grep -v '^#' "$HIER/pytest_loose.txt" | tr '\n' ' ')")"; return 0 ;;
        carla) dir=hosts/carla; py=python3; env="CYPHERDJ_TEST_INSTANZ=f " ;;
        key_energy) [ -x "$PY_MIK" ] && py=$PY_MIK ;;
      esac
      echo "pytest|cd '$D/$dir' && ${env}'$py' -m pytest -q --durations=25 -p no:cacheprovider -rfE $(dateien_oder "$s" '')" ;;
    instruments)
      echo "cargo|bash '$HIER/alles_cargo.sh' '$D/instruments' 6 $BAU_J" ;;
    start-sh)
      echo "shell|bash '$HIER/alles_shell_run.sh' '$D/start/tests'" ;;
    # the type check of djk/ui and djk/hand against the count base djk/ui/typen_basis.json: one marker line per new or risen count (alles_types_run.sh), red on any
    typen)
      echo "shell|bash '$HIER/alles_types_run.sh' '$D'" ;;
    *) return 1 ;;
  esac
}

# weight of a suite in the job pool: the number of processes it keeps busy
gewicht() {
  case "$1" in
    core|core-langsam|core-ruhig) echo "$CORE_W" ;;
    instruments) echo 8 ;;
    core-dsp) echo 4 ;;   # ctest -j4
    ui-seite) echo "$UI_W" ;;
    ui-seriell-?) echo "$SHARD_W" ;;
    *) echo 1 ;;
  esac
}

# Job pool, first-fit: every time a suite ends, the waiting suites are scanned in list order and each one whose weight still fits into --jobs
# starts (a suite heavier than the pool counts as the whole pool, so it runs alone). The fill used to be strict: a suite that did not fit held
# back every suite behind it. On 16 slots that kept ui-seite and the twelve shards waiting 1191 s behind core (CI 734, pool 1799 s).
run_pool() {
  local s w done_pid used=0
  local -a waiting=() rest=()
  local -A weight_of=()
  for s in "$@"; do ist_nach "$s" || waiting+=("$s"); done
  while [ "${#waiting[@]}" -gt 0 ]; do
    rest=()
    for s in "${waiting[@]}"; do
      w=$(gewicht "$s"); [ "$w" -le "$JOBS" ] || w=$JOBS
      if [ "$used" -eq 0 ] || [ $((used + w)) -le "$JOBS" ]; then
        ( lauf_eine "$s" ) &
        weight_of[$!]=$w; used=$((used + w))
      else
        rest+=("$s")
      fi
    done
    waiting=("${rest[@]}")
    [ "${#waiting[@]}" -gt 0 ] || break
    done_pid=""; wait -n -p done_pid || true
    # no pid (wait -n -p leaves the variable unset): no child was left to wait for, so nothing runs and the next round must start a suite (never spin)
    if [ -n "${done_pid:-}" ]; then used=$((used - ${weight_of[$done_pid]:-0})); unset "weight_of[$done_pid]"; else used=0; fi
  done
  wait
}

# run one suite: log, meta
lauf_eine() {
  local s=$1 spec kind cmd t0 rc mem tq
  tq=$(date +%s)   # the pool released the suite: start - queued = the wait for a lock
  spec=$(suite_befehl "$s") || { echo "alles: unknown suite $s" >&2; return 2; }
  kind=${spec%%|*}; cmd=${spec#*|}
  mkdir -p "$ZIEL"
  rm -f "$ZIEL/$s.meta"
  case "$s" in hand|hand-1|ui-seriell-g) exec 6>"$ZIEL/.inst-g.lock"; flock 6 ;; esac   # test instance g: shard g and hand take turns
  case " $EXKLUSIV " in *" $s "*) exec 8>"$PW_SCHLOSS"; flock 8 ;; esac   # held until this job's last process ends; the wait is not part of the suite's seconds
  case " $KERN_EXKLUSIV " in *" $s "*) exec 7>"$ZIEL/.kern.lock"; flock 7 ;; esac
  t0=$(date +%s)
  mem=$(gewicht "$s"); [ "$mem" -ge 6 ] || mem=6
  if [ "$kind" = cargo ] && ! command -v cargo >/dev/null; then
    echo "alles: $s skipped, cargo not found" >&2; return 0
  else
    local scope=() nicewert=10
    case "$s" in core|core-langsam|core-ruhig|ui-ruhig|ui-ruhig-[0-9]*|generator-ruhig) nicewert=0 ;; esac   # the core tests assert real-time deadlines (they failed under the load of the other suites at nice 10)
    systemd-run --user --scope -q true 2>/dev/null && scope=(systemd-run --user --scope -q -p MemoryMax=${mem}G -p CPUWeight=50)
    [ ${#scope[@]} -gt 0 ] || echo "alles: no systemd user scope, running without memory cap" >&2
    "${scope[@]}" nice -n "$nicewert" timeout -k 30 7200 bash -c "$cmd" > "$ZIEL/$s.log" 2>&1
    rc=$?
  fi
  # start/queued: epoch seconds, so the timeline of a run (which suite ended the pool) can be read off the result folder without the job log
  printf 'kind=%s\nseconds=%s\nexit=%s\nstart=%s\nqueued=%s\n' "$kind" "$(( $(date +%s) - t0 ))" "$rc" "$t0" "$tq" > "$ZIEL/$s.meta"
  echo "alles: $s exit $rc"
  return 0
}

if [ -n "$INTERN" ]; then lauf_eine "$INTERN"; exit 0; fi

# Results of an earlier run in the same folder must never be read as this run's (a CI workdir can be reused, and "nothing to run" exits early).
mkdir -p "$ZIEL" || exit 2
rm -rf "$ZIEL/rerun"; rm -f "$ZIEL"/*.meta "$ZIEL"/*.log "$ZIEL"/SUMMARY.md "$ZIEL"/flaky.txt "$ZIEL"/schmal "$ZIEL"/ganz
BETR=""
if [ "$BETROFFEN" = 1 ]; then
  [ -z "$NUR" ] && [ "$LANGSAM" = 0 ] || { echo "alles: --betroffen cannot be combined with --nur or --langsam" >&2; exit 2; }
  [ "$REPO" = "$(cd "$HIER/../.." && pwd)" ] || { echo "alles: --betroffen reads the change of the repo this script lives in; do not combine it with --repo" >&2; exit 2; }
  mkdir -p "$ZIEL" || exit 2
  rm -rf "$ZIEL/betroffen"
  PLAN=$(python3 "$HIER/betroffen.py" ${BASIS:+--gegen "$BASIS"} --ziel "$ZIEL/betroffen" ${SCHMAL:+$([ "$SCHMAL" = 1 ] && echo --schmal)} ${AUCHD:+--auch "$AUCH" --auch-dateien "$AUCHD"}) || { echo "alles: betroffen.py failed" >&2; exit 2; }
  echo "$PLAN" > "$ZIEL/betroffen.txt"; echo "$PLAN" | sed 's/^/alles: betroffen: /'
  GEWAEHLT=" "
  BETR_ZIEL="$ZIEL/betroffen"
  case "$PLAN" in
    ESKALATION*) GEWAEHLT=" $ALLE " ;;
    *) while read -r art name _; do
         case "$art" in SUITE|DATEIEN) GEWAEHLT="$GEWAEHLT$name " ;; esac
         [ "$art-$name" = "SUITE-core" ] && GEWAEHLT="$GEWAEHLT core-ruhig "
       done <<< "$PLAN" ;;
  esac
  case "$PLAN" in *SCHMAL*) : > "$ZIEL/schmal" ;; esac
  # an escalation runs every suite whole (no file lists): the folder gets an empty file `ganz`, so CI may record the run as basis=merge
  # (whatever basis the selection was chosen against, the whole gate is a superset of it); a red run's file list (AUCHDATEIEN) narrows a suite, then not
  case "$PLAN" in ESKALATION*) echo "$PLAN" | grep -q '^AUCHDATEIEN ' || : > "$ZIEL/ganz" ;; esac
  if [ -n "$AUCH" ]; then
    for s in $(echo "$AUCH" | tr ',' ' '); do
      s=$(echo "$s" | sed -e 's/^ui-ruhig-[0-9]*$/ui-ruhig/' -e 's/^\(mock_core\|py-contract\|py-tools\|hand\)-[0-9]$/\1/')
      case " $ALLE $TEILBAR core-langsam " in
        *" $s "*)
          if echo "$PLAN" | grep -qx "AUCHDATEIEN $s [0-9]*"; then
            echo "alles: betroffen: --auch $s: only the failed test files of the red run ($(echo "$PLAN" | sed -n "s/^AUCHDATEIEN $s //p"))"   # betroffen.py put them into $s.txt
          else GEWAEHLT="$GEWAEHLT$s "; rm -f "$BETR_ZIEL/$s.txt"; fi ;;   # the whole suite, not only the chosen files
        *) echo "alles: --auch: unknown suite '$s': the whole gate runs"; GEWAEHLT=" $ALLE " ;;
      esac
    done
    # a failed file may have moved to another suite since the red run (betroffen.py classifies it by today's lists): that suite runs those files
    for s in $(echo "$PLAN" | sed -n 's/^AUCHDATEIEN \([^ ]*\) [1-9][0-9]*$/\1/p'); do
      case " $ALLE $TEILBAR " in *" $s "*) case "$GEWAEHLT" in *" $s "*) ;; *) GEWAEHLT="$GEWAEHLT$s " ;; esac ;; esac
    done
    echo "alles: betroffen: --auch $AUCH"; echo "AUCH $AUCH" >> "$ZIEL/betroffen.txt"
  fi
  GEWAEHLT=" $(python3 "$HIER/alles_parts.py" --erweitere "$GEWAEHLT" --betr "$BETR_ZIEL") "   # base names -> parts (a chosen file list is spread over them)
  WAHL=""
  for s in $ALLE core-langsam; do case "$GEWAEHLT" in *" $s "*) WAHL="$WAHL $s" ;; esac; done
  if [ -z "$WAHL" ]; then
    echo "alles: betroffen: nothing to run"
    { echo "# Test run summary"; echo; echo "Nothing to run: every changed path is on the allow list of irrelevant paths (see betroffen.txt)."; echo
      sed 's/^/    /' "$ZIEL/betroffen.txt"; echo; echo "Result: GREEN, nothing selected"; } > "$ZIEL/SUMMARY.md"
    exit 0
  fi
  BETR="$ZIEL/betroffen"
elif [ -n "$AUCH" ]; then
  echo "alles: --auch needs --betroffen" >&2; exit 2
elif [ -n "$NUR" ]; then
  WAHL=$(echo ",$NUR," | sed "s/,ui-seriell,/,${UI_SHARDS// /,},/g" | tr ',' ' ')
  WAHL=$(python3 "$HIER/alles_parts.py" --erweitere "$WAHL")
  for s in $WAHL; do
    case " $ALLE $LANGSAM_SUITES " in *" $s "*) ;; *) echo "alles: unknown suite $s (see --liste)" >&2; exit 2 ;; esac
  done
elif [ "$LANGSAM" = 1 ]; then
  WAHL=$LANGSAM_SUITES
else
  WAHL=$ALLE
fi

# A serial shard the split leaves empty (shard g, whose VORLAST for hand-1 is a whole share since the shards run about 240 s) is not planned: it would run no
# test, and the report counts a suite without a test as broken (CI 253). A shard with a chosen file list (--betroffen, a rerun) always runs.
W=""; for s in $WAHL; do
  case "$s" in ui-seriell-?)
    if [ -z "${BETR:-}" ] || [ ! -f "$BETR/$s.txt" ]; then
      [ -n "$(python3 "$HIER/alles_verteilen.py" "${s##*-}")" ] || { echo "alles: $s gets no file from the split (alles_verteilen.py), not run"; continue; }
    fi ;;
  esac
  W="$W $s"
done; WAHL=$W

# --paket: only the suites of that package of the quiet stage; --ohne-ruhig: everything but the quiet stage
if [ -n "$PAKET" ] || [ "$OHNE_RUHIG" = 1 ]; then
  if [ -n "$PAKET" ]; then WAHL=$(paket_suites " $WAHL "); else
    W=""; for s in $WAHL; do ist_nach "$s" || W="$W $s"; done; WAHL=$W
  fi
  if [ -z "${WAHL// /}" ]; then
    echo "alles: nothing to run in this part of the gate"
    mkdir -p "$ZIEL" && rm -rf "$ZIEL/rerun"; rm -f "$ZIEL"/*.meta "$ZIEL"/*.log "$ZIEL"/SUMMARY.md "$ZIEL"/flaky.txt
    { echo "# Test run summary"; echo; echo "Nothing to run in this part of the gate ($([ -n "$PAKET" ] && echo "quiet package $PAKET of $RUHIG_M" || echo "pool without the quiet stage")): the selection holds none of its suites."; echo
      echo "Result: GREEN, nothing selected"; } > "$ZIEL/SUMMARY.md"
    exit 0
  fi
fi

# A run started by a test of a run (tests/test_alles_pool.py) must not hold the suite that starts it: each level would start the next one until the runner is
# out of memory (full run 818, 2026-12-22).
if [ -n "${CYPHERDJ_GATE_RUNNING:-}" ]; then
  case " $WAHL " in *" py-tools"*) echo "alles: this run was started inside a run and would start the tool tests again (selection:$WAHL): refused" >&2; exit 2 ;; esac
fi
export CYPHERDJ_GATE_RUNNING=1

mkdir -p "$ZIEL" || exit 2
rm -rf "$ZIEL/rerun"; rm -f "$ZIEL"/*.meta "$ZIEL"/*.log "$ZIEL"/SUMMARY.md "$ZIEL"/flaky.txt
export BETR ZIEL REPO PW_SCHLOSS CYPHERDJ_PYTHON="${CYPHERDJ_PYTHON:-}"
ARGS=(--repo "$REPO" --ziel "$ZIEL")
NICHT=()
# the job pool (run_pool above), then the quiet stage one suite after the other
run_pool $WAHL
for s in $WAHL; do ist_nach "$s" && ( lauf_eine "$s" ); done
# Flaky retry: the units that failed (alles_report.py --rerun-plan names them) run once more, one after the other, on the idle machine: ctest by test name,
# pytest and node by test file, cargo by test name in its binary. A unit that passes is reported as flaky, one that fails again stays red. More than 30 failed
# units: no rerun (the plan is empty, the report says so). A suite that crashed or ran no test is never rerun.
RERUN="$ZIEL/rerun"
lauf_nochmal() {
  local s=$1 kind=$2 cmd t0 rc
  # the same locks as the first run (this function runs in its own subshell when units run side by side): shard g and hand take turns on instance g
  case "$s" in hand|hand-1|ui-seriell-g) exec 6>"$ZIEL/.inst-g.lock"; flock 6 ;; esac
  case "$kind" in
    node|pytest) cmd=$( TEST_J=1; BETR="$RERUN/betr"; suite_befehl "$s" ) || return 0; cmd=${cmd#*|} ;;
    ctest)
      # the ctest folder of these suites was temporary: a name looked up in the core build could hit a core test of the same name (osc, riegel)
      case "$s" in core-dsp|link|previewer|fallback) return 0 ;; esac
      local re; re=$(sed 's/[][\\.*^$+?(){}|\/]/\\&/g' "$RERUN/$s.einheiten" | paste -sd'|')
      cmd="flock '$PW_SCHLOSS' ctest --test-dir '$D/core/build' --timeout 600 --output-on-failure -R '^($re)\$'" ;;
    cargo) cmd="bash '$HIER/alles_cargo.sh' --rerun '$D/instruments' '$RERUN/$s.einheiten'" ;;
    *) return 0 ;;
  esac
  # one test at a time (alles_report.py --rerun-plan wrote the ids / the name pattern): pytest gets the node ids instead of the files, node the top-level
  # test names as --test-name-pattern. Without such a file the whole files run again, as before.
  if [ "$kind" = pytest ] && [ -s "$RERUN/knoten/$s.txt" ]; then
    cmd=$( TEST_J=1; BETR="$RERUN/knoten"; suite_befehl "$s" ) || return 0; cmd=${cmd#*|}
  elif [ "$kind" = node ] && [ -s "$RERUN/$s.muster" ]; then
    local muster; muster=$(printf %q "$(cat "$RERUN/$s.muster")")   # no ${cmd/../..} here: a `&` in the replacement would not stay quoted
    cmd="${cmd%%node --test *}node --test --test-name-pattern=$muster ${cmd#*node --test }"
  fi
  t0=$(date +%s)
  nice -n 0 timeout -k 30 3600 bash -c "$cmd" > "$RERUN/$s.log" 2>&1; rc=$?
  printf 'kind=%s\nseconds=%s\nexit=%s\n' "$kind" "$(( $(date +%s) - t0 ))" "$rc" > "$RERUN/$s.meta"
  echo "alles: rerun $s exit $rc"
}
# The rerun units of the plan (stdin: "<suite> <kind>" per line) run in two groups. First, one after the other: ctest (core: real-time deadlines, one build
# folder), cargo (the heaviest process) and py-carla (own letter f since CI 256; it still runs alone because it binds the PipeWire graph). Then the node
# and pytest units side by side, RERUN_J at a time: each page shard has its own instance letter (a..h, j..m), hand and shard g take turns on g (lauf_nochmal), the
# other suites use no letter. A rerun that took 8 minutes one after the other takes as long as its longest unit (CI 5296: 496 s in a row, longest unit 138 s).
RERUN_J=${RERUN_J:-6}
nochmal_alle() {
  local zeile rs rk n=0
  local -a einzeln=() parallel=()
  while read -r rs rk; do
    [ -n "$rs" ] || continue
    case "$rk:$rs" in ctest:*|cargo:*|*:py-carla) einzeln+=("$rs $rk") ;; *) parallel+=("$rs $rk") ;; esac
  done
  for zeile in "${einzeln[@]+"${einzeln[@]}"}"; do lauf_nochmal $zeile; done
  for zeile in "${parallel[@]+"${parallel[@]}"}"; do
    while [ "$n" -ge "$RERUN_J" ]; do wait -n || true; n=$((n - 1)); done
    ( lauf_nochmal $zeile ) &
    n=$((n + 1))
  done
  wait
}
python3 "$HIER/alles_report.py" --ziel "$ZIEL" --quarantaene "$HIER/quarantaene.txt" --rerun-plan > "$ZIEL/rerun-plan.out" || true
nochmal_alle < "$ZIEL/rerun-plan.out"
command -v cargo >/dev/null || NICHT+=(--nicht-gelaufen "instruments: cargo not found")

python3 "$HIER/alles_report.py" --ziel "$ZIEL" --quarantaene "$HIER/quarantaene.txt" --skips "$HIER/skips_decke.txt" --erwartet "$WAHL" "${NICHT[@]}"
rc=$?
if [ -s "$ZIEL/flaky.txt" ]; then echo "alles: FLAKY (failed, then passed on the rerun):"; sed 's/^/alles:   /' "$ZIEL/flaky.txt"; fi
if [ -n "$BETR" ]; then
  { echo; echo "## Selection (--betroffen)"; echo; sed 's/^/    /' "$ZIEL/betroffen.txt"; echo; echo "Suites run: $WAHL"; } >> "$ZIEL/SUMMARY.md"
fi
exit $rc
