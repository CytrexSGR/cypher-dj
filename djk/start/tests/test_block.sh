#!/usr/bin/env bash
# Plan 2026-12-14 task 13: djk-baustein, the stop verbs of djk-stroeme and djk-instrumente, and the autostart settings of djk-start.
# Nothing real runs: systemctl, systemd-run, pw-link, ss and journalctl are stubs on PATH, every call lands in a log; the scripts run from a copy of
# the start folder with stub djk-stroeme/djk-instrumente where the test needs to see only the call; HOME, XDG_RUNTIME_DIR and /dev/shm are temp.
# The test instance is "h"; CYPHERDJ_BAUSTEIN_KEIN_BETRIEB=1 makes djk-baustein refuse the studio, so a slip cannot reach it.
# Points:
#   B1 strudel aus stops cypherdj-erzeuger, -erzeuger2, -erzeuger3 of the instance (and nothing of the studio)
#   B2 strudel an issues the same systemd-run lines as the generator function of djk-start (golden strings of test_kit_wahl K3, instance h); --trocken prints the same
#   B3 strudel an with a running bass host puts erzeuger2/3 on midi (--ziel), a running generator is left alone
#   B4 pult an/aus with an installed unit -> systemctl --user start|stop cypherdj-pult.service; refused for a test instance (the transient unit of a
#      machine without one: test_controllers.sh C8)
#   B5 bk_stroeme and instrumente and arr1 call djk-stroeme / djk-instrumente (an with the kern port, aus with stopp); instrumente an needs strudel
#   B6 refusals: unknown id, bad verb, the studio under KEIN_BETRIEB; nothing was called
#   B7 djk-stroeme stopp and djk-instrumente stopp (kanten lines of that host only; erzeuger2/3 back on the kit; arr1 leaves the generators alone)
#   B8 autostart_aufloesen: unset = off, set 1 = on, --autostart-vorgaben defaults, flag wins over 0, instruments need strudel
#   B9 djk-start --vorlagen-nach: the autostart setting reaches the page (--kit), unset does not, a flag stays as before
#   B10 cypher-dj start passes --autostart-vorgaben and none of the old block flags
# Usage: tests/test_block.sh        Exit 0 when every point is OK, 1 otherwise.
set -uo pipefail
HIER=$(cd "$(dirname "$0")" && pwd)
START=$(cd "$HIER/.." && pwd)
DJK=$(cd "$START/.." && pwd)
T=$(mktemp -d "${TMPDIR:-/tmp}/djk-baustein-test.XXXX")
trap 'rm -rf "$T"' EXIT
OK=0; FEHL=0
pruef() { if [ "$1" = 0 ]; then echo "OK   $2"; OK=$((OK + 1)); else echo "FEHL $2"; FEHL=$((FEHL + 1)); fi; }

# layout: $T/djk/{start,ablage,config,generator} like the package; start holds copies, so the stubs can stand beside them
PK="$T/djk/start"; mkdir -p "$PK" "$T/home" "$T/run" "$T/shm" "$T/stub"
for f in djk-baustein djk-stroeme djk-instrumente generator.sh controller.sh autostart.sh orte.sh ports.sh pult.sh kit_choice.sh placement.sh quantum.sh; do cp "$START/$f" "$PK/$f"; done
ln -s "$DJK/ablage" "$T/djk/ablage"; ln -s "$DJK/config" "$T/djk/config"
LOG="$T/log"; AKTIV="$T/aktiv"; EXECS="$T/execs"; mkdir -p "$AKTIV" "$EXECS"
cat > "$T/stub/systemctl" <<STUB
#!/usr/bin/env bash
echo "systemctl \$*" >> "$LOG"
shift   # --user
case "\$1" in
  is-active) if [ -e "$AKTIV/\$2" ]; then echo active; else echo inactive; exit 3; fi;;
  start) touch "$AKTIV/\$2";;
  stop) [ -n "\${STUB_STOP_RC:-}" ] && exit "\$STUB_STOP_RC"; rm -f "$AKTIV/\$2";;
  show) f="$EXECS/\${@: -1}"; [[ " \$* " == *" MainPID "* ]] && f="\$f.pid"; [ -f "\$f" ] && cat "\$f";;
esac
exit 0
STUB
cat > "$T/stub/systemd-run" <<STUB
#!/usr/bin/env bash
echo "systemd-run \$*" >> "$LOG"
{ printf '[%s]' "\$@"; echo; } >> "$LOG.args"
for a in "\$@"; do case "\$a" in --unit=*) touch "$AKTIV/\${a#--unit=}.service";; esac; done
exit 0
STUB
cat > "$T/stub/ss" <<'STUB'
#!/usr/bin/env bash
[ -n "${STUB_SS_LEER:-}" ] && exit 0
echo "UNCONN 0 0 127.0.0.1:1 0.0.0.0:*"
STUB
cat > "$T/stub/pw-link" <<STUB
#!/usr/bin/env bash
echo "pw-link \$*" >> "$LOG"
STUB
cat > "$T/stub/journalctl" <<'STUB'
#!/usr/bin/env bash
exit 0
STUB
# mkdir: /dev/shm paths go to the temp folder (the real script would create the generator folders there)
cat > "$T/stub/mkdir" <<STUB
#!/usr/bin/env bash
a=(); for x in "\$@"; do a+=("\${x/#\/dev\/shm/$T/shm}"); done
exec /bin/mkdir "\${a[@]}"
STUB
chmod +x "$T/stub"/*
# the sibling scripts the baustein calls: stubs that only log their arguments
mv "$PK/djk-stroeme" "$PK/djk-stroeme.echt"; mv "$PK/djk-instrumente" "$PK/djk-instrumente.echt"
for s in djk-stroeme djk-instrumente; do printf '#!/usr/bin/env bash\necho "%s $*" >> "%s"\nexit "${STUB_RC:-0}"\n' "$s" "$LOG" > "$PK/$s"; chmod +x "$PK/$s"; done
# kits for the generators (instance h reads the home kit folder)
for k in techno battery; do mkdir -p "$T/home/.config/cypherdj/kits/$k"; echo '{}' > "$T/home/.config/cypherdj/kits/$k/kit.json"; done
ENV=(env -i PATH="$T/stub:$PATH" HOME="$T/home" XDG_RUNTIME_DIR="$T/run" DJK_SHM_BASIS="$T/shm" CYPHERDJ_BAUSTEIN_KEIN_BETRIEB=1 CYPHERDJ_NODE=/usr/bin/node CYPHERDJ_STRUDEL="$T/strudel")
mkdir -p "$T/strudel"
sieh() { grep -v "^systemctl --user is-active" "$LOG"; }   # the log without the state questions
baustein() { : > "$LOG"; "${ENV[@]}" STUB_STOP_RC="${STUB_STOP_RC:-}" STUB_SS_LEER="${STUB_SS_LEER:-}" "$PK/djk-baustein" "$@" > "$T/out" 2> "$T/err"; RC=$?; }
touch "$AKTIV/cypherdj-kern-h.service"   # the test studio "is running"

# B1
for u in cypherdj-erzeuger cypherdj-erzeuger2 cypherdj-erzeuger3; do touch "$AKTIV/$u-h.service"; done
baustein --instanz h strudel aus
EXP=$(printf 'systemctl --user stop cypherdj-erzeuger-h.service\nsystemctl --user stop cypherdj-erzeuger2-h.service\nsystemctl --user stop cypherdj-erzeuger3-h.service')
[ "$RC" = 0 ] && [ "$(grep 'systemctl --user stop' "$LOG")" = "$EXP" ] && ! grep -q 'cypherdj-erzeuger[23]\?\.service' "$LOG"
pruef $? "B1 strudel aus stops the three generators of instance h, nothing of the studio (rc $RC)"

# B1b a failing systemctl (bus unreachable) is not swallowed; a unit that is not loaded (rc 5) is fine
STUB_STOP_RC=1 baustein --instanz h strudel aus; R1=$RC
STUB_STOP_RC=5 baustein --instanz h strudel aus; R5=$RC
[ "$R1" = 5 ] && [ "$R5" = 0 ]; pruef $? "B1b strudel aus: systemctl failure (rc 1) -> 5, not-loaded (rc 5) -> 0 (got $R1, $R5)"

# B2 golden strings (as test_kit_wahl K3, for instance h: ports 53160.., kern 53100, no slice, kit folder of HOME)
KH="$T/home/.config/cypherdj/kits"; NODE=/usr/bin/node
g() {  # $1 unit infix, $2 abo port, $3 kit, $4 extra (after kit), $5 name, $6 stream, $7 ordner suffix
  echo "systemd-run --user --quiet --collect --unit=cypherdj-erzeuger$1-h --setenv=CYPHERDJ_INSTANZ=h -p Restart=always -p RestartSec=1 -p RestartPreventExitStatus=2 -p PartOf=cypherdj.target --setenv=STRUDEL_PAKETE=$T/strudel/packages $NODE --permission --allow-fs-read=$T/djk --allow-fs-read=$T/strudel --allow-fs-read=$KH --allow-fs-read=/dev/shm/cypherdj-h/erzeuger$7 --allow-fs-write=/dev/shm/cypherdj-h/erzeuger$7 $T/djk/generator/generator.mjs --kern-port 55100 --abo-port $2 --kit $3 $4--name erzeuger$1 --strom $6 --muster /dev/shm/cypherdj-h/erzeuger$7/strom1.js"
}
rm -f "$AKTIV"/cypherdj-erzeuger*
baustein --instanz h strudel an
GOLD=$(printf '%s\n%s\n%s' "$(g "" 55160 techno "--kit-zusatz rec-h " "" 1 "")" "$(g 2 55161 battery "" 2 2 2)" "$(g 3 55162 battery "" 3 3 3)")
IST=$(grep '^systemd-run' "$LOG")
[ "$RC" = 0 ] && [ "$IST" = "$GOLD" ]; pruef $? "B2 strudel an issues the three generator lines of djk-start (rc $RC)"
[ "$IST" = "$GOLD" ] || { diff <(echo "$IST") <(echo "$GOLD") | head -6; cat "$T/err" | head -5; }
rm -f "$AKTIV"/cypherdj-erzeuger*
baustein --instanz h strudel an --trocken
[ "$RC" = 0 ] && [ "$(cat "$T/out" | grep '^systemd-run')" = "$GOLD" ] && ! grep -q '^systemd-run' "$LOG" && [ ! -e "$AKTIV/cypherdj-erzeuger-h.service" ]
pruef $? "B2 --trocken prints the same three lines and starts nothing"
# B2c a djk folder handed in through a symbolic link: the lines carry the real path (node --permission refuses to walk a link outside its grant)
ln -s "$T" "$T/linked"
"${ENV[@]}" DJK="$T/linked/djk" "$PK/djk-baustein" --instanz h strudel an --trocken > "$T/out" 2> "$T/err"; RC=$?
[ "$RC" = 0 ] && [ "$(grep '^systemd-run' "$T/out")" = "$GOLD" ]; pruef $? "B2c a linked DJK folder gives the generator lines with the real path (rc $RC)"

# B3
rm -f "$AKTIV"/cypherdj-erzeuger*; touch "$AKTIV/cypherdj-wirt-bass-h.service"
baustein --instanz h strudel an
[ "$RC" = 0 ] && grep -q -- '--name erzeuger2 --strom 2' "$LOG" && grep -- '--name erzeuger2 ' "$LOG" | grep -q -- '--ziel midi:1:1' && grep -- '--name erzeuger3 ' "$LOG" | grep -q -- '--ziel midi:2:1' && ! grep -- '--name erzeuger ' "$LOG" | grep -q -- '--ziel'
pruef $? "B3 with a running bass host the bass and melody generators play into midi, the drums do not"
rm -f "$AKTIV/cypherdj-wirt-bass-h.service"
baustein --instanz h strudel an   # all three active now (the stub marked them): nothing is started twice
[ "$RC" = 0 ] && ! grep -q '^systemd-run' "$LOG"; pruef $? "B3 running generators are left alone (idempotent)"

# B3b the abort path undoes only what this call started
rm -f "$AKTIV"/cypherdj-erzeuger*; touch "$AKTIV/cypherdj-erzeuger-h.service"
STUB_SS_LEER=1 baustein --instanz h strudel an
[ "$RC" = 5 ] && grep -qx 'systemctl --user stop cypherdj-erzeuger2-h.service' "$LOG" && ! grep -q 'stop cypherdj-erzeuger-h.service' "$LOG" && ! grep -q 'cypherdj-erzeuger3-h' "$LOG"
pruef $? "B3b a failed start stops only the generator this call started, not the one already running (rc $RC)"
rm -f "$AKTIV"/cypherdj-erzeuger*; touch "$AKTIV"/cypherdj-erzeuger{,2,3}-h.service

# B4 pult
baustein pult an --instanz ""
[ "$RC" = 2 ]; pruef $? "B4 the studio under KEIN_BETRIEB is refused (rc $RC)"
ENV2=(env -i PATH="$T/stub:$PATH" HOME="$T/home" XDG_RUNTIME_DIR="$T/run")
echo "$T/home/.config/systemd/user/cypherdj-pult.service" > "$EXECS/cypherdj-pult.service"   # the stub answers `show` with it: an installed unit
taten() { grep -v -e '^systemctl --user is-active' -e '^systemctl --user show' "$LOG"; }
: > "$LOG"; "${ENV2[@]}" "$PK/djk-baustein" pult an > "$T/out" 2>&1; RC=$?
[ "$RC" = 0 ] && [ "$(taten)" = "systemctl --user start cypherdj-pult.service" ]; pruef $? "B4 pult an -> systemctl --user start cypherdj-pult.service (stub, rc $RC: $(taten | tr '\n' ';'))"
: > "$LOG"; "${ENV2[@]}" "$PK/djk-baustein" pult aus > "$T/out" 2>&1; RC=$?
[ "$RC" = 0 ] && [ "$(taten)" = "systemctl --user stop cypherdj-pult.service" ]; pruef $? "B4 pult aus -> systemctl --user stop cypherdj-pult.service"
rm -f "$EXECS/cypherdj-pult.service"
baustein --instanz h pult an
[ "$RC" = 2 ] && [ ! -s "$LOG" ]; pruef $? "B4 pult on a test instance is refused"

# B5
baustein --instanz h bk_stroeme an
[ "$RC" = 0 ] && [ "$(sieh)" = "djk-stroeme --instanz h --kern-port 55100" ]; pruef $? "B5 bk_stroeme an -> djk-stroeme with the instance's kern port (got: $(sieh))"
baustein --instanz h bk_stroeme aus
[ "$RC" = 0 ] && [ "$(sieh)" = "djk-stroeme --instanz h stopp" ]; pruef $? "B5 bk_stroeme aus -> djk-stroeme stopp"
rm -f "$AKTIV/cypherdj-erzeuger2-h.service"
baustein --instanz h instrumente an
[ "$RC" = 5 ] && ! grep -q '^djk-instrumente' "$LOG"; pruef $? "B5 instrumente an without strudel: refused, nothing called (rc $RC)"
touch "$AKTIV/cypherdj-erzeuger2-h.service"
baustein --instanz h instrumente an
[ "$RC" = 0 ] && [ "$(sieh)" = "djk-instrumente --instanz h" ]; pruef $? "B5 instrumente an -> djk-instrumente"
mkdir -p "$T/run/cypherdj-h"; printf "ARGS=(--master x --strudel --instrumente --melodie baukasten --bass rb338 )\nUMGEBUNG=''\n" > "$T/run/cypherdj-h/start.env"
baustein --instanz h instrumente an
[ "$RC" = 0 ] && [ "$(sieh)" = "djk-instrumente --instanz h --melodie baukasten --bass rb338" ]; pruef $? "B5 instrumente an passes --melodie/--bass of the stored start (got: $(sieh))"
rm -f "$T/run/cypherdj-h/start.env"
baustein --instanz h instrumente aus
[ "$(sieh)" = "djk-instrumente --instanz h stopp" ]; pruef $? "B5 instrumente aus -> djk-instrumente stopp"
baustein --instanz h arr1 an; A=$(sieh); baustein --instanz h arr2 aus; B=$(sieh)
[ "$A" = "djk-instrumente --instanz h --arr1" ] && [ "$B" = "djk-instrumente --instanz h stopp arr2" ]; pruef $? "B5 arr1 an / arr2 aus -> djk-instrumente --arr1 / stopp arr2"
STUB_RC=3 "${ENV[@]}" STUB_RC=3 "$PK/djk-baustein" --instanz h arr1 an > "$T/out" 2>&1; RC=$?
[ "$RC" = 5 ]; pruef $? "B5 a failing djk-instrumente gives 5 (rc $RC)"

# B6
baustein --instanz h nonsense an;  [ "$RC" = 2 ] && [ ! -s "$LOG" ]; pruef $? "B6 unknown block -> 2"
baustein --instanz h strudel ein;  [ "$RC" = 2 ] && [ ! -s "$LOG" ]; pruef $? "B6 bad verb -> 2"
baustein strudel an;               [ "$RC" = 2 ] && [ ! -s "$LOG" ]; pruef $? "B6 the studio (no --instanz) is refused under KEIN_BETRIEB, nothing called"
baustein --instanz z strudel an;   [ "$RC" = 2 ]; pruef $? "B6 bad instance -> 2"
baustein;                          [ "$RC" = 2 ]; pruef $? "B6 no arguments -> 2"

# B7 the stop verbs of the real scripts
PKE="$T/echt"; mkdir -p "$PKE"; for f in djk-stroeme djk-instrumente orte.sh ports.sh pult.sh placement.sh; do cp "$START/$f" "$PKE/$f"; done
ENV3=(env -i PATH="$T/stub:$PATH" HOME="$T/home" XDG_RUNTIME_DIR="$T/run" DJK_SHM_BASIS="$T/shm")
: > "$LOG"; touch "$AKTIV/cypherdj-erzeuger-bk-h.service"
"${ENV3[@]}" "$PKE/djk-stroeme" --instanz h stopp > "$T/out" 2>&1; RC=$?
[ "$RC" = 0 ] && grep -qx 'systemctl --user stop cypherdj-erzeuger-bk-h.service' "$LOG" && grep -qx 'systemctl --user reset-failed cypherdj-erzeuger-bk-h.service' "$LOG" && [ ! -e "$AKTIV/cypherdj-erzeuger-bk-h.service" ] && ! grep -q 'systemd-run' "$LOG"
pruef $? "B7 djk-stroeme stopp stops and resets cypherdj-erzeuger-bk-h only"
mkdir -p "$T/shm/cypherdj-h"; K="$T/shm/cypherdj-h/kanten"
printf '%s\t%s\n' 'cypherdj-kern-h:midi_aus_1' 'cypherdj-wirt-bass-h:events-in' 'cypherdj-wirt-bass-h:audio-out1' 'cypherdj-kern-h:rueck_erz_2_L' \
  'cypherdj-kern-h:midi_aus_2' 'cypherdj-wirt-melodie-h:events-in' 'cypherdj-kern-h:arr_midi_1' 'cypherdj-wirt-arr1-h:events-in' 'cypherdj-wirt-bass:events-in' 'cypherdj-kern:midi_aus_1' > "$K"
touch "$AKTIV/cypherdj-wirt-bass-h.service" "$AKTIV/cypherdj-wirt-melodie-h.service" "$AKTIV/cypherdj-wirt-arr1-h.service" "$AKTIV/cypherdj-erzeuger2-h.service" "$AKTIV/cypherdj-erzeuger3-h.service"
for N in 2 3; do P=$((N == 2 ? 55161 : 55162)); Z=$((N - 1))
  echo "{ path=/usr/bin/node ; argv[]=/usr/bin/node --permission --abo-port $P --kit battery --ziel midi:$Z:1 --name erzeuger$N --strom $N ; ignore_errors=no ; start_time=[n/a] }" > "$EXECS/cypherdj-erzeuger$N-h.service"; done
: > "$LOG"
"${ENV3[@]}" "$PKE/djk-instrumente" --instanz h stopp > "$T/out" 2>&1; RC=$?
[ "$RC" = 0 ] && grep -qx 'systemctl --user stop cypherdj-wirt-bass-h.service' "$LOG" && grep -qx 'systemctl --user stop cypherdj-wirt-melodie-h.service' "$LOG" && ! grep -q 'wirt-arr1' "$LOG"
pruef $? "B7 djk-instrumente stopp stops the bass and melody hosts, not arr1 (rc $RC)"
[ "$(cat "$K")" = "$(printf '%s\t%s\n' 'cypherdj-kern-h:midi_aus_1' 'cypherdj-wirt-bass-h:events-in' 'cypherdj-wirt-bass-h:audio-out1' 'cypherdj-kern-h:rueck_erz_2_L' 'cypherdj-kern-h:midi_aus_2' 'cypherdj-wirt-melodie-h:events-in' 'cypherdj-kern-h:arr_midi_1' 'cypherdj-wirt-arr1-h:events-in' 'cypherdj-wirt-bass:events-in' 'cypherdj-kern:midi_aus_1' | grep -v 'cypherdj-wirt-bass-h:\|cypherdj-wirt-melodie-h:')" ]
pruef $? "B7 only the lines of the stopped hosts are gone from kanten (other instance, other host and kern lines stay)"
R2=$(grep '^systemd-run' "$LOG" | grep -- '--unit=cypherdj-erzeuger2-h'); R3=$(grep '^systemd-run' "$LOG" | grep -- '--unit=cypherdj-erzeuger3-h')
[ -n "$R2" ] && [ -n "$R3" ] && ! grep '^systemd-run' "$LOG" | grep -q -- '--ziel' && grep -q -- '--abo-port 55161 --kit battery --name erzeuger2' <<<"$R2"
pruef $? "B7 erzeuger2 and erzeuger3 are restarted without --ziel, other arguments kept"
# B7 the running process is the truth: a path with a blank stays one argument, the Strudel folder of the unit goes with the restart
env STRUDEL_PAKETE='/own folder/strudel' bash -c 'exec -a /usr/bin/node python3 -c "import time; time.sleep(120)" "$@"' _ \
  '--allow-fs-read=/own folder/strudel' --abo-port 55161 --kit battery --ziel midi:1:1 --name erzeuger2 --strom 2 &
LAEUFT=$!; sleep 0.5
touch "$AKTIV/cypherdj-erzeuger2-h.service"; echo "$LAEUFT" > "$EXECS/cypherdj-erzeuger2-h.service.pid"; rm -f "$AKTIV/cypherdj-erzeuger3-h.service"
echo '{ path=/usr/bin/node ; argv[]=/usr/bin/node --allow-fs-read=/own folder/strudel --ziel midi:1:1 ; ignore_errors=no }' > "$EXECS/cypherdj-erzeuger2-h.service"
: > "$LOG"; : > "$LOG.args"
"${ENV3[@]}" "$PKE/djk-instrumente" --instanz h stopp > "$T/out" 2>&1; RC=$?
kill "$LAEUFT" 2>/dev/null; rm -f "$EXECS/cypherdj-erzeuger2-h.service.pid"
R2=$(grep -- '--unit=cypherdj-erzeuger2-h' "$LOG.args")
[ "$RC" = 0 ] && grep -qF '[--setenv=STRUDEL_PAKETE=/own folder/strudel]' <<<"$R2" && grep -qF '[--allow-fs-read=/own folder/strudel][--abo-port][55161][--kit][battery][--name]' <<<"$R2" && ! grep -qF '[--ziel]' <<<"$R2"
pruef $? "B7 restart keeps arguments with blanks and STRUDEL_PAKETE (rc $RC)"
: > "$LOG"
"${ENV3[@]}" "$PKE/djk-instrumente" --instanz h stopp arr1 > "$T/out" 2>&1; RC=$?
[ "$RC" = 0 ] && grep -qx 'systemctl --user stop cypherdj-wirt-arr1-h.service' "$LOG" && ! grep -q 'systemd-run\|erzeuger' "$LOG" && ! grep -q 'wirt-arr1-h:' "$K" && [ "$(wc -l < "$K")" = 1 ] && grep -qx 'cypherdj-wirt-bass:events-in'$'\t''cypherdj-kern:midi_aus_1' "$K"
pruef $? "B7 stopp arr1 stops only that host and its kanten lines, generators untouched"
"${ENV3[@]}" "$PKE/djk-instrumente" --instanz h stopp bogus > "$T/out" 2>&1; RC=$?; [ "$RC" = 2 ]; pruef $? "B7 stopp with an unknown group -> 2"
: > "$LOG"; "${ENV3[@]}" "$PKE/djk-instrumente" --instanz h stopp --bass surge > "$T/out" 2>&1; RC=$?; [ "$RC" = 2 ] && ! grep -q 'systemctl' "$LOG"; pruef $? "B7 stopp with another option -> 2, nothing stopped"

# B8 autostart_aufloesen, one case per row: env | flags -> STRUDEL BK INSTR ARR1 ARR2
az() {  # $1 AUTOSTART_VORGABEN, $2 initial "S B I A1 A2", rest: env assignments
  local v=$1 init=$2; shift 2
  env -i PATH="$PATH" "$@" bash -c '. "$1/autostart.sh"; set -- $3; STRUDEL=$1; BK_STROEME=$2; INSTR=$3; ARR1=$4; ARR2=$5; AUTOSTART_VORGABEN=$2x; AUTOSTART_VORGABEN='"$v"'; autostart_aufloesen; echo "$STRUDEL$BK_STROEME$INSTR$ARR1$ARR2"' _ "$START" x "$init"
}
chk() { local got; got=$(az "$2" "$3" "${@:5}"); [ "$got" = "$4" ]; pruef $? "B8 $1: got $got, want $4"; }
chk "nothing set, no defaults: all off, as before the setting" 0 "0 0 0 0 0" 00000
chk "STRUDEL=1 set: strudel on only" 0 "0 0 0 0 0" 10000 CYPHERDJ_AUTOSTART_STRUDEL=1
chk "all five set to 1: all on" 0 "0 0 0 0 0" 11111 CYPHERDJ_AUTOSTART_STRUDEL=1 CYPHERDJ_AUTOSTART_BK_STROEME=1 CYPHERDJ_AUTOSTART_INSTRUMENTE=1 CYPHERDJ_AUTOSTART_ARR1=1 CYPHERDJ_AUTOSTART_ARR2=1
chk "--autostart-vorgaben, nothing set: defaults 1 1 1 0 0" 1 "0 0 0 0 0" 11100
chk "--autostart-vorgaben, STRUDEL=0: strudel off, instruments and bk streams skipped" 1 "0 0 0 0 0" 00000 CYPHERDJ_AUTOSTART_STRUDEL=0
chk "--autostart-vorgaben, INSTRUMENTE=0: instruments off, rest default" 1 "0 0 0 0 0" 11000 CYPHERDJ_AUTOSTART_INSTRUMENTE=0
chk "--autostart-vorgaben, ARR1=1: arr1 on too" 1 "0 0 0 0 0" 11110 CYPHERDJ_AUTOSTART_ARR1=1
chk "flag --strudel wins over STRUDEL=0" 0 "1 0 0 0 0" 10000 CYPHERDJ_AUTOSTART_STRUDEL=0
chk "flag --strudel wins over 0 with --autostart-vorgaben, instruments follow their default" 1 "1 0 0 0 0" 11100 CYPHERDJ_AUTOSTART_STRUDEL=0
chk "a set but empty value is not 1" 0 "0 0 0 0 0" 00000 CYPHERDJ_AUTOSTART_STRUDEL=
chk "INSTRUMENTE=1 without strudel: skipped, no error" 0 "0 0 0 0 0" 00000 CYPHERDJ_AUTOSTART_INSTRUMENTE=1

# B9 end to end through djk-start's template mode: the page gets --kit exactly when strudel starts
SYS="$T/sys"; mkdir -p "$SYS"
for c in $(seq 0 15); do mkdir -p "$SYS/cpu$c/topology"; echo $((c % 8)) > "$SYS/cpu$c/topology/core_id"; echo 0 > "$SYS/cpu$c/topology/physical_package_id"; done
echo 0-15 > "$SYS/online"
mkdir -p "$T/h9/.config/cypherdj/kits/techno" "$T/h9/.config/cypherdj/kits/battery"; echo '{}' > "$T/h9/.config/cypherdj/kits/techno/kit.json"; echo '{}' > "$T/h9/.config/cypherdj/kits/battery/kit.json"
vorl() {  # extra env assignments..., then djk-start flags after --; prints the page's ExecStart (empty when none) and sets RC
  local e=(); while [ "$1" != -- ]; do e+=("$1"); shift; done; shift
  rm -rf "$T/v"
  env -i PATH="$PATH" CYPHERDJ_SYSFS_CPU="$SYS" CYPHERDJ_UMGEBUNG=/nicht/da HOME="$T/h9" "${e[@]}" "$START/djk-start" --instanz i "$@" --vorlagen-nach "$T/v" > "$T/a.txt" 2> "$T/e.txt"; echo $? > "$T/rc"
  grep '^ExecStart=' "$T/v/cypherdj-oberflaeche.service" 2>/dev/null
}
S=$(vorl -- ); RC=$(cat "$T/rc"); [ "$RC" = 0 ] && ! grep -q -- '--kit ' <<<"$S"; pruef $? "B9 nothing set, no flag: no strudel (as today)"
S=$(vorl CYPHERDJ_AUTOSTART_STRUDEL=1 --); RC=$(cat "$T/rc"); [ "$RC" = 0 ] && grep -q -- '--kit techno' <<<"$S"; pruef $? "B9 CYPHERDJ_AUTOSTART_STRUDEL=1: the page gets --kit techno (rc $RC)"
S=$(vorl CYPHERDJ_AUTOSTART_STRUDEL=0 -- --strudel); RC=$(cat "$T/rc"); [ "$RC" = 0 ] && grep -q -- '--kit techno' <<<"$S"; pruef $? "B9 flag --strudel wins over STRUDEL=0"
S=$(vorl CYPHERDJ_AUTOSTART_STRUDEL=0 -- --autostart-vorgaben); RC=$(cat "$T/rc"); [ "$RC" = 0 ] && ! grep -q -- '--kit ' <<<"$S"; pruef $? "B9 --autostart-vorgaben with STRUDEL=0: no strudel"
S=$(vorl -- --autostart-vorgaben); RC=$(cat "$T/rc"); [ "$RC" = 0 ] && grep -q -- '--kit techno' <<<"$S"; pruef $? "B9 --autostart-vorgaben, nothing set: strudel on (default)"
S=$(vorl -- --autostart-vorgaben --melodie baukasten --bass rb338); RC=$(cat "$T/rc"); [ "$RC" = 0 ]; pruef $? "B9 --autostart-vorgaben tolerates --melodie/--bass (rc $RC)"
S=$(vorl CYPHERDJ_AUTOSTART_STRUDEL=0 -- --instrumente); RC=$(cat "$T/rc"); [ "$RC" = 2 ] && grep -q -- '--instrumente needs --strudel' "$T/e.txt"; pruef $? "B9 explicit --instrumente without strudel is still refused (rc $RC)"
S=$(vorl -- --melodie baukasten); RC=$(cat "$T/rc"); [ "$RC" = 2 ] && grep -q -- '--melodie needs --instrumente' "$T/e.txt"; pruef $? "B9 explicit --melodie without --instrumente is still refused"
S=$(vorl CYPHERDJ_AUTOSTART_STRUDEL=1 -- --zustand); RC=$(cat "$T/rc"); pruef $([ "$RC" != 2 ]; echo $?) "B9 --zustand ignores the autostart settings (rc $RC)"

# B10 the wrapper
RT="$T/wr/opt/cypher-dj"; mkdir -p "$RT/djk/start" "$T/wr/stubbin" "$T/wr/home"
cp "$START/cypher-dj" "$START/orte.sh" "$START/ports.sh" "$RT/djk/start/"
for s in djk-start djk-stop djk-starter; do printf '#!/usr/bin/env bash\necho "%s $*" >> "%s"\nexit "${STUB_ZUSTAND_RC:-0}"\n' "$s" "$LOG" > "$RT/djk/start/$s"; chmod +x "$RT/djk/start/$s"; done
printf '#!/usr/bin/env bash\necho alsa_output.test\n' > "$T/wr/stubbin/pactl"; chmod +x "$T/wr/stubbin/pactl"
mkdir -p "$T/wr/home/.local/lib/cypherdj/lv2/Surge XT.lv2"; : > "$T/wr/home/.local/lib/cypherdj/lv2/Surge XT.lv2/manifest.ttl"
: > "$LOG"; PATH="$T/wr/stubbin:$PATH" HOME="$T/wr/home" CYPHERDJ_UID=1000 STUB_ZUSTAND_RC=1 "$RT/djk/start/cypher-dj" start > "$T/out" 2>&1
grep -qx 'djk-start --master alsa_output.test:playback_F --cue-auto --ton-frei --autostart-vorgaben' "$LOG" && ! grep -q -- '--strudel\|--instrumente\|--bk-stroeme' <(grep '^djk-start --master' "$LOG")
pruef $? "B10 cypher-dj start passes --autostart-vorgaben and none of --strudel/--instrumente/--bk-stroeme"

echo "ERGEBNIS $OK OK, $FEHL FEHL"
[ "$FEHL" = 0 ]
