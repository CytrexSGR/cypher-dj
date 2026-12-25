#!/usr/bin/env bash
# djk-stop ends a set recording that is still running (cypherdj-setmitschnitt, started by the page or by djk-demo). The recorder keeps the audio ring
# mapped and waits for a kern forever, so a studio stopped around it would refuse to start again. The real djk-stop runs against stubs (systemctl,
# pactl, fuser on PATH), a temp HOME and a temp shm base: no real unit and no real file is touched.
# Usage: tests/test_stop_recorder.sh      Exit 0 when every point is OK, 1 otherwise.
set -uo pipefail
HIER=$(cd "$(dirname "$0")" && pwd)
START=$(cd "$HIER/.." && pwd)
T=$(mktemp -d "${TMPDIR:-/tmp}/djk-stop-recorder-test.XXXX")
trap 'rm -rf "$T"' EXIT
OK=0; FEHL=0
pruef() { if [ "$1" = 0 ]; then echo "OK   $2"; OK=$((OK + 1)); else echo "FEHL $2"; FEHL=$((FEHL + 1)); fi; }
mkdir -p "$T/bin" "$T/aktiv" "$T/home" "$T/run" "$T/shm" "$T/heim"
LOG="$T/log"
cat > "$T/bin/systemctl" <<STUB
#!/usr/bin/env bash
echo "systemctl \$*" >> "$LOG"
shift   # --user
case "\$1" in
  list-units) for a in "\$@"; do [ -e "$T/aktiv/\$a" ] && echo "\$a loaded active running"; done;;
  stop) [ -n "\${STUB_HAENGT:-}" ] && [ "\$2" = "\$STUB_HAENGT" ] && exit 1; rm -f "$T/aktiv/\$2";;
esac
exit 0
STUB
for s in pactl fuser; do printf '#!/usr/bin/env bash\nexit 1\n' > "$T/bin/$s"; done
chmod +x "$T/bin/"*
stopp() {
  env -i PATH="$T/bin:$PATH" HOME="$T/home" XDG_RUNTIME_DIR="$T/run" CYPHERDJ_HEIM="$T/heim" CYPHERDJ_UMGEBUNG="$T/none.env" \
    DJK_SHM_BASIS="$T/shm" STUB_HAENGT="${HAENGT:-}" "$START/djk-stop" --instanz e "$@"
}
REC=cypherdj-setmitschnitt-e.service; KERN=cypherdj-kern-e.service
# S1 the recorder is stopped, before the kern, and said so
touch "$T/aktiv/$REC" "$T/aktiv/$KERN"; : > "$LOG"
stopp > "$T/out" 2>&1; RC=$?
A=$(grep -nx "systemctl --user stop $REC" "$LOG" | cut -d: -f1); B=$(grep -nx "systemctl --user stop $KERN" "$LOG" | cut -d: -f1)
[ "$RC" = 0 ] && [ -n "$A" ] && [ -n "$B" ] && [ "$A" -lt "$B" ] && grep -q "stopped $REC" "$T/out" && [ ! -e "$T/aktiv/$REC" ]
pruef $? "S1 a running set recording is stopped before the kern (rc $RC, stop lines ${A:-none} ${B:-none})"
# S2 the dry run names it and stops nothing
touch "$T/aktiv/$REC"; : > "$LOG"
stopp --alles --trocken > "$T/out" 2>&1
grep -q "would stop $REC" "$T/out" && [ -e "$T/aktiv/$REC" ] && ! grep -q ' stop ' "$LOG"
pruef $? "S2 --alles --trocken lists the recorder"
# S3 a recorder that does not stop is left over: exit 1 and named
HAENGT=$REC; stopp > "$T/out" 2>&1; RC=$?; HAENGT=""
[ "$RC" = 1 ] && grep -q "$REC" "$T/out"
pruef $? "S3 a recorder that stays is reported (rc $RC)"
echo "test_stop_recorder: $OK ok, $FEHL fail"
[ "$FEHL" = 0 ]
