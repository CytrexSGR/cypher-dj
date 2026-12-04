#!/usr/bin/env bash
# Audit U31 repro for djk-start, without units, without PipeWire, without sound. abbruch() is run against a stub djk-stop; the calls to the
# other two helpers are checked in the script text (a real run of an empty instance would touch the production start).
# Aufruf: tests/test_audit_start_instance.sh
#   U31 djk-start passes the instance to its helpers (djk-stop, djk-instrumente, djk-stroeme) explicitly, also when it is empty,
#       so an exported CYPHERDJ_INSTANZ cannot redirect the rollback to another instance.
#   K1 a test instance gets the generated space-*.f32 impulse responses from the production graph folder (absent only, announced, read only)
#   K2 --geraete-erneuern replaces differing files only in the instance's own /dev/shm folder; never in a folder handed in by CYPHERDJ_BK_ORDNER,
#      never in the production folder; without --instanz it is a usage error
#   K3 --instrumente without --strudel is refused in the option check (exit 2, message names the missing flag), before anything starts; with --strudel
#      a test instance has midi_aus_1/2 (seen running on instance h, 2026-12-04: the kern always registers them), so no defect is left to fix
# Rückgabe: 0 alle Punkte OK, 1 mindestens einer FEHL.
set -uo pipefail
HIER=$(cd "$(dirname "$0")" && pwd)
START=$(cd "$HIER/.." && pwd)
O=$(mktemp -d "${TMPDIR:-/tmp}/djk-audit-start-test.XXXX")
trap 'rm -rf "$O"' EXIT
OK=0; FEHL=0
pruef() { if [ "$1" = 0 ]; then echo "OK   $2"; OK=$((OK + 1)); else echo "FEHL $2"; FEHL=$((FEHL + 1)); fi; }
# U31 abbruch() against a stub djk-stop that records its arguments; the exported CYPHERDJ_INSTANZ is a different instance
mkdir -p "$O/hier"
printf '#!/usr/bin/env bash\nprintf "<%%s>" "$@" > "%s/stop-args"\n' "$O" > "$O/hier/djk-stop"; chmod +x "$O/hier/djk-stop"
sed -n '/^abbruch() {/,/^}/p' "$START/djk-start" > "$O/abbruch.sh"
[ -s "$O/abbruch.sh" ]; pruef $? "U31 abbruch() found in djk-start"
for I in "" b; do
  rm -f "$O/stop-args"
  ( HIER="$O/hier"; export CYPHERDJ_INSTANZ=a; I=$I; . "$O/abbruch.sh"; abbruch "test" "" ) > /dev/null 2>&1
  ERW="<--instanz><$I><--still>"
  [ "$(cat "$O/stop-args" 2>/dev/null)" = "$ERW" ]
  pruef $? "U31 abbruch with I='$I' and CYPHERDJ_INSTANZ=a calls djk-stop with $ERW, got: $(cat "$O/stop-args" 2>/dev/null)"
done
# the other helper calls: never the ${I:+...} form, always --instanz "$I"
N=$(grep -cE '"\$HIER/djk-(stop|instrumente|stroeme)" \$\{I:\+' "$START/djk-start")
pruef $([ "$N" = 0 ]; echo $?) "U31 no helper call of djk-start drops --instanz when it is empty ($N calls with the \${I:+...} form)"
M=$(grep -cE '"\$HIER/djk-(stop|instrumente|stroeme)" --instanz "\$I"' "$START/djk-start")
pruef $([ "$M" = 5 ]; echo $?) "U31 five helper calls pass --instanz \"\$I\" ($M found)"

# K1/K2 steps 2b2 to 2d and 2e are cut out of djk-start and run against a throw-away HOME (so "production" is a folder of this test) and a fake DJK tree.
SCHRITT=$(sed -n '/^# 2b2/,/^# 3 Belegt/p' "$START/djk-start"; sed -n '/^# 2e/,/^# 4 Ziele/p' "$START/djk-start")
pruef $([ -n "$SCHRITT" ] && grep -q '^# 2e' <<<"$SCHRITT"; echo $?) "K1 steps 2b2 and 2e found in djk-start"
D="$O/djk"; M="$D/instruments/modular_dsp"; HOMEF="$O/home"
PROD="$HOMEF/.config/cypherdj/baukasten"          # production graph folder of the fake home (kind geraete, old place)
mkdir -p "$M/demos" "$PROD/samples"
ln -s "$START/../ablage" "$D/ablage"
KENN=$$
echo "[{\"name\":\"zzt$KENN\",\"art\":\"bk\"}]" > "$M/geraete.json"
echo '{"from":"branch"}' > "$M/demos/zzt$KENN.json"
head -c 64 /dev/urandom > "$PROD/samples/space-halle.f32"; head -c 32 /dev/urandom > "$PROD/samples/space-raum.f32"
echo '{"from":"production"}' > "$PROD/zzt-prod.json"
echo '{"from":"studio"}' > "$PROD/zzt$KENN.json"   # differs from the shipped one: a refresh would replace it
prod_summe() { (cd "$PROD" && find . -type f | sort | xargs sha256sum | sha256sum); }
PROD_VORHER=$(prod_summe)
lauf() {  # I BK_ORDNER ERNEUERN [CYPHERDJ_BK_ORDNER]
  env -u CYPHERDJ_BK_ORDNER -u CYPHERDJ_INSTANZ ${4:+CYPHERDJ_BK_ORDNER="$4"} HOME="$HOMEF" DJK="$D" I="$1" BK_ORDNER="$2" ERNEUERN="$3" \
    bash -c "$SCHRITT" > "$O/aus.txt" 2> "$O/fehl.txt"
}
IB="$O/inst-bk"
lauf i "$IB" 0
[ "$(cat "$IB/samples/space-halle.f32" | wc -c)" = 64 ] && cmp -s "$IB/samples/space-raum.f32" "$PROD/samples/space-raum.f32" && grep -q 'installed 2 impulse responses' "$O/aus.txt"
pruef $? "K1 a fresh test instance gets both space-*.f32 and says so"
lauf i "$IB" 0
[ ! -s "$O/aus.txt" ] && [ ! -s "$O/fehl.txt" ]; pruef $? "K1 a second start is silent (absent only)"
echo own > "$IB/samples/space-halle.f32"
lauf i "$IB" 0
[ "$(cat "$IB/samples/space-halle.f32")" = own ] && grep -q untouched "$O/fehl.txt"; pruef $? "K1 a differing impulse response of the instance stays, one note on stderr"
rm -rf "$IB"; rm -f "$PROD/samples/"space-*.f32
lauf i "$IB" 0
[ ! -e "$IB/samples/space-halle.f32" ] && grep -q 'no space-\*.f32' "$O/fehl.txt"; pruef $? "K1 without impulse responses in production the start says so plainly"
head -c 64 /dev/urandom > "$PROD/samples/space-halle.f32"; head -c 32 /dev/urandom > "$PROD/samples/space-raum.f32"; PROD_VORHER=$(prod_summe)
# K2 refresh: a folder that is not the instance's own is never written
for fall in "tmp-folder:$O/inst-erz:" "production-folder:$PROD:" "handed-in-own-path:/dev/shm/cypherdj-i/geraete:/dev/shm/cypherdj-i/geraete"; do
  nm=${fall%%:*}; rest=${fall#*:}; ordner=${rest%%:*}; hand=${rest#*:}
  if [ "$nm" = tmp-folder ]; then mkdir -p "$ordner/samples"; echo own > "$ordner/samples/space-halle.f32"; echo '{"from":"studio"}' > "$ordner/zzt$KENN.json"; fi
  if [ "$nm" = handed-in-own-path ]; then continue; fi   # never write into /dev/shm/cypherdj-i here: covered by the next check on the guard text
  lauf i "$ordner" 1 "$hand"
  if [ "$nm" = tmp-folder ]; then
    grep -q studio "$ordner/zzt$KENN.json" && [ "$(cat "$ordner/samples/space-halle.f32")" = own ] && grep -q 'geraete-erneuern ignored' "$O/fehl.txt"
  else
    [ "$(prod_summe)" = "$PROD_VORHER" ] && grep -q 'geraete-erneuern ignored' "$O/fehl.txt"
  fi
  pruef $? "K2 --geraete-erneuern leaves $nm untouched, one note on stderr"
done
# the guard itself, run with a harmless $BK_ORDNER and a handed-in folder that equals the own path text: no copy possible, so only the verdict is looked at
GUARD=$(sed -n '/^ERN_OK=0/,/^# installiere SOURCE/p' "$START/djk-start" | sed '$d')
V=$(I=i ERNEUERN=1 CYPHERDJ_BK_ORDNER=/dev/shm/cypherdj-i/geraete BK_ORDNER=/dev/shm/cypherdj-i/geraete bash -c "$GUARD; echo ERN_OK=\$ERN_OK" 2>/dev/null)
[ "$V" = "ERN_OK=0" ]; pruef $? "K2 a folder handed in through CYPHERDJ_BK_ORDNER is refused even when it is the own path ($V)"
V=$(env -u CYPHERDJ_BK_ORDNER I=i ERNEUERN=1 BK_ORDNER=/dev/shm/cypherdj-i/geraete bash -c "$GUARD; echo ERN_OK=\$ERN_OK" 2>/dev/null)
[ "$V" = "ERN_OK=1" ]; pruef $? "K2 the own folder /dev/shm/cypherdj-i/geraete is accepted ($V)"
V=$(env -u CYPHERDJ_BK_ORDNER I=i ERNEUERN=1 BK_ORDNER=/dev/shm/cypherdj-i/geraete/../../cypherdj/x bash -c "$GUARD; echo ERN_OK=\$ERN_OK" 2>/dev/null)
[ "$V" = "ERN_OK=0" ]; pruef $? "K2 a path that only starts like the own folder is refused ($V)"
# positive run in a slot-owned instance folder (letters a..f; only names unique to this run are touched, and removed again)
L=${CYPHERDJ_TEST_INSTANZ:-}
if [[ "$L" =~ ^[a-f]$ ]]; then
  OWN="/dev/shm/cypherdj-$L/geraete"; NEU=0; [ -d "$OWN" ] || NEU=1
  mkdir -p "$OWN/samples"; echo '{"from":"studio"}' > "$OWN/zzt$KENN.json"; echo own > "$OWN/samples/space-halle.f32"
  lauf "$L" "$OWN" 1
  [ "$(cat "$OWN/zzt$KENN.json")" = '{"from":"branch"}' ] && cmp -s "$OWN/samples/space-halle.f32" "$PROD/samples/space-halle.f32" && [ "$(prod_summe)" = "$PROD_VORHER" ]
  pruef $? "K2 --geraete-erneuern replaces differing files in the own folder $OWN and leaves production alone"
  rm -f "$OWN/zzt$KENN.json" "$OWN/samples/space-halle.f32" "$OWN/samples/space-raum.f32"; rmdir "$OWN/samples" "$OWN" 2>/dev/null
else
  echo "SKIP K2 own-folder run (no CYPHERDJ_TEST_INSTANZ letter a..f; run through slot.sh)"
fi
# usage: without --instanz the flag is an error (2), before anything is started
env -u CYPHERDJ_INSTANZ "$START/djk-start" --geraete-erneuern > "$O/aus.txt" 2> "$O/fehl.txt"; RC=$?
[ "$RC" = 2 ] && grep -q 'needs --instanz' "$O/fehl.txt"; pruef $? "K2 --geraete-erneuern without --instanz exits 2 with a message (rc=$RC)"
grep -q -- '--geraete-erneuern' <("$START/djk-start" --help); pruef $? "K2 --help names the flag"
env -u CYPHERDJ_INSTANZ "$START/djk-start" --instanz h --instrumente > "$O/aus.txt" 2> "$O/fehl.txt"; RC=$?
[ "$RC" = 2 ] && grep -q -- '--instrumente needs --strudel' "$O/fehl.txt" && [ ! -s "$O/aus.txt" ]; pruef $? "K3 --instrumente without --strudel exits 2 naming --strudel (rc=$RC)"
env -u CYPHERDJ_INSTANZ "$START/djk-start" --instanz h --strudel --melodie fluegel > "$O/aus.txt" 2> "$O/fehl.txt"; RC=$?
[ "$RC" = 2 ] && grep -q -- '--melodie needs --instrumente' "$O/fehl.txt"; pruef $? "K3 --melodie without --instrumente exits 2 naming --instrumente (rc=$RC)"
grep -q 'midi_aus_%d' "$START/../core/src/programm/start.cpp"; pruef $? "K3 the kern registers midi_aus_<n> unconditionally (core/src/programm/start.cpp), so a test instance has them"

echo "Ergebnis: $OK OK, $FEHL FEHL"
[ "$FEHL" = 0 ]
