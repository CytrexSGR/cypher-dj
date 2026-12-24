#!/usr/bin/env bash
# Keeps the logs of a gate run on the runner after the job workspace is deleted (the job log shows only the failing blocks):
#   djk/tools/ci/sichere_ergebnis.sh [.ci-ergebnis] [name] [sha]     copy to $CI_ERGEBNISSE (default ~/cypherdj-ci/ci-ergebnis)/<name>, keep the newest 6
# With a commit sha and a GREEN summary it leaves the marker $CI_GRUEN (default ~/cypherdj-ci/gruen)/<sha> (content: the run name and the kind
# `basis=...`, the 4th argument: merge = the tests were chosen against the merge base with main, delta = against the last green commit of the branch,
# full = a main run, the default). The full job on main runs nothing for a commit that was green on a branch with basis=merge only: after a delta
# run the rest of the branch's change was never tested. The quick job of a later push measures against the newest ancestor with a marker
# (gruene_basis.sh). The newest 50 markers are kept.
# A RED summary with a sha leaves the red marker $CI_ROT (default ~/cypherdj-ci/rot)/<sha> instead: the run name, `basis=<kind>`, `ref=<the commit or merge base the
# run measured against>` (the 5th argument) and `suites=a,b` (the base suites listed under "Failing tests (gate)"; the packages ui-ruhig-N count as ui-ruhig). The next quick
# run of the branch tests what changed since that commit plus those whole suites (gruene_basis.sh prints `<sha> rot <suites>`). No marker when no suite can be named
# (a suite that did not run, a folder without result): that run then measures against the older basis. The newest 50 red markers are kept.
# <sha>.dateien beside it names the failed test files (see below); the next quick run re-runs those files for a node or pytest suite instead of the whole suite.
# The flaky list of the run (flaky.txt: suite, test) is appended to $CI_ERGEBNISSE/flaky-verlauf.txt, which is never cleaned. djk/tools/ci/flaky_tasks.py then writes <name>/flaky-rule.txt: each test of this run with 3 or more runs in 14 days (dry run; CI_FLAKY_TASKS_OPEN=1 opens a kanban task).
D=${1:-.ci-ergebnis}; N=${2:-lauf}; SHA=${3:-}; ART=${4:-full}; REF=${5:-}
Z=${CI_ERGEBNISSE:-$HOME/cypherdj-ci/ci-ergebnis}
[ -d "$D" ] || exit 0
# A candidate serial time table from this run's shard logs (djk/tools/serial_times_off_run.py); copy it over djk/ui/tests/serial_zeiten.txt when the shards drift.
REPO=$(cd "$(dirname "$0")/../../.." && pwd)
if ls "$D"/ui-seriell-*.log > /dev/null 2>&1; then
  python3 "$REPO/djk/tools/serial_times_off_run.py" --out "$D/serial_zeiten.kandidat.txt" --alt "$REPO/djk/ui/tests/serial_zeiten.txt" \
    --plan-zeiten "$REPO/djk/ui/tests/serial_zeiten.txt" "$D" > /dev/null 2>&1 || true
fi
mkdir -p "$Z" && rm -rf "${Z:?}/$N" && cp -r "$D" "$Z/$N"
[ -s "$D/flaky.txt" ] && sed "s#^#$(date -u +%FT%TZ) $N\t#" "$D/flaky.txt" >> "$Z/flaky-verlauf.txt"
[ -s "$D/flaky.txt" ] && python3 "$REPO/djk/tools/ci/flaky_tasks.py" "$Z/flaky-verlauf.txt" "$D/flaky.txt" --out "$Z/$N/flaky-rule.txt" ${CI_FLAKY_TASKS_OPEN:+--open} > /dev/null 2>&1 || true
ls -dt "$Z"/*/ 2>/dev/null | tail -n +7 | xargs -r rm -rf
if [ -n "$SHA" ] && grep -q '^Result: GREEN' "$D/SUMMARY.md" 2>/dev/null; then
  G=${CI_GRUEN:-$HOME/cypherdj-ci/gruen}; mkdir -p "$G" && printf '%s\nbasis=%s\n' "$N" "$ART" > "$G/$SHA"
  ls -t "$G" | tail -n +51 | sed "s#^#$G/#" | xargs -r rm -f
fi
if [ -n "$SHA" ] && grep -q '^Result: RED' "$D/SUMMARY.md" 2>/dev/null && ! grep -q '^## Not run' "$D/SUMMARY.md"; then
  # suites: the "### <suite>" headings of the section "## Failing tests (gate)"; a heading that is no suite name (e.g. "folder ruhig-1") makes the list unusable
  SU=$(awk '/^## /{f=($0 ~ /^## Failing tests \(gate\)/)} f && /^### /{sub(/^### /,""); print}' "$D/SUMMARY.md" | sed -e 's/^ui-ruhig-[0-9][0-9]*$/ui-ruhig/' -e 's/^\(mock_core\|py-contract\|py-tools\|hand\)-[0-9]$/\1/' | sort -u)
  if [ -n "$SU" ] && ! printf '%s\n' "$SU" | grep -qv '^[a-z0-9_-]*$'; then
    R=${CI_ROT:-$HOME/cypherdj-ci/rot}; mkdir -p "$R" && printf '%s\nbasis=%s\nref=%s\nsuites=%s\n' "$N" "$ART" "$REF" "$(printf '%s' "$SU" | paste -sd,)" > "$R/$SHA"
    # the test files that failed in the first run (alles_report.py --rerun-plan wrote them to rerun/betr/<suite>.txt, the quiet page packages to ruhig-N/rerun/betr/ui-ruhig-N.txt):
    # <sha>.dateien holds `suite<TAB>path relative to the suite folder`; the next quick run re-runs those files instead of the whole suite (alles.sh --auch-dateien).
    # A suite without such a file (a capped rerun plan, a ctest or cargo suite) stays a whole suite there.
    {
      for f in "$D"/rerun/betr/*.txt "$D"/ruhig-*/rerun/betr/ui-ruhig-*.txt; do
        [ -s "$f" ] || continue
        su=$(basename "$f" .txt | sed -e 's/^ui-ruhig-[0-9][0-9]*$/ui-ruhig/' -e 's/^\(mock_core\|py-contract\|py-tools\|hand\)-[0-9]$/\1/')
        printf '%s\n' "$SU" | grep -qx "$su" || continue
        sed 's#^.*/\(tests/\)#\1#' "$f" | sed "s#^#$su\t#"
      done
    } | sort -u > "$R/$SHA.dateien"
    [ -s "$R/$SHA.dateien" ] || rm -f "$R/$SHA.dateien"
    ls -t "$R" | grep -v '\.dateien$' | tail -n +51 | while read -r old; do rm -f "$R/$old" "$R/$old.dateien"; done
  fi
fi
exit 0
