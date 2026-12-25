#!/usr/bin/env bash
# S18 task 4: djk-stroeme (adds the multi-stream erzeuger to a running studio) and djk-start --bk-stroeme, tested WITHOUT
# systemd: djk-stroeme --trocken prints the systemd-run command line instead of running it.
# Usage: tests/test_streams.sh        Exit 0 when every point is OK, 1 otherwise.
#   P1 instance f: unit, setenv, PartOf, RestartPreventExitStatus, abo port 53165, kern port 53100, streams, name,
#      five --allow-fs-write folders, --allow-fs-read of the djk tree
#   P2 without --instanz: unit cypherdj-erzeuger-bk, port 47165, kern port 47100 (negative control: no -f suffix), in the studio's own slice
#      cypherdj.slice; a test instance gets no --slice and stays in app.slice, with CPUAffinity off the studio CPUs when a
#      studio is loaded (P8)
#   P3 --trocken starts nothing and touches nothing (no folder is created)
#   P4 djk-start --bk-stroeme without --strudel exits 2 before any unit starts
#   P5 djk-start --help exits 0 and names --bk-stroeme; djk-stroeme --help exits 0
#   P6 bad instance and unknown option exit 2
#   P7 djk-stroeme stopp (stub systemctl on PATH, nothing real): stops and resets cypherdj-erzeuger-bk of the instance, starts nothing, touches no other unit
#   P8 instance with a known studio set gets -p CPUAffinity off it
#   P9 no CPU off the studio: runs unpinned with a note
#   P10 DJK reached through a symbolic link: read grant and script are the real path
set -uo pipefail
HIER=$(cd "$(dirname "$0")" && pwd)
START=$(cd "$HIER/.." && pwd)
DJK=$(cd "$START/.." && pwd)
FEHL=0
ok()   { echo "OK   $1"; }
fehl() { echo "FEHL $1"; FEHL=1; }
hat()  { # $1 label, $2 text, $3 fixed string that must be in it
  if grep -qF -- "$3" <<<"$2"; then ok "$1: $3"; else fehl "$1: missing '$3' in: $2"; fi
}
nicht() { # $1 label, $2 text, $3 fixed string that must NOT be in it
  if grep -qF -- "$3" <<<"$2"; then fehl "$1: unexpected '$3' in: $2"; else ok "$1: no '$3'"; fi
}

# P1
A=$(CYPHERDJ_STUDIO_CPUS="" "$START/djk-stroeme" --instanz f --trocken 2>&1); RC=$?
[ "$RC" = 0 ] && ok "P1 exit 0" || fehl "P1 exit $RC: $A"
[ "$(wc -l <<<"$A")" = 1 ] && ok "P1 exactly one line" || fehl "P1 not one line: $A"
for s in "systemd-run" "--unit=cypherdj-erzeuger-bk-f" "--setenv=CYPHERDJ_INSTANZ=f" "-p PartOf=cypherdj.target" \
         "-p RestartPreventExitStatus=2" "--abo-port 53165" "--kern-port 53100" "--strom 5,6,7,9,10" "--name erzeuger-bk" \
         "--muster-basis /dev/shm/cypherdj-f/erzeuger" "--allow-fs-read=$DJK" "generator_bk.mjs" "--permission"; do
  hat "P1" "$A" "$s"
done
for n in 5 6 7 9 10; do hat "P1" "$A" "--allow-fs-write=/dev/shm/cypherdj-f/erzeuger$n"; done
nicht "P1" "$A" "--slice="
nicht "P1" "$A" "CPUAffinity"
N=$(grep -o -- '--allow-fs-write=' <<<"$A" | wc -l)
[ "$N" = 5 ] && ok "P1 exactly five --allow-fs-write" || fehl "P1 $N --allow-fs-write instead of 5"

# P2
B=$(env -u CYPHERDJ_INSTANZ "$START/djk-stroeme" --trocken 2>&1); RC=$?
[ "$RC" = 0 ] && ok "P2 exit 0" || fehl "P2 exit $RC: $B"
hat "P2" "$B" "--unit=cypherdj-erzeuger-bk "
hat "P2" "$B" "--abo-port 47165"
hat "P2" "$B" "--kern-port 47100"
hat "P2" "$B" "--allow-fs-write=/dev/shm/cypherdj/erzeuger5"
nicht "P2" "$B" "-bk-f"
nicht "P2" "$B" "CYPHERDJ_INSTANZ"
hat "P2" "$B" "--slice=cypherdj.slice"

# P3/P4 need a test instance whose /dev/shm folder does not exist (the point is that nothing creates it). A busy letter is
# never a failure and never touched: CYPHERDJ_TEST_INSTANZ when set (busy -> SKIP of the two points), else the first free letter.
LEER=""
if [ -n "${CYPHERDJ_TEST_INSTANZ:-}" ]; then
  [ ! -e "/dev/shm/cypherdj-$CYPHERDJ_TEST_INSTANZ" ] && LEER=$CYPHERDJ_TEST_INSTANZ
else
  for c in h g f e d c b a i; do [ ! -e "/dev/shm/cypherdj-$c" ] && { LEER=$c; break; }; done
fi
case "$LEER" in [a-i]) ;; *) LEER="" ;; esac

# P3: --trocken creates nothing
if [ -z "$LEER" ]; then echo "SKIP P3 no free test instance (busy: /dev/shm/cypherdj-<i>)"; else
  CYPHERDJ_STUDIO_CPUS="" "$START/djk-stroeme" --instanz "$LEER" --trocken >/dev/null 2>&1
  [ ! -e "/dev/shm/cypherdj-$LEER" ] && ok "P3 --trocken created no folder" || fehl "P3 --trocken created /dev/shm/cypherdj-$LEER (left in place)"
fi

# P4: needs --strudel (exit before any unit starts: the usage check comes right after option parsing)
C=$(CYPHERDJ_STUDIO_CPUS="" "$START/djk-start" --bk-stroeme --instanz "${LEER:-h}" 2>&1); RC=$?
[ "$RC" = 2 ] && ok "P4 --bk-stroeme without --strudel exits 2" || fehl "P4 exit $RC: $C"
hat "P4" "$C" "--bk-stroeme needs --strudel"
if [ -z "$LEER" ]; then echo "SKIP P4 nothing-created check: no free test instance"; else
  [ ! -e "/dev/shm/cypherdj-$LEER" ] && ok "P4 nothing created" || fehl "P4 created /dev/shm/cypherdj-$LEER (left in place)"
fi

# P5
H=$("$START/djk-start" --help 2>&1); RC=$?
[ "$RC" = 0 ] && ok "P5 djk-start --help exits 0" || fehl "P5 djk-start --help exit $RC"
hat "P5" "$H" "--bk-stroeme"
H2=$("$START/djk-stroeme" --help 2>&1); RC=$?
[ "$RC" = 0 ] && ok "P5 djk-stroeme --help exits 0" || fehl "P5 djk-stroeme --help exit $RC"

# P6
"$START/djk-stroeme" --instanz z --trocken >/dev/null 2>&1; RC=$?
[ "$RC" = 2 ] && ok "P6 bad instance exits 2" || fehl "P6 bad instance exit $RC"
"$START/djk-stroeme" --bogus >/dev/null 2>&1; RC=$?
[ "$RC" = 2 ] && ok "P6 unknown option exits 2" || fehl "P6 unknown option exit $RC"

# P7
SD=$(mktemp -d "${TMPDIR:-/tmp}/djk-stroeme-stopp.XXXX"); trap 'rm -rf "$SD"' EXIT
printf '#!/usr/bin/env bash\necho "systemctl $*" >> "%s/log"\n' "$SD" > "$SD/systemctl"
printf '#!/usr/bin/env bash\necho "systemd-run $*" >> "%s/log"\n' "$SD" > "$SD/systemd-run"
chmod +x "$SD/systemctl" "$SD/systemd-run"; : > "$SD/log"
PATH="$SD:$PATH" CYPHERDJ_STUDIO_CPUS="" "$START/djk-stroeme" --instanz f stopp > "$SD/out" 2>&1; RC=$?
[ "$RC" = 0 ] && ok "P7 stopp exits 0" || fehl "P7 stopp exit $RC"
[ "$(cat "$SD/log")" = "$(printf 'systemctl --user stop cypherdj-erzeuger-bk-f.service\nsystemctl --user reset-failed cypherdj-erzeuger-bk-f.service')" ] \
  && ok "P7 stopp stops and resets exactly cypherdj-erzeuger-bk-f, starts nothing" || fehl "P7 stopp calls: $(cat "$SD/log")"
: > "$SD/log"; PATH="$SD:$PATH" env -u CYPHERDJ_INSTANZ "$START/djk-stroeme" stopp > "$SD/out" 2>&1
grep -q 'stop cypherdj-erzeuger-bk.service' "$SD/log" && ! grep -q 'bk-f' "$SD/log" && ok "P7 stopp without --instanz is the studio's unit (stub only)" || fehl "P7 studio unit: $(cat "$SD/log")"

# P8/P9: placement of a test instance. A 16-CPU sysfs tree in a throw-away folder; the studio set comes from the seam, so no unit is queried.
SYS="$SD/sys"
for c in $(seq 0 15); do mkdir -p "$SYS/cpu$c/topology"; echo $((c % 8)) > "$SYS/cpu$c/topology/core_id"; echo 0 > "$SYS/cpu$c/topology/physical_package_id"; done
echo 0-15 > "$SYS/online"
D=$(CYPHERDJ_STUDIO_CPUS="0-3 8-11" CYPHERDJ_SYSFS_CPU="$SYS" "$START/djk-stroeme" --instanz f --trocken 2>&1); RC=$?
[ "$RC" = 0 ] && ok "P8 exit 0" || fehl "P8 exit $RC: $D"
hat "P8" "$D" "-p CPUAffinity=4-7 12-15"
nicht "P8" "$D" "--slice="
E=$(CYPHERDJ_STUDIO_CPUS="0-15" CYPHERDJ_SYSFS_CPU="$SYS" "$START/djk-stroeme" --instanz f --trocken 2>&1); RC=$?
[ "$RC" = 0 ] && ok "P9 exit 0" || fehl "P9 exit $RC: $E"
nicht "P9" "$E" "CPUAffinity"
nicht "P9" "$E" "--slice="

# P10: a djk folder handed in through a symbolic link: node --permission refuses to walk a link outside its grant, so the line carries the real path
ln -s "$(dirname "$DJK")" "$SD/linked"
F=$(DJK="$SD/linked/djk" CYPHERDJ_STUDIO_CPUS="" "$START/djk-stroeme" --instanz f --trocken 2>&1); RC=$?
[ "$RC" = 0 ] && ok "P10 exit 0" || fehl "P10 exit $RC: $F"
hat "P10" "$F" "--allow-fs-read=$(cd "$DJK" && pwd -P) "
hat "P10" "$F" " $(cd "$DJK" && pwd -P)/generator/generator_bk.mjs"
nicht "P10" "$F" "$SD/linked"

[ "$FEHL" = 0 ] && echo "ALL OK" || echo "FAILED"
exit "$FEHL"
