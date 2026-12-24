#!/usr/bin/env bash
# Test for the cypher-dj launcher: stubs for djk-start, djk-stop, djk-starter, pactl and curl in a temp root; nothing
# real is started, no unit is touched, no request leaves the machine.
# Usage: djk/start/tests/test_cypher_dj.sh   (exit 0 all OK, 1 at least one FAIL)
set -uo pipefail
HIER=$(cd "$(dirname "$0")" && pwd)
LAUNCHER=$(cd "$HIER/.." && pwd)/cypher-dj
T=$(mktemp -d "${TMPDIR:-/tmp}/cypher-dj-test.XXXX")
trap 'rm -rf "$T"' EXIT
OK=0; FAIL=0
check() { if [ "$1" = 0 ]; then echo "OK   $2"; OK=$((OK + 1)); else echo "FAIL $2"; FAIL=$((FAIL + 1)); fi; }

# Layout like the package: <root>/djk/start/{cypher-dj,stubs}, <root>/djk/hand/hand.ts, /usr/bin symlink stand-in.
ROOT="$T/opt/cypher-dj"
mkdir -p "$ROOT/djk/start" "$ROOT/djk/hand" "$T/bin" "$T/stubbin" "$T/home"
cp "$LAUNCHER" "$ROOT/djk/start/cypher-dj" 2>/dev/null || true
cp "$(dirname "$LAUNCHER")/orte.sh" "$ROOT/djk/start/orte.sh"   # the launcher sources it (package spec D4 to D6)
cp "$(dirname "$LAUNCHER")/ports.sh" "$ROOT/djk/start/ports.sh"   # orte.sh sources it (the port rule)
chmod +x "$ROOT/djk/start/cypher-dj" 2>/dev/null || true
ln -s "$ROOT/djk/start/cypher-dj" "$T/bin/cypher-dj"
LOG="$T/log"
for s in djk-start djk-stop djk-starter djk-doctor djk-bericht; do
  cat > "$ROOT/djk/start/$s" <<STUB
#!/usr/bin/env bash
echo "$s \$*" >> "$LOG"
if [ "$s" = djk-start ] && [ "\${1:-}" = --zustand ]; then exit "\${STUB_ZUSTAND_RC:-1}"; fi
if [ "$s" = djk-start ]; then   # STUB_START_RCS: one exit code per try
  set -- \${STUB_START_RCS:-\${STUB_START_RC:-0}}; shift \$(( \$(grep '^djk-start ' "$LOG" | grep -vc -- '--zustand') - 1 )); exit "\${1:-0}"
fi
if [ "$s" = djk-starter ] && [ "\${1:-}" = --pending ]; then printf '%s' "\${STUB_PENDING:-}"; exit 0; fi
if [ "$s" = djk-doctor ]; then exit "\${STUB_DOCTOR_RC:-0}"; fi
exit 0
STUB
  chmod +x "$ROOT/djk/start/$s"
done
cat > "$T/stubbin/pactl" <<STUB
#!/usr/bin/env bash
echo "pactl \$*" >> "$LOG"
[ "\${STUB_PACTL_FAIL:-0}" = 1 ] && exit 1
echo "\${STUB_SINK-alsa_output.test}"
STUB
cat > "$T/stubbin/curl" <<STUB
#!/usr/bin/env bash
echo "curl \$*" >> "$LOG"
[ "\${STUB_CURL_TIMEOUT:-0}" = 1 ] && exit 28
case "\$*" in
  *proj/oeffnen*) body=\${STUB_OEFFNEN_BODY-'{"slug":"demo","rev":1}'}; code=\${STUB_OEFFNEN_CODE:-200};;
  *) body=\${STUB_TRANSPORT_BODY-'{"ok":true,"quittung":{"status":0}}'}; code=\${STUB_TRANSPORT_CODE:-200};;
esac
printf '%s\n%s' "\$body" "\$code"
STUB
for s in systemctl systemd-run; do
  printf '#!/usr/bin/env bash\necho "%s $*" >> "%s"\nexit "${STUB_SYSTEMD_RC:-0}"\n' "$s" "$LOG" > "$T/stubbin/$s"
done
chmod +x "$T/stubbin/pactl" "$T/stubbin/curl" "$T/stubbin/systemctl" "$T/stubbin/systemd-run"

CJ="$T/bin/cypher-dj"
run() { : > "$LOG"; PATH="$T/stubbin:$PATH" HOME="$T/home" CYPHERDJ_UID=${CYPHERDJ_UID:-1000} "$@" > "$T/out" 2> "$T/err"; RC=$?; }

# anchor: the launcher must exist
[ -x "$LAUNCHER" ]; check $? "launcher exists and is executable"
[ -x "$ROOT/djk/start/cypher-dj" ] || { echo "no launcher, stopping"; echo "$OK OK, $FAIL FAIL"; exit 1; }

# start with sink, without Surge
run "$CJ" start
[ "$RC" = 0 ]; check $? "start rc 0 (rc $RC)"
grep -qx "djk-starter " "$LOG"; check $? "start runs djk-starter"
grep -qx "djk-start --master alsa_output.test:playback_F --cue-auto --ton-frei --autostart-vorgaben --melodie baukasten --bass rb338" "$LOG"
check $? "start args: sink, no Surge adds baukasten/rb338"

# the wrapper no longer names the blocks: they come from the autostart settings (djk-start --autostart-vorgaben, defaults strudel, instruments, bk streams)
! grep -q -- '--strudel\|--instrumente\|--bk-stroeme' "$LOG"; check $? "start passes none of --strudel, --instrumente, --bk-stroeme (the settings decide)"

# the loop set of the Marschbefehl starter takes minutes: after a good start, in the background, at idle priority, and only while it is missing
! grep -q '^systemd-run' "$LOG"; check $? "start with nothing pending: no background unit"
STUB_PENDING=loopset run "$CJ" start
[ "$RC" = 0 ] && grep -q '^systemd-run .*--unit=cypherdj-starter-rest .*CPUSchedulingPolicy=idle .*/djk-starter --nur loopset$' "$LOG" \
  && [ "$(grep -n '^systemd-run' "$LOG" | cut -d: -f1)" -gt "$(grep -n '^djk-start --master' "$LOG" | cut -d: -f1)" ] && grep -q "in the background" "$T/out"
check $? "start with the loop set missing: rendered in the background after the studio is up, one line says so"
STUB_PENDING=loopset STUB_START_RC=1 run "$CJ" start
[ "$RC" = 1 ] && ! grep -q '^systemd-run' "$LOG"; check $? "a failed start passes its code on and renders nothing (rc $RC)"
STUB_PENDING=loopset STUB_SYSTEMD_RC=1 run "$CJ" start
[ "$RC" = 0 ] && ! grep -q "in the background" "$T/out"; check $? "a unit that does not start is no failed start, and nothing is promised (rc $RC)"

# with Surge
mkdir -p "$T/home/.local/lib/cypherdj/lv2/Surge XT.lv2"; : > "$T/home/.local/lib/cypherdj/lv2/Surge XT.lv2/manifest.ttl"
run "$CJ" start
grep -qx "djk-start --master alsa_output.test:playback_F --cue-auto --ton-frei --autostart-vorgaben" "$LOG"
check $? "start args with Surge: no melodie/bass override"
rm -rf "$T/home/.local"

# no sink: empty, and pactl failing
STUB_SINK="" run "$CJ" start
grep -q '^djk-start ' "$LOG" && ! grep -q -- '--master\|--ton-frei' "$LOG"
check $? "no sink (empty): no --master/--ton-frei"
grep -qi "silent" "$T/out" "$T/err"; check $? "no sink (empty): a line says silent sink"
grep -q '^djk-start --cue-auto --autostart-vorgaben' "$LOG"; check $? "no sink: the headphones still come from the setting or the automatic (--cue-auto)"
STUB_PACTL_FAIL=1 run "$CJ" start
grep -q '^djk-start ' "$LOG" && ! grep -q -- '--master\|--ton-frei' "$LOG"
check $? "no sink (pactl fails): no --master/--ton-frei"
grep -qi "silent" "$T/out" "$T/err"; check $? "no sink (pactl fails): a line says silent sink"

# audio output setting (CYPHERDJ_MASTER, registry audio.master): the wrapper passes no --master then, still --cue-auto --ton-frei
unset CYPHERDJ_MASTER CYPHERDJ_UMGEBUNG
CYPHERDJ_MASTER=alsa_output.eigene run "$CJ" start
grep -qx "djk-start --cue-auto --ton-frei --autostart-vorgaben --melodie baukasten --bass rb338" "$LOG" && ! grep -q -- '--master' "$LOG"
check $? "setting in the environment: no --master, --cue-auto --ton-frei kept"
mkdir -p "$T/home/.config/cypherdj"; echo 'CYPHERDJ_MASTER="alsa_output.aus-datei"' > "$T/home/.config/cypherdj/umgebung.env"
run "$CJ" start
grep -qx "djk-start --cue-auto --ton-frei --autostart-vorgaben --melodie baukasten --bass rb338" "$LOG" && ! grep -q -- '--master' "$LOG"
check $? "setting in the owner umgebung file: no --master"
STUB_SINK="" run "$CJ" start
grep -qx "djk-start --cue-auto --ton-frei --autostart-vorgaben --melodie baukasten --bass rb338" "$LOG" && ! grep -qi "silent" "$T/out" "$T/err"
check $? "setting set, no default sink: no silent-sink note, same args"
printf '# CYPHERDJ_MASTER=x\nCYPHERDJ_MASTER=""\nCYPHERDJ_MASTERX=y\n' > "$T/home/.config/cypherdj/umgebung.env"
run "$CJ" start
grep -qx "djk-start --master alsa_output.test:playback_F --cue-auto --ton-frei --autostart-vorgaben --melodie baukasten --bass rb338" "$LOG"
check $? "commented, empty or look-alike lines do not count as the setting"
CYPHERDJ_MASTER="" run "$CJ" start
grep -qx "djk-start --master alsa_output.test:playback_F --cue-auto --ton-frei --autostart-vorgaben --melodie baukasten --bass rb338" "$LOG"
check $? "empty setting counts as unset"
rm -rf "$T/home/.config"

# the wrapper never switches the headphones off itself (they used to be off in every package start)
! grep -q -- '--ohne-cue' "$LAUNCHER"; check $? "the launcher names no --ohne-cue"

# already running
STUB_ZUSTAND_RC=0 run "$CJ" start
[ "$RC" = 0 ] && grep -q "already running" "$T/out" && ! grep -q '^djk-start --master\|^djk-starter' "$LOG"
check $? "already running: rc 0, says so, starts nothing"

# a start that rolled back (exit 5: a unit died or did not come up in time) is tried once more, with the same call; any other refusal is final
tries() { grep '^djk-start ' "$LOG" | grep -v -- '--zustand'; }
STUB_START_RCS="5 0" STUB_PENDING=loopset run "$CJ" start
[ "$RC" = 0 ] && [ "$(tries | wc -l)" = 2 ] && [ "$(tries | sort -u | wc -l)" = 1 ] && grep -q "trying once more" "$T/err" && grep -q '^systemd-run .*--unit=cypherdj-starter-rest' "$LOG"
check $? "start rolled back once: tried again with the same call, rc 0, the rest follows (rc $RC, $(tries | wc -l) tries)"
STUB_START_RCS="5 5" STUB_PENDING=loopset run "$CJ" start
[ "$RC" = 5 ] && [ "$(tries | wc -l)" = 2 ] && ! grep -q '^systemd-run' "$LOG"
check $? "start rolled back twice: rc 5, no third try, nothing rendered (rc $RC, $(tries | wc -l) tries)"
STUB_START_RCS="2 0" run "$CJ" start
[ "$RC" = 2 ] && [ "$(tries | wc -l)" = 1 ]
check $? "a refused start (rc 2) is not repeated (rc $RC, $(tries | wc -l) tries)"

# root refusal
CYPHERDJ_UID=0 run "$CJ" start
[ "$RC" = 2 ] && [ "$(cat "$T/out" "$T/err" | wc -l)" = 1 ] && ! grep -q '^djk-start\|^djk-starter' "$LOG"
check $? "root: rc 2, one line, nothing started (rc $RC)"

# stop / status pass through
run "$CJ" stop; grep -qx "djk-stop " "$LOG"; check $? "stop calls djk-stop"
grep -qx "systemctl --user stop cypherdj-starter-rest.service" "$LOG"; check $? "stop ends a render in the background"
run "$CJ" status; grep -qx "djk-start --zustand" "$LOG"; check $? "status calls djk-start --zustand"

# demo
run "$CJ" demo
[ "$RC" = 0 ] && grep -q 'curl .*127.0.0.1:47300/proj/oeffnen' "$LOG" && grep -q '"slug":"demo"' "$LOG" \
  && grep -q 'curl .*127.0.0.1:47300/proj/transport' "$LOG" && grep -q '"aktion":"start"' "$LOG" \
  && grep -q 'application/json' "$LOG" && grep -q 'http://127.0.0.1:47300/' "$T/out"
check $? "demo: open demo, transport start, JSON content type, prints page URL (rc $RC)"

run "$CJ" demo marschbefehl
[ "$RC" = 0 ] && grep -q '"slug":"marschbefehl"' "$LOG" && grep -q 'proj/transport' "$LOG" && grep -q "marschbefehl project plays" "$T/out"
check $? "demo marschbefehl: opens and plays that project (rc $RC)"
run "$CJ" demo other
[ "$RC" = 2 ] && ! grep -q 'proj/oeffnen' "$LOG" && grep -q "unknown project" "$T/err"
check $? "demo: an unknown name is refused before any request (rc $RC)"

# demo failure paths
STUB_TRANSPORT_BODY='{"ok":false,"quittung":{"status":7,"grund":"ki_stopp"}}' run "$CJ" demo
[ "$RC" = 1 ] && grep -q '"ok":false' "$T/err" && ! grep -q "plays" "$T/out"
check $? "demo: transport ok:false -> rc 1, answer shown, no success line (rc $RC)"
STUB_OEFFNEN_CODE=409 STUB_OEFFNEN_BODY='{"fehler":"live_laeuft"}' run "$CJ" demo
[ "$RC" = 1 ] && grep -q "a live set is playing" "$T/err" && ! grep -q 'proj/transport' "$LOG"
check $? "demo: 409 live_laeuft -> understandable line, rc 1, no transport call (rc $RC)"
STUB_OEFFNEN_CODE=500 STUB_OEFFNEN_BODY='{"fehler":"boom"}' run "$CJ" demo
[ "$RC" = 1 ] && grep -q boom "$T/err" && ! grep -q 'proj/transport' "$LOG"
check $? "demo: open fails -> rc 1 with answer, no transport call"
STUB_CURL_TIMEOUT=1 run "$CJ" demo
[ "$RC" = 1 ] && grep -q "does not answer" "$T/err"
check $? "demo: timeout -> rc 1, says studio does not answer"
run "$CJ" demo
grep -q -- '--max-time 30 .*proj/oeffnen' "$LOG" && grep -q -- '--max-time 10 .*proj/transport' "$LOG"
check $? "demo: curl --max-time 30 (open) and 10 (transport)"

# mcp
run "$CJ" mcp
python3 -I - "$T/out" "$ROOT" <<'PY'
import json, sys
lines = open(sys.argv[1]).read().splitlines()
assert len(lines) == 1, lines
d = json.loads(lines[0])
c = d["cypher-dj"]
assert c["args"] == [sys.argv[2] + "/djk/hand/hand.ts"], c
assert c["command"] == "/usr/bin/node", c
PY
check $? "mcp: one JSON line, names the temp root via symlink, node /usr/bin/node"
mkdir -p "$ROOT/node/bin"; : > "$ROOT/node/bin/node"; chmod +x "$ROOT/node/bin/node"
run "$CJ" mcp
grep -q "\"command\":\"$ROOT/node/bin/node\"" "$T/out"; check $? "mcp: bundled node preferred"
CYPHERDJ_NODE=/opt/x/node run "$CJ" mcp
grep -q '"command":"/opt/x/node"' "$T/out"; check $? "mcp: CYPHERDJ_NODE wins"

# mcp with a quote and a backslash in the root path
QROOT="$T/q\"x\\y"
mkdir -p "$QROOT/djk/start" "$QROOT/djk/hand"
cp "$ROOT/djk/start/cypher-dj" "$QROOT/djk/start/cypher-dj"
run "$QROOT/djk/start/cypher-dj" mcp
python3 -I - "$T/out" "$QROOT" <<'PY'
import json, sys
d = json.loads(open(sys.argv[1]).read())
assert d["cypher-dj"]["args"] == [sys.argv[2] + "/djk/hand/hand.ts"], d
PY
check $? "mcp: root with quote and backslash still parses as JSON and names the root"

# doctor: arguments pass through, the stub's exit code is the launcher's
run "$CJ" doctor --instanz i; [ "$RC" = 0 ] && grep -qx "djk-doctor --instanz i" "$LOG"; check $? "doctor: passes --instanz i through (rc $RC)"
STUB_DOCTOR_RC=1 run "$CJ" doctor; [ "$RC" = 1 ]; check $? "doctor: returns the doctor's exit code 1 (rc $RC)"

# report: arguments pass through
run "$CJ" report --ohne-journal --instanz d; [ "$RC" = 0 ] && grep -qx "djk-bericht --ohne-journal --instanz d" "$LOG"; check $? "report: passes its flags through (rc $RC)"
run "$CJ" help; grep -q "report" "$T/out"; check $? "help names report"

# unknown / help
run "$CJ" frobnicate; [ "$RC" = 2 ] && grep -q "start" "$T/out" "$T/err"; check $? "unknown command: help, rc 2 (rc $RC)"
run "$CJ"; [ "$RC" = 2 ]; check $? "no command: rc 2 (rc $RC)"
run "$CJ" help; [ "$RC" = 0 ] && grep -q "demo" "$T/out" && grep -q "doctor" "$T/out"; check $? "help: rc 0"

# workshop: the setup script gets the arguments; `start` asks it for the one hint line (stub script: nothing is installed)
cat > "$ROOT/djk/start/workshop_setup.py" <<PY
import sys
open("$LOG", "a").write("workshop " + " ".join(sys.argv[1:]) + "\\n")
if sys.argv[1:] == ["--hint"]:
    print("Your own tracks: run  cypher-dj workshop  once (downloads about 1 MB), then PREPARE works.")
PY
run "$CJ" workshop --status; [ "$RC" = 0 ] && grep -qx "workshop --status" "$LOG"; check $? "workshop: passes its arguments to workshop_setup.py (rc $RC)"
run "$CJ" start
grep -qx "workshop --hint" "$LOG" && [ "$(grep -c 'cypher-dj workshop' "$T/out")" = 1 ] && grep -q '^djk-start ' "$LOG"
check $? "start: one line about the workshop, then the studio starts"
CYPHERDJ_UID=0 run "$CJ" start; ! grep -q "^workshop" "$LOG"; check $? "start as root: no workshop question"
run "$CJ" help; grep -q "^  workshop " "$T/out"; check $? "help names workshop"
rm "$ROOT/djk/start/workshop_setup.py"
run "$CJ" start; [ "$RC" = 0 ] && ! grep -q "workshop" "$T/out" "$T/err"; check $? "start without the setup script: silent, rc 0"

# incidents: arguments go to the TypeScript CLI under the node the launcher resolves (stub node: nothing real runs)
cat > "$T/stubbin/node" <<STUB
#!/usr/bin/env bash
echo "node \$*" >> "$LOG"
STUB
chmod +x "$T/stubbin/node"
CYPHERDJ_NODE="$T/stubbin/node" run "$CJ" incidents --since today
[ "$RC" = 0 ] && grep -qx "node $ROOT/djk/conductor/src/incidents_cli.ts --since today" "$LOG"
check $? "incidents: runs node on incidents_cli.ts with the arguments (rc $RC)"
run "$CJ" help; grep -q "incidents" "$T/out"; check $? "help names incidents"

echo "$OK OK, $FAIL FAIL"
[ "$FAIL" = 0 ]
