#!/usr/bin/env bash
# djk-start panels_gleich() (ADR 046, stage 5): one clear line on stderr when an installed panel is not the panel of the repo. Without units and
# without running djk-start: the function is cut out of the script text and run against two temporary folders.
# Aufruf: tests/test_panels_gleich.sh
# Rückgabe: 0 alle Punkte OK, 1 mindestens einer FEHL.
set -uo pipefail
HIER=$(cd "$(dirname "$0")" && pwd)
START=$(cd "$HIER/.." && pwd)
O=$(mktemp -d "${TMPDIR:-/tmp}/djk-panels-gleich.XXXX")
trap 'rm -rf "$O"' EXIT
OK=0; FEHL=0
pruef() { if [ "$1" = 0 ]; then echo "OK   $2"; OK=$((OK + 1)); else echo "FEHL $2"; FEHL=$((FEHL + 1)); fi; }
sed -n '/^panels_gleich() {/,/^}/p' "$START/djk-start" > "$O/f.sh"
[ -s "$O/f.sh" ]; pruef $? "panels_gleich() found in djk-start"
grep -q '^panels_gleich "\$DJK/instruments/modular_dsp/paneele" "\$BK_ORDNER/panels"$' "$START/djk-start"; pruef $? "djk-start calls it after the panels are installed (2c)"
mkdir -p "$O/repo" "$O/inst"
printf '{"a":1}\n' > "$O/repo/gleich.json"; cp "$O/repo/gleich.json" "$O/inst/gleich.json"
printf '{"a":1}\n' > "$O/repo/anders.json"; printf '{"a":0}\n' > "$O/inst/anders.json"
printf '{"a":1}\n' > "$O/repo/neu.json"
A=$( . "$O/f.sh"; panels_gleich "$O/repo" "$O/inst" 2>&1 >/dev/null ); R=$?
[ "$R" = 0 ]; pruef $? "it never fails the start (returns 0)"
echo "$A" | grep -q 'WARNING the installed panel differs from the repo panel for 1 device(s): anders;'; pruef $? "a differing panel is named in one WARNING line: $A"
echo "$A" | grep -q '1 repo panel(s) are not installed'; pruef $? "a panel that is not installed is counted"
! echo "$A" | grep -q ' gleich'; pruef $? "an equal panel is not named"
cp "$O/repo/anders.json" "$O/inst/anders.json"; cp "$O/repo/neu.json" "$O/inst/neu.json"
A=$( . "$O/f.sh"; panels_gleich "$O/repo" "$O/inst" 2>&1 )
[ -z "$A" ]; pruef $? "all equal: no output"
for i in 1 2 3 4 5 6 7 8; do printf '{"a":1}\n' > "$O/repo/p$i.json"; printf '{"a":2}\n' > "$O/inst/p$i.json"; done
A=$( . "$O/f.sh"; panels_gleich "$O/repo" "$O/inst" 2>&1 )
echo "$A" | grep -q 'for 8 device(s): p1 p2 p3 p4 p5 p6 \.\.\. (+2)'; pruef $? "more than six: the first six and the rest counted: $A"
echo "---- $OK OK, $FEHL FEHL"
[ "$FEHL" = 0 ]
