#!/usr/bin/env bash
# A test instance never takes a store variable from the owner's umgebung.env, and its units get a copy of that file without them (unit.py
# --umgebungsdatei). The owner's start reads the file exactly as before. The top of djk-start (umgebung.env, --instanz look-ahead, storage table) is cut out
# and run against a throw-away HOME and umgebung.env; no unit starts, nothing real is touched.
set -uo pipefail
HIER=$(cd "$(dirname "$0")" && pwd)
START=$(cd "$HIER/.." && pwd); DJK=$(cd "$START/.." && pwd)
KOPF=$(sed -n '/^UMG=/,/^eval "\$ABLAGE_AUS"/p' "$START/djk-start")
[ -n "$KOPF" ] || { echo "FEHL: head of djk-start not found"; exit 1; }
H=$(mktemp -d "${TMPDIR:-/tmp}/djk-instanz-umgebung.XXXX"); trap 'rm -rf "$H"' EXIT
rc=0; ok() { echo "OK   $1"; }; fehl() { echo "FEHL $1"; rc=1; }
cat > "$H/umgebung.env" <<'ENV'
CYPHERDJ_MEDIATHEK=/mnt/echt/mediathek.sqlite
export CYPHERDJ_KATALOG=/mnt/echt/katalog.sqlite
CYPHERDJ_BK_ORDNER=/home/echt/baukasten
CYPHERDJ_MUSIK=/mnt/echt/musik
CYPHERDJ_DEMUCS_PYTHON=/usr/bin/python3
ENV
lauf() {  # $1 = arguments of djk-start ("--instanz e" or ""), env of the caller from the rest
  local args=$1; shift
  env -i HOME="$H/home" PATH="$PATH" DJK="$DJK" HIER="$START" CYPHERDJ_UMGEBUNG="$H/umgebung.env" "$@" bash -c 'set -uo pipefail; set -- '"$args"'; '"$KOPF"'; echo "MED=${CYPHERDJ_MEDIATHEK:-}|KAT=${CYPHERDJ_KATALOG:-}|BK=${CYPHERDJ_BK_ORDNER:-}|MUSIK=${CYPHERDJ_MUSIK:-}|PY=${CYPHERDJ_DEMUCS_PYTHON:-}|A_MED=$ABLAGE_MEDIATHEK|A_GER=$ABLAGE_GERAETE"'
}
mkdir -p "$H/home"
aus=$(lauf "--instanz e") ; echo "$aus" | sed 's/^/     /'
case "$aus" in *"MED=|KAT=|BK=|MUSIK=/mnt/echt/musik|PY=/usr/bin/python3|A_MED=/dev/shm/cypherdj-e/mediathek/mediathek.sqlite|A_GER=/dev/shm/cypherdj-e/geraete") ok "instance e: store variables of umgebung.env dropped, the others kept, table answers with the instance folders";; *) fehl "instance e";; esac
aus=$(lauf "" CYPHERDJ_INSTANZ=e); case "$aus" in *"MED=|KAT=|BK=|"*"A_GER=/dev/shm/cypherdj-e/geraete") ok "instance from the environment (no option) too";; *) fehl "instance from env: $aus";; esac
aus=$(lauf "--instanz e" CYPHERDJ_MEDIATHEK=/tmp/eigene.sqlite); case "$aus" in "MED=/tmp/eigene.sqlite|KAT=|"*"A_MED=/tmp/eigene.sqlite"*) ok "a variable the caller set itself wins on an instance";; *) fehl "caller variable: $aus";; esac
aus=$(lauf ""); case "$aus" in "MED=/mnt/echt/mediathek.sqlite|KAT=/mnt/echt/katalog.sqlite|BK=/home/echt/baukasten|MUSIK=/mnt/echt/musik|PY=/usr/bin/python3|A_MED=/mnt/echt/mediathek.sqlite|A_GER=/home/echt/baukasten") ok "owner (no instance): umgebung.env read exactly as before";; *) fehl "owner: $aus";; esac
# The right to the real controllers (CYPHERDJ_ECHTE_GERAETE=1) is asked for per start: a test instance does not take it from the owner's umgebung.env, only from
# its caller. The owner's start keeps the file as it is (the variable means nothing there).
echo 'CYPHERDJ_ECHTE_GERAETE=1' >> "$H/umgebung.env"
lauf_g() {  # as lauf, but shows the opt-in
  local args=$1; shift
  env -i HOME="$H/home" PATH="$PATH" DJK="$DJK" HIER="$START" CYPHERDJ_UMGEBUNG="$H/umgebung.env" "$@" bash -c 'set -uo pipefail; set -- '"$args"'; '"$KOPF"'; echo "ECHTE=${CYPHERDJ_ECHTE_GERAETE:-}"'
}
[ "$(lauf_g "--instanz e")" = "ECHTE=" ] && ok "instance e: CYPHERDJ_ECHTE_GERAETE from the owner's umgebung.env is not taken" || fehl "instance e took the opt-in from umgebung.env: $(lauf_g "--instanz e")"
[ "$(lauf_g "--instanz e" CYPHERDJ_ECHTE_GERAETE=1)" = "ECHTE=1" ] && ok "instance e: the caller's own CYPHERDJ_ECHTE_GERAETE=1 stays" || fehl "instance e lost the caller's opt-in"
[ "$(lauf_g "")" = "ECHTE=1" ] && ok "owner: umgebung.env read as before" || fehl "owner start changed: $(lauf_g "")"
# the units do not inherit the caller's environment: the opt-in of a test instance goes to them as --setenv (and only then)
grep -q 'ECHTE_G:+--setenv=CYPHERDJ_ECHTE_GERAETE=1' "$START/djk-start" && ok "starte passes the opt-in to the units" || fehl "starte does not pass CYPHERDJ_ECHTE_GERAETE to the units"
grep -q '^ECHTE_G=' "$START/djk-start" && grep -q 'ECHTE_G=1' "$START/djk-start" && sed -n '/^ECHTE_G=/p' "$START/djk-start" | grep -q '\$I' && ok "the opt-in counts for a test instance only" || fehl "ECHTE_G is not tied to an instance"
# unit.py: EnvironmentFile of the page unit
U="$START/templates/cypherdj-oberflaeche.service"
v=(--var NODE=/usr/bin/node --var STEMS_CPUS=1 --var OBERFLAECHE_ARGS=--x --var "UMGEBUNG=$HOME/.config/cypherdj/umgebung.env")
o=$(python3 "$START/unit.py" --unit "$U" --djk "$DJK" "${v[@]}" | grep '^EnvironmentFile'); [ "$o" = "EnvironmentFile=-$HOME/.config/cypherdj/umgebung.env" ] && ok "owner unit: EnvironmentFile unchanged" || fehl "owner unit EnvironmentFile: $o"
python3 "$START/unit.py" --unit "$U" --djk "$DJK" --umgebungsdatei /dev/shm/cypherdj-e/umgebung.env "${v[@]}" | grep -qx 'EnvironmentFile=-/dev/shm/cypherdj-e/umgebung.env' && ok "instance unit: EnvironmentFile points at the filtered copy" || fehl "instance unit EnvironmentFile"
# The page unit names the file it was given: EnvironmentFile= and CYPHERDJ_UMGEBUNG= carry the same path (owner and instance); djk-start fills @UMGEBUNG@
o=$(python3 "$START/unit.py" --unit "$U" --djk "$DJK" "${v[@]}" | grep -c "^Environment=CYPHERDJ_UMGEBUNG=$HOME/.config/cypherdj/umgebung.env$"); [ "$o" = 1 ] && ok "owner unit: CYPHERDJ_UMGEBUNG names the file in use" || fehl "owner unit CYPHERDJ_UMGEBUNG ($o)"
vi=(--var NODE=/usr/bin/node --var STEMS_CPUS=1 --var OBERFLAECHE_ARGS=--x --var "UMGEBUNG=$H/home/.config/cypherdj/instanz-e/umgebung.env")
o=$(python3 "$START/unit.py" --unit "$U" --djk "$DJK" "${vi[@]}"); { grep -qx "EnvironmentFile=-$H/home/.config/cypherdj/instanz-e/umgebung.env" <<<"$o" && grep -qx "Environment=CYPHERDJ_UMGEBUNG=$H/home/.config/cypherdj/instanz-e/umgebung.env" <<<"$o"; } && ok "instance unit: EnvironmentFile and CYPHERDJ_UMGEBUNG are the instance file" || fehl "instance unit file lines: $o"
python3 "$START/unit.py" --rendern "$H/vorl/u.service" --unit "$U" "${vi[@]}" && grep -qx "EnvironmentFile=-$H/home/.config/cypherdj/instanz-e/umgebung.env" "$H/vorl/u.service" && ok "rendered template carries the file (--vorlagen-nach path)" || fehl "rendered template"
grep -q -- '--var "UMGEBUNG=\$UMG_BENUTZT"' "$START/djk-start" && ok "djk-start fills @UMGEBUNG@ with the file in use" || fehl "djk-start does not pass UMGEBUNG"
# Instance file: created once from the owner file without store variables, CYPHERDJ_MASTER and CYPHERDJ_AUTOSTART_*; kept across starts; owner file untouched
cat > "$H/umgebung.env" <<'ENV'
CYPHERDJ_MEDIATHEK=/mnt/echt/mediathek.sqlite
export CYPHERDJ_KATALOG=/mnt/echt/katalog.sqlite
CYPHERDJ_MUSIK=/mnt/echt/musik
CYPHERDJ_MASTER=alsa_output.echt
CYPHERDJ_CUE=alsa_output.hoerer
export CYPHERDJ_AUTOSTART_STRUDEL=1
CYPHERDJ_AUTOSTART_ARR2=1
CYPHERDJ_DEMUCS_PYTHON=/usr/bin/python3
ENV
EIG=$H/home/.config/cypherdj/instanz-e/umgebung.env
vorher=$(cksum < "$H/umgebung.env")
anlegen() {  # $1 = instance; runs the head and the creation step the way djk-start does
  env -i HOME="$H/home" PATH="$PATH" DJK="$DJK" HIER="$START" CYPHERDJ_UMGEBUNG="$H/umgebung.env" bash -c 'set -uo pipefail; set -- --instanz '"$1"'; '"$KOPF"'; umg_instanz_anlegen "'"$1"'"; echo "MASTER=${CYPHERDJ_MASTER:-}|AUTO=${CYPHERDJ_AUTOSTART_STRUDEL:-}|MUSIK=${CYPHERDJ_MUSIK:-}"'
}
aus=$(anlegen e); [ -f "$EIG" ] && ok "first instance start creates ~/.config/cypherdj/instanz-e/umgebung.env" || fehl "instance file not created"
[ "$(cat "$EIG")" = "$(printf 'CYPHERDJ_MUSIK="/mnt/echt/musik"\nCYPHERDJ_DEMUCS_PYTHON="/usr/bin/python3"')" ] && ok "instance file: no store variables, no CYPHERDJ_MASTER, no CYPHERDJ_CUE, no CYPHERDJ_AUTOSTART_*" || fehl "instance file content: $(cat "$EIG")"
case "$aus" in "MASTER=|AUTO=|MUSIK=/mnt/echt/musik") ok "the instance does not see CYPHERDJ_MASTER or autostart of the owner file";; *) fehl "instance env: $aus";; esac
[ "$(stat -c %a "$H/home/.config/cypherdj/instanz-e")" = 700 ] && ok "instance folder is 0700" || fehl "instance folder mode $(stat -c %a "$H/home/.config/cypherdj/instanz-e")"
echo 'CYPHERDJ_MEDIATHEK=/mnt/eigen/m.sqlite' >> "$EIG"; echo 'CYPHERDJ_MASTER=mein_sink' >> "$EIG"
aus=$(anlegen e); grep -qx 'CYPHERDJ_MEDIATHEK=/mnt/eigen/m.sqlite' "$EIG" && [ "$(grep -c . "$EIG")" = 4 ] && ok "second start keeps the line added to the instance file" || fehl "second start changed the instance file: $(cat "$EIG")"
aus=$(lauf "--instanz e"); case "$aus" in "MED=/mnt/eigen/m.sqlite|"*) ok "a store variable inside the instance file is read as is (never filtered again)";; *) fehl "instance file filtered again: $aus";; esac
[ "$(cksum < "$H/umgebung.env")" = "$vorher" ] && ok "the owner file is byte-identical afterwards" || fehl "owner file changed"
# apply path: the page passes the instance file as CYPHERDJ_UMGEBUNG; it is read as is, no second copy is made
aus=$(env -i HOME="$H/home" PATH="$PATH" DJK="$DJK" HIER="$START" CYPHERDJ_UMGEBUNG="$EIG" bash -c 'set -uo pipefail; set -- --instanz e; '"$KOPF"'; umg_instanz_anlegen e; echo "MASTER=${CYPHERDJ_MASTER:-}"'); [ "$aus" = "MASTER=mein_sink" ] && [ ! -e "$H/home/.config/cypherdj/instanz-e/umgebung.env.neu" ] && ok "CYPHERDJ_UMGEBUNG = instance file: read as is" || fehl "apply path: $aus"
# a head run of another instance without the creation step leaves no file behind (--help, --vorlagen-nach)
env -i HOME="$H/home" PATH="$PATH" DJK="$DJK" HIER="$START" CYPHERDJ_UMGEBUNG="$H/umgebung.env" bash -c 'set -uo pipefail; set -- --instanz f; '"$KOPF" >/dev/null; [ ! -e "$H/home/.config/cypherdj/instanz-f" ] && ok "reading the head creates nothing" || fehl "head created instanz-f"
# A kept line may refer to a name the filter drops: it must neither abort the start (set -u) nor break the created file
mkdir -p "$H/home2"
cat > "$H/umgebung2.env" <<'ENV'
CYPHERDJ_MEDIATHEK=/mnt/echt/med
CYPHERDJ_MASTER=snk
CYPHERDJ_MUSIK=$CYPHERDJ_MEDIATHEK/musik
export CYPHERDJ_ZWEI="$CYPHERDJ_MASTER-x y"
CYPHERDJ_DREI='$CYPHERDJ_MEDIATHEK'
ENV
aus=$(env -i HOME="$H/home2" PATH="$PATH" DJK="$DJK" HIER="$START" CYPHERDJ_UMGEBUNG="$H/umgebung2.env" bash -c 'set -uo pipefail; set -- --instanz e; '"$KOPF"'; umg_instanz_anlegen e; echo "MUSIK=$CYPHERDJ_MUSIK|ZWEI=$CYPHERDJ_ZWEI|MED=${CYPHERDJ_MEDIATHEK:-}"' 2>&1); rc2=$?
[ "$rc2" = 0 ] && [ "$aus" = 'MUSIK=/mnt/echt/med/musik|ZWEI=snk-x y|MED=' ] && ok "first start: a kept line that refers to a dropped name resolves, no abort" || fehl "cross reference, first start (rc $rc2): $aus"
aus=$(env -i HOME="$H/home2" PATH="$PATH" DJK="$DJK" HIER="$START" CYPHERDJ_UMGEBUNG="$H/umgebung2.env" bash -c 'set -uo pipefail; set -- --instanz e; '"$KOPF"'; echo "MUSIK=$CYPHERDJ_MUSIK|ZWEI=$CYPHERDJ_ZWEI|DREI=$CYPHERDJ_DREI"' 2>&1); rc2=$?
[ "$rc2" = 0 ] && [ "$aus" = 'MUSIK=/mnt/echt/med/musik|ZWEI=snk-x y|DREI=$CYPHERDJ_MEDIATHEK' ] && ok "every later start: the instance file holds resolved values (single-quoted text stays literal)" || fehl "cross reference, later start (rc $rc2): $aus"
# a path with a space: Environment= is quoted as systemd wants it, EnvironmentFile= is the plain path (generated unit and rendered template)
PS="$H/mit leer/umgebung.env"
vs=(--var NODE=/usr/bin/node --var STEMS_CPUS=1 --var OBERFLAECHE_ARGS=--x --var "UMGEBUNG=$PS")
o=$(python3 "$START/unit.py" --unit "$U" --djk "$DJK" "${vs[@]}")
{ grep -qxF "Environment=\"CYPHERDJ_UMGEBUNG=$PS\"" <<<"$o" && grep -qxF "EnvironmentFile=-$PS" <<<"$o"; } && ok "generated unit: path with a space quoted correctly" || fehl "generated unit, space path: $(grep -n UMGEBUNG\\|EnvironmentFile <<<"$o")"
python3 "$START/unit.py" --rendern "$H/vorl/s.service" --unit "$U" "${vs[@]}"
{ grep -qxF "Environment=\"CYPHERDJ_UMGEBUNG=$PS\"" "$H/vorl/s.service" && grep -qxF "EnvironmentFile=-$PS" "$H/vorl/s.service"; } && ok "rendered template: path with a space quoted correctly" || fehl "rendered template, space path: $(grep -n 'UMGEBUNG\|EnvironmentFile' "$H/vorl/s.service")"
exit $rc
