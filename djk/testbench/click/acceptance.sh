#!/usr/bin/env bash
# Acceptance of slice 01 (ROADMAP profile 01) in one go: ctest (normal and ASan/UBSan), instrument test, the bolt on the
# graph, 5 click runs, two negative controls, report. Every run on the graph holds ONE real-time lock (about 10 min), so
# they run under the same conditions and the acceptance does not queue seven times behind other measurements.
# The failure-case run against cypherdj-kern-mutation is gone with the kern mutation programs (2026-12).
# Ein Lauf mit lückenhaftem Instrument (Rückgabe 2) wird wiederholt, höchstens 5 Versuche je Lauf; die Zahl der
# verworfenen Läufe steht im Bericht. Aufruf: CYPHERDJ_INSTANZ=a acceptance.sh   Rückgabe 0 bestanden.
. "$(dirname "$0")/../../config/realtime_lock.sh"   # CYPHERDJ_ECHTZEIT_SCHLOSS
set -uo pipefail
: "${CYPHERDJ_INSTANZ:?CYPHERDJ_INSTANZ setzen, Strang A: export CYPHERDJ_INSTANZ=a}"
HIER=$(cd "$(dirname "$0")" && pwd)
DJK=$(cd "$HIER/../.." && pwd)
AUS=$HIER/ergebnisse/$(date +%Y%m%d-%H%M%S)
mkdir -p "$AUS"
echo "Abnahme nach $AUS" >&2
# Erst bauen, damit kein veraltetes Programm abgenommen wird (Ninja baut nur, was sich geändert hat)
for b in core/build core/build-asan fallback/build testbench/recorder/build; do
  cmake --build "$DJK/$b" > "$AUS/bau_${b//\//_}.txt" 2>&1 || { echo "Bau $b gescheitert, siehe $AUS" >&2; exit 1; }
done
ctest --test-dir "$DJK/core/build" --output-on-failure > "$AUS/ctest_kern.txt" 2>&1
ctest --test-dir "$DJK/core/build-asan" --output-on-failure > "$AUS/ctest_kern_asan.txt" 2>&1
ctest --test-dir "$DJK/fallback/build" --output-on-failure > "$AUS/ctest_notbahn.txt" 2>&1
python3 "$HIER/test_evaluation.py" > "$AUS/instrument.txt" 2>&1

exec 9>"$CYPHERDJ_ECHTZEIT_SCHLOSS"
echo "warte auf das Echtzeit-Schloss ... ($(date +%T))" >&2
flock -w 7200 9 || { echo "kein Echtzeit-Schloss" >&2; exit 3; }
echo "Echtzeit-Schloss erhalten ($(date +%T))" >&2
export CYPHERDJ_SCHLOSS=gehalten
"$DJK/fallback/tests/latch.sh" "$AUS/riegel" > "$AUS/riegel.txt" 2>&1

lauf() {  # <art> <nr>
  local v rc
  for v in 1 2 3 4 5; do
    "$HIER/run.sh" "$1" "${2}v$v" "$AUS"; rc=$?
    echo "$1 ${2}v$v Rückgabe $rc" >> "$AUS/laeufe.txt"
    [ "$rc" != 2 ] && return 0
  done
}
for n in 1 2 3 4 5; do lauf klick "$n"; done
lauf ohne-klick 1
lauf ohne-pruefmodus 1
flock -u 9
python3 "$HIER/report.py" "$AUS"
