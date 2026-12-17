#!/usr/bin/env bash
# start.env carries what the settings page needs to repeat and judge a start (plan 2026-12-14, task 5): ARGS (the argument list of the start, shell-quoted),
# UMGEBUNG (the umgebung.env in use) and GESPERRT (the CYPHERDJ_ names the caller set itself); $RUN/bei_start/ holds the files in use at start.
# djk-stop removes bei_start together with start.env. Only the head of djk-start and the marked start-state block are cut out and run, against a throw-away
# HOME and XDG_RUNTIME_DIR; djk-stop runs against stubs. No unit, no real folder is touched.
set -uo pipefail
HIER=$(cd "$(dirname "$0")" && pwd)
START=$(cd "$HIER/.." && pwd); DJK=$(cd "$START/.." && pwd)
KOPF=$(sed -n '/^UMG=/,/^eval "\$ABLAGE_AUS"/p' "$START/djk-start")
BLOCK=$(sed -n '/^# >>> start state/,/^# <<< start state/p' "$START/djk-start")
[ -n "$KOPF" ] && [ -n "$BLOCK" ] || { echo "FEHL: head or start-state block of djk-start not found"; exit 1; }
H=$(mktemp -d "${TMPDIR:-/tmp}/djk-start-stand.XXXX"); trap 'rm -rf "$H"' EXIT
rc=0; ok() { echo "OK   $1"; }; fehl() { echo "FEHL $1"; rc=1; }
mkdir -p "$H/home/.config/cypherdj" "$H/run" "$H/bin"
printf 'CYPHERDJ_MUSIK=/mnt/musik\nCYPHERDJ_AUS_DATEI=1\n' > "$H/home/.config/cypherdj/umgebung.env"
printf 'version = 1\n' > "$H/kern.toml"; printf 'version = 1\n[a]\nb = 2\n' > "$H/leitstand.toml"
lauf() {  # $1 = arguments of djk-start as a shell word list; the env of the caller from the rest; prints the sourced start.env as "k=v" lines
  local args=$1; shift
  env -i HOME="$H/home" PATH="$PATH" DJK="$DJK" HIER="$START" XDG_RUNTIME_DIR="$H/run" "$@" bash -c '
    set -uo pipefail; set -- '"$args"'; '"$KOPF"'
    START_ARGS=("$@"); RUN=$XDG_RUNTIME_DIR/cypherdj; STATE=$RUN/start.env; KK='"$H"'/kern.toml; LK='"$H"'/leitstand.toml
    mkdir -p "$RUN"; echo "MODID=" > "$STATE"; '"$BLOCK"'
    start_stand_schreiben'
}
# 1 round trip: an argument with a space, a quote and a dollar sign comes back identical
lauf "--master 'mein sink' --instrumente 'a\"b\$c'" CYPHERDJ_VOM_AUFRUFER=1 CYPHERDJ_UMGEBUNG="$H/home/.config/cypherdj/umgebung.env"
rm -f "$H/gelesen"
( set -u; . "$H/run/cypherdj/start.env"
  [ "${#ARGS[@]}" = 4 ] && [ "${ARGS[0]}" = --master ] && [ "${ARGS[1]}" = 'mein sink' ] && [ "${ARGS[3]}" = 'a"b$c' ] && ok "ARGS round trip: spaces, quote and dollar sign come back identical" || { echo "FEHL ARGS round trip: ${ARGS[*]}"; exit 1; }
  [ "$UMGEBUNG" = "$H/home/.config/cypherdj/umgebung.env" ] && ok "UMGEBUNG is the file in use (owner)" || { echo "FEHL UMGEBUNG: $UMGEBUNG"; exit 1; }
  [ "$GESPERRT" = "CYPHERDJ_UMGEBUNG CYPHERDJ_VOM_AUFRUFER" ] && ok "GESPERRT lists exactly the names the caller set" || { echo "FEHL GESPERRT: $GESPERRT"; exit 1; }
  [ "$MODID" = "" ] || exit 1 ) || rc=1
# 2 no arguments: an empty array, still sourceable
lauf "" CYPHERDJ_UMGEBUNG="$H/keine.env"
( set -u; . "$H/run/cypherdj/start.env"; [ "${#ARGS[@]}" = 0 ] && [ "$GESPERRT" = CYPHERDJ_UMGEBUNG ] ) && ok "no arguments: ARGS=() and GESPERRT with the one caller name" || fehl "empty ARGS: $(cat "$H/run/cypherdj/start.env")"
# 3 the file in the umgebung.env is not a caller name
lauf "" CYPHERDJ_UMGEBUNG="$H/home/.config/cypherdj/umgebung.env"
( . "$H/run/cypherdj/start.env"; case " $GESPERRT " in *CYPHERDJ_AUS_DATEI*) exit 1;; esac ) && ok "a name that only the file sets is not gesperrt" || fehl "file name listed as caller name"
# 4 bei_start: copies of the files in use
B=$H/run/cypherdj/bei_start
cmp -s "$B/umgebung.env" "$H/home/.config/cypherdj/umgebung.env" && cmp -s "$B/kern.toml" "$H/kern.toml" && cmp -s "$B/leitstand.toml" "$H/leitstand.toml" && ok "bei_start holds umgebung.env, kern.toml and leitstand.toml as used" || fehl "bei_start: $(ls "$B" 2>&1)"
# 4b what the restart of the studio from the page needs (review round): files read, injected names, caller values, PATH
lauf "--master x" CYPHERDJ_UMGEBUNG="$H/home/.config/cypherdj/umgebung.env" CYPHERDJ_WERT="a'b c" CYPHERDJ_ZEILE=$'a\nb' CYPHERDJ_API_KEY=geheim CYPHERDJ_LEER= PATH="/opt/x bin:$PATH"
( set -u; . "$H/run/cypherdj/start.env"
  [ "$KERN_KONFIG" = "$H/kern.toml" ] && [ "$LEITSTAND_KONFIG" = "$H/leitstand.toml" ] && ok "KERN_KONFIG and LEITSTAND_KONFIG name the files the start read" || { echo "FEHL konfig: $KERN_KONFIG $LEITSTAND_KONFIG"; exit 1; }
  [ "$EINGESPEIST" = CYPHERDJ_STEMS_CPUS ] && ok "EINGESPEIST names what the page unit template injects (not CYPHERDJ_UMGEBUNG)" || { echo "FEHL EINGESPEIST: $EINGESPEIST"; exit 1; }
  [ "$ENV_CYPHERDJ_WERT" = "a'b c" ] && ok "a caller value with a quote and a blank comes back identical (ENV_<name>)" || { echo "FEHL ENV_CYPHERDJ_WERT: ${ENV_CYPHERDJ_WERT-}"; exit 1; }
  [ "${ENV_CYPHERDJ_LEER+x}" = x ] && [ -z "$ENV_CYPHERDJ_LEER" ] && ok "an empty caller value is kept as empty" || { echo "FEHL ENV_CYPHERDJ_LEER"; exit 1; }
  case "$ENV_PATH" in "/opt/x bin:"*) ok "the caller's PATH is kept";; *) echo "FEHL ENV_PATH: $ENV_PATH"; exit 1;; esac
  [ -z "${ENV_CYPHERDJ_ZEILE+x}" ] && ok "a value with a line break is not kept" || { echo "FEHL line break kept"; exit 1; }
  [ -z "${ENV_CYPHERDJ_API_KEY+x}" ] && ok "a name that looks like a secret is not kept" || { echo "FEHL secret kept"; exit 1; }
  [ -z "${ENV_CYPHERDJ_UMGEBUNG+x}" ] && ok "CYPHERDJ_UMGEBUNG is not kept (the page names its file itself)" || { echo "FEHL ENV_CYPHERDJ_UMGEBUNG kept"; exit 1; } ) || rc=1
[ "$(stat -c %a "$H/run/cypherdj/start.env")" = 600 ] && ok "start.env is private (0600)" || fehl "start.env mode $(stat -c %a "$H/run/cypherdj/start.env")"
# the lines the service reads: the same regexes it uses
grep -qE "^ENV_CYPHERDJ_WERT='a'\\\\''b c'\$" "$H/run/cypherdj/start.env" && ok "the line is single-quoted with the quote closed as '\\'' (what the page parses)" || fehl "ENV line: $(grep ENV_CYPHERDJ_WERT "$H/run/cypherdj/start.env")"
# 5 a test instance: its own file, its own run folder
lauf "--instanz e" CYPHERDJ_UMGEBUNG="$H/home/.config/cypherdj/umgebung.env" >/dev/null 2>&1
env -i HOME="$H/home" PATH="$PATH" DJK="$DJK" HIER="$START" XDG_RUNTIME_DIR="$H/run" CYPHERDJ_UMGEBUNG="$H/home/.config/cypherdj/umgebung.env" bash -c '
  set -uo pipefail; set -- --instanz e; '"$KOPF"'
  START_ARGS=("$@"); RUN=$XDG_RUNTIME_DIR/cypherdj-e; STATE=$RUN/start.env; KK='"$H"'/kern.toml; LK='"$H"'/leitstand.toml
  mkdir -p "$RUN"; umg_instanz_anlegen e; '"$BLOCK"'
    start_stand_schreiben'
( . "$H/run/cypherdj-e/start.env"; [ "$UMGEBUNG" = "$H/home/.config/cypherdj/instanz-e/umgebung.env" ] && [ "${ARGS[1]}" = e ] ) && cmp -s "$H/run/cypherdj-e/bei_start/umgebung.env" "$H/home/.config/cypherdj/instanz-e/umgebung.env" && ok "instance: UMGEBUNG and bei_start name the instance file" || fehl "instance start state: $(cat "$H/run/cypherdj-e/start.env")"
# 6 djk-stop removes bei_start with start.env (stubs, temp world)
for s in systemctl pactl fuser; do printf '#!/usr/bin/env bash\nexit 1\n' > "$H/bin/$s"; chmod +x "$H/bin/$s"; done
mkdir -p "$H/shm" "$H/heim"
env -i PATH="$H/bin:$PATH" HOME="$H/home" XDG_RUNTIME_DIR="$H/run" CYPHERDJ_HEIM="$H/heim" CYPHERDJ_UMGEBUNG="$H/keine.env" DJK_SHM_BASIS="$H/shm" "$START/djk-stop" --still >/dev/null 2>&1
[ ! -e "$H/run/cypherdj/start.env" ] && [ ! -e "$H/run/cypherdj/bei_start" ] && ok "djk-stop removes start.env and bei_start" || fehl "djk-stop left $(ls "$H/run/cypherdj")"
[ -e "$H/run/cypherdj-e/bei_start" ] && ok "the stop of the owner leaves the test instance's state" || fehl "instance state removed by the owner's stop"
exit $rc
