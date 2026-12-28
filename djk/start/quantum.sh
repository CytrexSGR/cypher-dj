# The audio block size of the studio (CYPHERDJ_QUANTUM), sourced by djk-start, djk-insert and djk-instrumente.
# pw-jack -p N sets node.force-quantum on the client, and kern, notbahn and the plugin hosts share one node.group:
# every client of the group must ask for the same value, else the whole studio is pulled to the smallest one.
QUANTUM_VORGABE=256

# $1 = program name for the message. Prints the setting (default 256); any other value than 128, 256, 512, 1024: return 2.
quantum_einstellung() {
  local q=${CYPHERDJ_QUANTUM:-$QUANTUM_VORGABE}
  case "$q" in
    128|256|512|1024) echo "$q";;
    *) echo "$1: CYPHERDJ_QUANTUM '$q' invalid, use 128, 256, 512 or 1024" >&2; return 2;;
  esac
}
# $1 = start.env of the instance, $2 = program name. For a client that joins a studio later: what the running studio was
# started with wins over the caller's variable; a start.env without QUANTUM= comes from an older djk-start, which ran at 256.
quantum_laufend() {
  local q
  [ -f "$1" ] || { quantum_einstellung "${2:-quantum}"; return; }
  q=$(sed -n 's/^QUANTUM=\([0-9][0-9]*\)$/\1/p' "$1" | tail -1)
  echo "${q:-256}"
}
