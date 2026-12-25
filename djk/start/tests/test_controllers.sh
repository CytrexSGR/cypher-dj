#!/usr/bin/env bash
# The controller bridge with the studio: djk/start/controller.sh, shared by djk-start, djk-stop and djk-baustein.
# Nothing real runs: systemctl and systemd-run are stubs on PATH that model one unit store; HOME, XDG_RUNTIME_DIR and /dev/shm are temp.
# Points:
#   C1 no unit file installed: the start issues one transient user unit from djk/units/cypherdj-pult.service and reports it
#   C2 an installed unit that is not active: systemctl start, nothing else (no transient unit, no stop, no restart)
#   C3 an active unit (installed or transient): left alone
#   C4 a bridge that does not stay up: one warning line, rc 0; the transient unit is taken away, an installed one is left as it is
#   C5 a test instance never gets the bridge
#   C6 djk-start brings it up after the page
#   C7 djk-stop stops the transient unit of the studio, leaves an installed unit, and a test instance's stop touches neither
#   C8 djk-baustein pult an|aus on a machine without an installed unit and with one; --trocken changes nothing
#   C9 a studio without a desk mapping gets the shipped one once (controller/pult.json + controller_geraet = "pult" in kern.toml), because
#      the core loads nothing else; an own setting, an own mapping file, an installed unit and a test instance stay as they are
#   C10 the bridge can be switched off for good: CYPHERDJ_AUTOSTART_PULT=0, or an installed unit that is disabled or masked
#   C11 no access to the ALSA sequencer: the start says so instead of 'controllers ready'
# Usage: djk/start/tests/test_controllers.sh        Exit 0 when every point is OK, 1 otherwise.
set -uo pipefail
HIER=$(cd "$(dirname "$0")" && pwd)
START=$(cd "$HIER/.." && pwd)
DJK=$(cd "$START/.." && pwd)
T=$(mktemp -d "${TMPDIR:-/tmp}/djk-controllers-test.XXXX")
trap 'rm -rf "$T"' EXIT
OK=0; FEHL=0
pruef() { if [ "$1" = 0 ]; then echo "OK   $2"; OK=$((OK + 1)); else echo "FAIL $2"; FEHL=$((FEHL + 1)); fi; }

U=cypherdj-pult.service
mkdir -p "$T/stub" "$T/home" "$T/run" "$T/shm" "$T/state"
LOG="$T/log"; S="$T/state"
# The unit store: $S/<unit>.fragment (path of the unit file), $S/<unit>.active. STUB_CRASH=1: a started unit does not stay active.
cat > "$T/stub/systemctl" <<STUB
#!/usr/bin/env bash
echo "systemctl \$*" >> "$LOG"
shift   # --user
u=\${@: -1}
case "\$1" in
  show) cat "$S/\$u.fragment" 2>/dev/null;;
  is-active) if [ -e "$S/\$u.active" ]; then echo active; else echo inactive; exit 3; fi;;
  is-enabled) cat "$S/\$u.enabled" 2>/dev/null || echo enabled;;
  start) [ -n "\${STUB_CRASH:-}" ] || touch "$S/\$2.active"; [ -z "\${STUB_START_RC:-}" ] || exit "\$STUB_START_RC";;
  stop) rm -f "$S/\$2.active"; case "\$(cat "$S/\$2.fragment" 2>/dev/null)" in */systemd/transient/*) rm -f "$S/\$2.fragment";; esac;;
  list-units) [ -e "$S/\$u.active" ] && echo "\$u loaded active running";;
esac
exit 0
STUB
cat > "$T/stub/systemd-run" <<STUB
#!/usr/bin/env bash
echo "systemd-run \$*" >> "$LOG"
for a in "\$@"; do case "\$a" in
  --unit=*) n=\${a#--unit=}.service; echo "/run/user/1000/systemd/transient/\$n" > "$S/\$n.fragment"; [ -n "\${STUB_CRASH:-}" ] || touch "$S/\$n.active";;
esac; done
exit 0
STUB
chmod +x "$T/stub"/*
touch "$T/seq"   # stands for /dev/snd/seq (CYPHERDJ_SEQ_NODE): no point here depends on the groups of the user who runs the test
ENV=(env -i PATH="$T/stub:$PATH" HOME="$T/home" XDG_RUNTIME_DIR="$T/run" DJK_SHM_BASIS="$T/shm" CYPHERDJ_SEQ_NODE="$T/seq")
leer() { rm -f "$S"/*; : > "$LOG"; }
installed() { echo "$T/home/.config/systemd/user/$U" > "$S/$U.fragment"; }
transient() { echo "/run/user/1000/systemd/transient/$U" > "$S/$U.fragment"; }
# calls that change something (the questions is-active and show left out)
taten() { grep -v -e '^systemctl --user is-active' -e '^systemctl --user is-enabled' -e '^systemctl --user show' "$LOG"; }
# bring <instance> [env...]: the call of djk-start
bring() {
  local i=$1; shift
  "${ENV[@]}" "$@" bash -c '. "$1/controller.sh" || exit 9; DJK=$2; HIER=$1; SLICE=(--slice=cypherdj.slice); controller_bring_up "$3"' _ "$START" "$DJK" "$i" > "$T/out" 2> "$T/err"; RC=$?
}
RUNLINE="systemd-run --user --quiet --collect --slice=cypherdj.slice --unit=cypherdj-pult --description=cypherdj-pult (controller bridge APC20 + S8 -> kern hand_in) -p Type=simple -p Restart=always -p RestartSec=2 -- /usr/bin/python3 -u $DJK/hand_bruecke/pult_bridge.py"

# C1
leer; bring ""
[ "$RC" = 0 ] && [ "$(grep '^systemd-run' "$LOG")" = "$RUNLINE" ]; pruef $? "C1 no unit file: one transient unit from the unit file of the repository (rc $RC)"
[ "$(grep '^systemd-run' "$LOG")" = "$RUNLINE" ] || { grep '^systemd-run' "$LOG"; head -3 "$T/err"; }
grep -q '^  controllers ready ' "$T/out" && [ "$(wc -l < "$T/out")" = 1 ]; pruef $? "C1 one status line 'controllers ready ...' ($(head -1 "$T/out"))"

# C2
leer; installed; bring ""
[ "$RC" = 0 ] && [ "$(taten)" = "systemctl --user start $U" ]; pruef $? "C2 installed unit, not active: only systemctl start (got: $(taten | tr '\n' ';'))"
grep -q '^  controllers ready ' "$T/out"; pruef $? "C2 reports ready"

# C3
leer; installed; touch "$S/$U.active"; bring ""
[ "$RC" = 0 ] && [ -z "$(taten)" ] && grep -q '^  controllers ready ' "$T/out"; pruef $? "C3 installed and active: left alone"
leer; transient; touch "$S/$U.active"; bring ""
[ "$RC" = 0 ] && [ -z "$(taten)" ] && grep -q '^  controllers ready ' "$T/out"; pruef $? "C3 transient and active: left alone"

# C4
leer; bring "" STUB_CRASH=1
[ "$RC" = 0 ] && [ "$(wc -l < "$T/out")" = 1 ] && grep -q '^  warning .*controller' "$T/out" && [ ! -s "$T/err" ]; pruef $? "C4 a bridge that does not stay up: one warning line, rc 0 (rc $RC: $(head -1 "$T/out"))"
[ "$(taten | tail -2)" = "$(printf 'systemctl --user stop %s\nsystemctl --user reset-failed %s' "$U" "$U")" ]; pruef $? "C4 the transient unit is taken away again"
leer; installed; bring "" STUB_CRASH=1 STUB_START_RC=1
[ "$RC" = 0 ] && [ "$(taten)" = "systemctl --user start $U" ] && grep -q '^  warning .*controller' "$T/out" && [ ! -s "$T/err" ]; pruef $? "C4 an installed unit that fails: warning, nothing else done to it"

# C5
leer; bring h
[ "$RC" = 0 ] && [ ! -s "$LOG" ] && [ ! -s "$T/out" ]; pruef $? "C5 a test instance: nothing asked, started or said"

# C6
P=$(grep -n 'echo "  page       ready' "$START/djk-start" | cut -d: -f1); C=$(grep -n '^controller_bring_up "\$I"' "$START/djk-start" | cut -d: -f1)
[ -n "$P" ] && [ -n "$C" ] && [ "$C" -gt "$P" ] && grep -q '^\. "\$HIER/controller.sh"' "$START/djk-start"; pruef $? "C6 djk-start sources controller.sh and brings the bridge up after the page (lines $P, ${C:-none})"

# C7
stopp() { "${ENV[@]}" "$START/djk-stop" "$@" > "$T/out" 2> "$T/err"; RC=$?; }
leer; transient; touch "$S/$U.active"; stopp
[ "$RC" = 0 ] && grep -qx "systemctl --user stop $U" "$LOG" && [ ! -e "$S/$U.active" ] && grep -q "stopped $U" "$T/out"; pruef $? "C7 djk-stop stops the transient bridge (rc $RC)"
leer; installed; touch "$S/$U.active"; stopp
[ "$RC" = 0 ] && [ -e "$S/$U.active" ] && ! grep -Eq "^systemctl --user (stop|reset-failed|start|restart) $U" "$LOG"; pruef $? "C7 djk-stop leaves an installed bridge running (rc $RC)"
leer; transient; touch "$S/$U.active"; stopp --instanz h
[ -e "$S/$U.active" ] && ! grep -q "$U" "$LOG"; pruef $? "C7 djk-stop of a test instance does not touch the studio's bridge"
leer; transient; touch "$S/$U.active"; stopp --alles --trocken
grep -q "would stop $U" "$T/out" && [ -e "$S/$U.active" ]; pruef $? "C7 --alles --trocken names the transient bridge and stops nothing"

# C8
baustein() { "${ENV[@]}" "$START/djk-baustein" "$@" > "$T/out" 2> "$T/err"; RC=$?; }
leer; baustein pult an
[ "$RC" = 0 ] && grep -q '^systemd-run .*--unit=cypherdj-pult .*hand_bruecke/pult_bridge.py' "$LOG" && grep -qx '  pult an' "$T/out"; pruef $? "C8 pult an without an installed unit: transient unit (rc $RC)"
baustein pult aus
[ "$RC" = 0 ] && [ ! -e "$S/$U.active" ] && grep -qx "systemctl --user stop $U" "$LOG" && grep -qx '  pult aus' "$T/out"; pruef $? "C8 pult aus stops it (rc $RC)"
leer; installed; baustein pult an
[ "$RC" = 0 ] && [ "$(taten)" = "systemctl --user start $U" ]; pruef $? "C8 pult an with an installed unit: systemctl start, as before"
leer; installed; baustein pult an --trocken
[ "$RC" = 0 ] && [ -z "$(taten)" ] && grep -qx "systemctl --user start $U" "$T/out"; pruef $? "C8 pult an --trocken with an installed unit prints and changes nothing"
leer; baustein pult an --trocken
[ "$RC" = 0 ] && [ -z "$(taten)" ] && grep -q '^systemd-run .*--unit=cypherdj-pult' "$T/out"; pruef $? "C8 pult an --trocken without one prints the transient line and changes nothing"
leer; baustein pult an --instanz h
[ "$RC" = 2 ] && [ ! -s "$LOG" ]; pruef $? "C8 a test instance is refused"
leer; STUB_CRASH=1; ENV+=(STUB_CRASH=1); baustein pult an
[ "$RC" = 5 ] && grep -q 'pult did not start' "$T/err"; pruef $? "C8 pult an that does not stay up: exit 5 (rc $RC)"

# C9
ENV=("${ENV[@]/STUB_CRASH=1/STUB_CRASH=}")
H="$T/home/.config/cypherdj"; SHIPPED="$DJK/config/controller/pult.json"
frisch() { leer; rm -rf "$H"; mkdir -p "$H"; }
seed() {  # $1 instance: the call of djk-start before it starts the core
  "${ENV[@]}" bash -c '. "$1/controller.sh" || exit 9; DJK=$2; controller_seed_mapping "$3"' _ "$START" "$DJK" "$1" > "$T/out" 2> "$T/err"; RC=$?
}
geraet() { python3 -I -c 'import sys,tomllib; d=tomllib.load(open(sys.argv[1],"rb")); print(d.get("version"), d.get("controller_geraet", "-"), d.get("graph_faeden", "-"))' "$H/kern.toml" 2>&1; }

frisch; seed ""
[ "$RC" = 0 ] && cmp -s "$H/controller/pult.json" "$SHIPPED"; pruef $? "C9 fresh home: the shipped desk mapping lies in controller/pult.json (rc $RC)"
[ "$(geraet)" = "1 pult -" ]; pruef $? "C9 fresh home: kern.toml is valid and names it ($(geraet))"
[ "$(wc -l < "$T/out")" = 1 ] && grep -q '^  mapping    installed ' "$T/out" && [ ! -s "$T/err" ]; pruef $? "C9 one line says what was written ($(head -1 "$T/out"))"
cp "$H/kern.toml" "$T/vorher"; seed ""
[ "$RC" = 0 ] && cmp -s "$H/kern.toml" "$T/vorher" && [ ! -s "$T/out" ]; pruef $? "C9 the second start changes and says nothing"
printf 'version = 1\n' > "$H/kern.toml"; seed ""
[ "$(geraet)" = "1 - -" ]; pruef $? "C9 once: a setting removed afterwards stays removed ($(geraet))"

frisch; printf '# mine\nversion = 1\ngraph_faeden = 4' > "$H/kern.toml"; seed ""   # no newline at the end
[ "$(geraet)" = "1 pult 4" ] && grep -qx '# mine' "$H/kern.toml"; pruef $? "C9 an existing kern.toml keeps its lines and gets the setting ($(geraet))"
for eigen in '""' '"softcontroller"'; do
  frisch; printf 'version = 1\ncontroller_geraet = %s\n' "$eigen" > "$H/kern.toml"; cp "$H/kern.toml" "$T/vorher"; seed ""
  [ "$RC" = 0 ] && cmp -s "$H/kern.toml" "$T/vorher"; pruef $? "C9 an own controller_geraet = $eigen stays"
done
frisch; mkdir -p "$H/controller"; echo '{"own":1}' > "$H/controller/pult.json"; printf 'version = 1\n' > "$H/kern.toml"; seed ""
[ "$RC" = 0 ] && [ "$(cat "$H/controller/pult.json")" = '{"own":1}' ] && [ "$(geraet)" = "1 - -" ]; pruef $? "C9 an own mapping file: neither it nor kern.toml is touched"
# a factory change reaches an existing copy: only controls his file does not use, each factory entry is offered once
eintrag() { python3 -I -c 'import json,sys; d=json.load(open(sys.argv[1])); print(" ".join(str(e["nachricht"]["nr"])+"="+e["ziel"] for e in d["eintraege"]))' "$H/controller/pult.json" 2>&1; }
alt() { mkdir -p "$H/controller"; printf '%s' '{"version":1,"geraet":"pult","eintraege":[{"nachricht":{"typ":"cc","kanal":1,"nr":7},"ziel":"mine","art":"absolut"}]}' > "$H/controller/pult.json"; }
werk() { mkdir -p "$T/werk/config/controller"; python3 -I -c 'import json,sys; json.dump({"version":1,"geraet":"pult","eintraege":[{"nachricht":{"typ":"cc","kanal":1,"nr":int(n)},"ziel":"f"+n,"art":"absolut"} for n in sys.argv[2:]]},open(sys.argv[1],"w"))' "$T/werk/config/controller/pult.json" "$@"; }
neu() { "${ENV[@]}" bash -c '. "$1/controller.sh" || exit 9; DJK=$2; controller_seed_mapping ""' _ "$START" "$T/werk" > "$T/out" 2> "$T/err"; RC=$?; }
frisch; installed; alt; cp "$H/controller/pult.json" "$T/vorher"; werk 7 8; neu
[ "$RC" = 0 ] && [ "$(eintrag)" = "7=mine 8=f8" ] && cmp -s "$H/controller/pult.json.bak" "$T/vorher"; pruef $? "C9 a new factory entry comes into an existing copy, his own stays, a backup is kept ($(eintrag))"
printf '%s' '{"version":1,"geraet":"pult","eintraege":[]}' > "$H/controller/pult.json"; werk 7 8 9; neu
[ "$(eintrag)" = "9=f9" ]; pruef $? "C9 an entry he removed stays removed, the next new one arrives ($(eintrag))"
[ "$(cd "$H/controller" && ls *.json)" = pult.json ]; pruef $? "C9 the record is no *.json: the page reads every one of those as a mapping ($(ls "$H/controller" | tr '\n' ' '))"
: > "$H/controller/pult.offered.state"; werk 7 8 9 10; neu
[ "$RC" = 0 ] && [ "$(eintrag)" = "9=f9 7=f7 8=f8 10=f10" ]; pruef $? "C9 an unreadable record counts as none and does not stop later merges ($(eintrag))"
frisch; alt; python3 -I - "$H/controller/pult.json" <<'PY'
import json, sys; d = json.load(open(sys.argv[1])); d["eintraege"] = [{"nachricht": {"typ": "cc", "kanal": 1, "nr": 120}, "ziel": "f8", "art": "absolut"}]
json.dump(d, open(sys.argv[1], "w"))
PY
werk 8 9; neu
[ "$(eintrag)" = "120=f8 9=f9" ]; pruef $? "C9 first run: a binding he moved does not come back on its old control ($(eintrag))"
# the core refuses a whole map with more than 512 entries (MAX_EINTRAEGE): the merge fills up to there and says what is left
voll() { python3 -I -c 'import json,sys; json.dump({"version":1,"geraet":"pult","eintraege":[{"nachricht":{"typ":"note","kanal":1+i//128,"nr":i%128},"ziel":"o%d"%i,"art":"taste"} for i in range(int(sys.argv[2]))]},open(sys.argv[1],"w"))' "$H/controller/pult.json" "$1"; }
anzahl() { python3 -I -c 'import json,sys; print(len(json.load(open(sys.argv[1]))["eintraege"]))' "$H/controller/pult.json"; }
frisch; mkdir -p "$H/controller"; voll 510; werk 7 8 9 10 11; neu
[ "$RC" = 0 ] && [ "$(anzahl)" = 512 ] && grep -q '^  warning .*3 new factory' "$T/err"; pruef $? "C9 his map never grows past what the core loads ($(anzahl); $(head -1 "$T/err"))"
voll 500; neu
[ "$(anzahl)" = 503 ]; pruef $? "C9 what did not fit arrives once there is room, what did stays removed ($(anzahl))"
frisch; alt; werk 7; python3 -I - "$T/werk/config/controller/pult.json" <<'PY'
import json, sys; d = json.load(open(sys.argv[1])); d["leds"] = [{"name": "lamp", "nachricht": {"typ": "note", "kanal": 1, "nr": 57}, "werte": {"aus": 0, "an": 1}}]
json.dump(d, open(sys.argv[1], "w"))
PY
neu; neu
[ "$(python3 -I -c 'import json,sys; print(" ".join(l["name"] for l in json.load(open(sys.argv[1])).get("leds",[])))' "$H/controller/pult.json")" = lamp ]; pruef $? "C9 a new factory lamp comes into an existing copy, once"

frisch; installed; seed ""
[ "$RC" = 0 ] && [ ! -e "$H/controller" ] && [ ! -e "$H/kern.toml" ]; pruef $? "C9 an installed bridge unit (somebody's own setup): nothing is written"
frisch; seed h
[ "$RC" = 0 ] && [ ! -e "$H/controller" ] && [ ! -e "$H/kern.toml" ] && [ ! -s "$LOG" ]; pruef $? "C9 a test instance: nothing is written"
frisch; printf 'version = [\n' > "$H/kern.toml"; cp "$H/kern.toml" "$T/vorher"; seed ""
[ "$RC" != 0 ] && cmp -s "$H/kern.toml" "$T/vorher" && [ ! -e "$H/controller/pult.json" ]; pruef $? "C9 a broken kern.toml is not written to, the call reports it (rc $RC)"

A=$(grep -n 'controller_seed_mapping "\$I"' "$START/djk-start" | cut -d: -f1); B=$(grep -n '^start_stand_schreiben$' "$START/djk-start" | cut -d: -f1); K=$(grep -n '^starte "\$U_KERN"' "$START/djk-start" | cut -d: -f1)
[ -n "$A" ] && [ "$A" -lt "$B" ] && [ "$B" -lt "$K" ]; pruef $? "C9 djk-start does it before it stores the start state and starts the core (lines ${A:-none}, $B, $K)"
grep -q '^\[ -n "\$KERN_KONFIG" \] || controller_seed_mapping "\$I"' "$START/djk-start"; pruef $? "C9 djk-start leaves a kern configuration given with --kern-konfig alone"

# C10
rm -rf "$H"
leer; bring "" CYPHERDJ_AUTOSTART_PULT=0
[ "$RC" = 0 ] && [ -z "$(taten)" ] && [ "$(wc -l < "$T/out")" = 1 ] && grep -q '^  controllers off ' "$T/out"; pruef $? "C10 CYPHERDJ_AUTOSTART_PULT=0: nothing is started ($(head -1 "$T/out"))"
leer; bring "" CYPHERDJ_AUTOSTART_PULT=1
[ "$RC" = 0 ] && grep -q '^systemd-run' "$LOG" && grep -q '^  controllers ready ' "$T/out"; pruef $? "C10 CYPHERDJ_AUTOSTART_PULT=1: started"
for w in disabled masked; do
  leer; installed; echo "$w" > "$S/$U.enabled"; bring ""
  [ "$RC" = 0 ] && [ -z "$(taten)" ] && grep -q "^  controllers off .*$w" "$T/out"; pruef $? "C10 an installed unit that is $w is not started again (got: $(taten | tr '\n' ';') $(head -1 "$T/out"))"
done
leer; installed; echo disabled > "$S/$U.enabled"; touch "$S/$U.active"; bring ""
grep -q '^  controllers ready ' "$T/out" && [ -z "$(taten)" ]; pruef $? "C10 a disabled unit that runs is reported as running"
leer; installed; echo disabled > "$S/$U.enabled"; baustein pult an
[ "$RC" = 0 ] && [ "$(taten)" = "systemctl --user start $U" ]; pruef $? "C10 pult an asks for it, so a disabled unit is started"
leer; ENV+=(CYPHERDJ_AUTOSTART_PULT=0); baustein pult an; ENV=("${ENV[@]/CYPHERDJ_AUTOSTART_PULT=0/CYPHERDJ_AUTOSTART_PULT=1}")
[ "$RC" = 0 ] && grep -q '^systemd-run' "$LOG"; pruef $? "C10 pult an asks for it, so the setting does not stop it"
python3 -I - "$DJK/config/bausteine.json" "$DJK/config/einstellungen.json" <<'PY'
import json, sys
block = next(b for b in json.load(open(sys.argv[1])) if b["id"] == "pult")
d = json.load(open(sys.argv[2]))
e = next(x for x in (d if isinstance(d, list) else d["einstellungen"]) if x["id"] == block["autostart"])
ok = e["speicher"] == {"art": "env", "name": "CYPHERDJ_AUTOSTART_PULT"} and e["vorgabe"] is True and e["sicht"] == "nutzer"
sys.exit(0 if ok else f"autostart switch of the pult block is {e['id']}: {e['speicher']}")
PY
pruef $? "C10 the 'with the studio' switch of the settings page writes the variable the start reads"

# C11
leer; rm "$T/seq"; bring ""
[ "$RC" = 0 ] && [ "$(wc -l < "$T/out")" = 1 ] && grep -q '^  warning .*controllers.*group audio' "$T/out" && ! grep -q 'controllers ready' "$T/out"; pruef $? "C11 no sequencer access: the start names the group instead of 'ready' ($(head -1 "$T/out"))"
touch "$T/seq"

echo "$OK OK, $FEHL FAIL"
[ "$FEHL" = 0 ]
