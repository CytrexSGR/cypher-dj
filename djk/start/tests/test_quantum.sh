#!/usr/bin/env bash
# The audio block size (CYPHERDJ_QUANTUM) of djk-start and quantum.sh. No unit, no PipeWire, no sound:
# templates only (--vorlagen-nach), with an invented HOME and sysfs tree.
# Points:
#   Q1 default: kern and notbahn start with pw-jack -p 256, the installed base units carry 256 too.
#   Q2 128, 256, 512, 1024 from the environment and from the umgebung file reach both drop-ins.
#   Q3 any other value: return 2, the message names the variable and the allowed values, nothing is written.
#   Q4 quantum.sh (inserts, instruments): a running studio's start.env wins over the caller; a start.env without
#      QUANTUM= is from an older djk-start (256); without start.env the variable, else 256.
# Return: 0 all points OK, 1 otherwise.
set -uo pipefail
HIER=$(cd "$(dirname "$0")" && pwd)
START=$(cd "$HIER/.." && pwd)
DJK=$(cd "$START/.." && pwd)
O=$(mktemp -d "${TMPDIR:-/tmp}/djk-quantum-test.XXXX")
trap 'rm -rf "$O"' EXIT
OK=0; FEHL=0
pruef() { if [ "$1" = 0 ]; then echo "OK   $2"; OK=$((OK + 1)); else echo "FEHL $2"; FEHL=$((FEHL + 1)); fi; }
SYS="$O/sys"; mkdir -p "$SYS" "$O/home"
for c in $(seq 0 15); do mkdir -p "$SYS/cpu$c/topology"; echo $((c % 8)) > "$SYS/cpu$c/topology/core_id"; echo 0 > "$SYS/cpu$c/topology/physical_package_id"; done
echo 0-15 > "$SYS/online"
export CYPHERDJ_SYSFS_CPU="$SYS" CYPHERDJ_STUDIO_CPUS="0-3 8-11" HOME="$O/home" CYPHERDJ_UMGEBUNG="$O/umgebung.env"
unset CYPHERDJ_KERN_KERNE CYPHERDJ_KERN_CPUS CYPHERDJ_STEMS_CPUS CYPHERDJ_KERN_CPUS_TEILEN CYPHERDJ_QUANTUM CYPHERDJ_INSTANZ
: > "$O/umgebung.env"
# $1 = expected block size, rest = command prefix (env ...)
vorlage() {
  local q=$1 r n=0; shift
  rm -rf "$O/v"; timeout 5 "$@" "$START/djk-start" --instanz i --vorlagen-nach "$O/v" > "$O/aus.txt" 2>&1; r=$?
  for u in kern notbahn; do grep -q "^ExecStart=/usr/bin/pw-jack -p $q " "$O/v/cypherdj-$u.service.d/betrieb.conf" 2>/dev/null && n=$((n + 1)); done
  [ "$r" = 0 ] && [ "$n" = 2 ]
}

vorlage 256 env; pruef $? "Q1 default 256 in kern and notbahn: $(tail -1 "$O/aus.txt")"
for u in kern notbahn; do
  grep -q '^ExecStart=/usr/bin/pw-jack -p 256 ' "$DJK/units/cypherdj-$u.service"; pruef $? "Q1 base unit cypherdj-$u.service carries 256"
done
for q in 128 256 512 1024; do vorlage "$q" env CYPHERDJ_QUANTUM="$q"; pruef $? "Q2 CYPHERDJ_QUANTUM=$q reaches kern and notbahn"; done
echo 'CYPHERDJ_QUANTUM=1024' > "$O/umgebung.env"
timeout 5 "$START/djk-start" --vorlagen-nach "$O/vo" > "$O/aus.txt" 2>&1
grep -q '^ExecStart=/usr/bin/pw-jack -p 1024 ' "$O/vo/cypherdj-kern.service.d/betrieb.conf"; pruef $? "Q2 the umgebung file sets the block size"
: > "$O/umgebung.env"
for q in 0 300 2048 "256 " abc; do
  rm -rf "$O/v"; CYPHERDJ_QUANTUM="$q" timeout 5 "$START/djk-start" --instanz i --vorlagen-nach "$O/v" > "$O/aus.txt" 2>&1; r=$?
  [ "$r" = 2 ] && grep -q "CYPHERDJ_QUANTUM '$q' invalid, use 128, 256, 512 or 1024" "$O/aus.txt" && [ ! -e "$O/v" ]
  pruef $? "Q3 CYPHERDJ_QUANTUM='$q' refused ($r): $(tail -1 "$O/aus.txt")"
done

# Q4: $1 = expected output, $2 = start.env content ("-" = no file), rest = env assignments
lese() {
  local soll=$1 inhalt=$2 ist; shift 2
  rm -rf "$O/run"; mkdir -p "$O/run"; [ "$inhalt" = - ] || printf '%s\n' "$inhalt" > "$O/run/start.env"
  ist=$(env "$@" bash -c '. "$1/quantum.sh"; quantum_laufend "$2"' _ "$START" "$O/run/start.env" 2>"$O/aus.txt")
  [ "$ist" = "$soll" ]; pruef $? "Q4 start.env '$inhalt' $* -> '$ist' (expected $soll)"
}
lese 256 - A=1
lese 1024 - CYPHERDJ_QUANTUM=1024
lese 512 "QUANTUM=512" CYPHERDJ_QUANTUM=1024
lese 128 "QUANTUM=128" A=1
lese 256 "MODID=" CYPHERDJ_QUANTUM=1024
lese "" - CYPHERDJ_QUANTUM=300

echo "ERGEBNIS $OK OK, $FEHL FEHL"
[ "$FEHL" = 0 ]
