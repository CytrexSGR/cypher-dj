#!/usr/bin/env bash
# rave.sh: the data rave in one command.
#   djk/net/rave.sh <piece> [minutes] [--instanz a..i] [player options ...]     pieces: dub-techno, dub-dnb
#   djk/net/rave.sh stop [--instanz a..i]
# It finds the page of the studio instance, plays the live feed (from the cache at once), and says when the strongest quake of the day drops.
# Ctrl-C or `rave.sh stop` leaves the studio as it was. Without minutes it plays until it is stopped.
set -uo pipefail
HERE=$(cd "$(dirname "$(readlink -f "$0")")" && pwd)
. "$HERE/../start/ports.sh"
usage() { sed -n '2,4p' "$0" >&2; exit 2; }
[ $# -ge 1 ] || usage
PIECE=$1; shift
MINUTES=
if [[ ${1:-} =~ ^[0-9]+([.][0-9]+)?$ ]]; then MINUTES=$1; shift; fi
INSTANCE=${CYPHERDJ_INSTANZ:-}
if [ "${1:-}" = --instanz ]; then [ $# -ge 2 ] || usage; INSTANCE=$2; shift 2; fi
PORT=$(orte_port seite "$INSTANCE") || exit 2
TOKEN=$HOME/.config/cypherdj/hand.token
[ -z "$INSTANCE" ] || TOKEN=/dev/shm/cypherdj-$INSTANCE/hand.token
ARGS=(--seite "http://127.0.0.1:$PORT")
[ ! -r "$TOKEN" ] || ARGS+=(--token-file "$TOKEN")

# the state file lies beside the cache; a --state or --cache among the player options moves it
STATE= CACHE=$HOME/.cache/cypherdj/net/quakes.json
prev=
for a in "$@"; do
  [ "$prev" != --state ] || STATE=$a
  [ "$prev" != --cache ] || CACHE=$a
  prev=$a
done
[ -n "$STATE" ] || STATE=$(dirname "$CACHE")/rave-state-$PORT.json
player() { node "$HERE/play.ts" "${ARGS[@]}" "$@"; }

if [ "$PIECE" = stop ]; then
  PID=$(sed -n 's/.*"pid":\([0-9]*\).*/\1/p' "$STATE" 2>/dev/null)
  if [ -n "$PID" ] && grep -q play.ts "/proc/$PID/cmdline" 2>/dev/null; then
    kill -USR2 "$PID"
    for _ in $(seq 150); do
      [ -e "/proc/$PID" ] || break
      ! grep -q '"waiting":true' "$STATE" 2>/dev/null || break
      sleep 0.2
    done
    if [ -e "/proc/$PID" ]; then echo "djk-rave: the player waits for Stop Cypher to be released and then puts everything back"; else echo "djk-rave: stopped"; fi
    exit 0
  fi
  player --restore "$@"
  exit
fi

[ -f "$HERE/pieces/$PIECE.ts" ] || { echo "djk-rave: no piece $PIECE; pieces: $(cd "$HERE/pieces" && echo *.ts | sed 's/\.ts//g')" >&2; exit 2; }
curl -s -o /dev/null -m 3 "http://127.0.0.1:$PORT/" || { echo "djk-rave: no studio page on port $PORT; start the studio first" >&2; exit 3; }
# drum and bass plays the kit marschbefehl; it is one of the starter kits of the repository
KITS=${CYPHERDJ_KIT_ORDNER:-$HOME/.config/cypherdj/kits}
if grep -q marschbefehl "$HERE/pieces/$PIECE.ts" && [ ! -f "$KITS/marschbefehl/kit.json" ]; then
  echo "djk-rave: the kit marschbefehl is missing; building the starter kit of that name from the repository (djk-starter)"
  "$HERE/../start/djk-starter" --nur marschbefehl >/dev/null || echo "djk-rave: the starter kit could not be built: the drum streams keep their kits" >&2
fi
[ -z "$MINUTES" ] || ARGS+=(--minutes "$MINUTES")
trap : INT TERM HUP     # the player gets these itself and puts the studio back; this shell stays to repair after a crash
player --piece "$PIECE" "$@"
RC=$?
if [ "$RC" -gt 128 ] && [ -e "$STATE" ]; then
  echo "djk-rave: the player was killed (rc $RC); putting the studio back"
  player --restore --state "$STATE"
fi
exit "$RC"
