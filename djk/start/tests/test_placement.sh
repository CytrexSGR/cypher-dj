#!/usr/bin/env bash
# F7 task 2: placement.sh (placement_args) tested against stubs only. A stub systemctl records its argv and answers from files; the
# sysfs tree is a throw-away 16-CPU box. Nothing real is started, no unit is queried.
# Usage: tests/test_placement.sh        Exit 0 when every point is OK, 1 otherwise.
#   Q1  production (empty letter): its own slice, no cores.py call, no systemctl call
#   Q2  instance with a known studio set: CPUAffinity off it, the kern unit gets the slice part only (empty)
#   Q3  instance, no studio unit loaded (the runner): no placement at all
#   Q3b instance, studio unit loaded without CPUAffinity: no placement at all
#   Q4  instance, studio set from the loaded unit: CPUAffinity off it
#   Q5  no CPU outside the studio set: a note, units run unpinned, return 0
#   Q5b studio set 0-7 8-15 (as in test_call.sh A7): same, return 0
#   Q6  malformed studio set: return 2 and "malformed"
#   Q7  static: the call sites in djk-start and the other start scripts
#   Q8  the private sound server of the caller goes to every unit of an instance, never to production
#   Q9  the slot of the caller (tools/tour/slots.py) marks every unit of an instance, never production
set -uo pipefail
unset CYPHERDJ_SLOT PIPEWIRE_RUNTIME_DIR PULSE_SERVER   # the points below name what the caller has
HIER=$(cd "$(dirname "$0")" && pwd)
START=$(cd "$HIER/.." && pwd)
FEHL=0
ok()   { echo "OK   $1"; }
fehl() { echo "FEHL $1"; FEHL=1; }
hat()  { # $1 label, $2 text, $3 fixed string that must be in it
  if grep -qF -- "$3" <<<"$2"; then ok "$1: $3"; else fehl "$1: missing '$3' in: $2"; fi
}
nicht() { # $1 label, $2 text, $3 fixed string that must NOT be in it
  if grep -qF -- "$3" <<<"$2"; then fehl "$1: unexpected '$3' in: $2"; else ok "$1: no '$3'"; fi
}

T=$(mktemp -d "${TMPDIR:-/tmp}/placement-test.XXXX"); trap 'rm -rf "$T"' EXIT
mkdir -p "$T/cpu" "$T/bin"
for c in $(seq 0 15); do
  mkdir -p "$T/cpu/cpu$c/topology"
  echo $((c % 8)) > "$T/cpu/cpu$c/topology/core_id"
  echo 0 > "$T/cpu/cpu$c/topology/physical_package_id"
done
echo 0-15 > "$T/cpu/online"
export CYPHERDJ_SYSFS_CPU="$T/cpu"
cat > "$T/bin/systemctl" <<STUB
#!/usr/bin/env bash
echo "\$*" >> "$T/calls"
case "\$*" in
  *"show -p LoadState"*) cat "$T/loadstate" ;;
  *"show -p CPUAffinity"*) cat "$T/affinity" ;;
esac
exit 0
STUB
chmod +x "$T/bin/systemctl"
export PATH="$T/bin:$PATH"

run() { # $1 letter; the environment of the caller applies
  ( . "$START/placement.sh"; placement_args "$1"; echo "rc=$? S=${SLICE[*]-} K=${KERN_SLICE[*]-} n=${#SLICE[@]}" ) 2>"$T/err"
}
reset() { rm -f "$T/calls"; echo not-found > "$T/loadstate"; : > "$T/affinity"; }

# Q1
reset
A=$(unset CYPHERDJ_STUDIO_CPUS; run "")
[ "$A" = "rc=0 S=--slice=cypherdj.slice K=--slice=cypherdj.slice n=1" ] && ok "Q1 production placement" || fehl "Q1: $A"
[ ! -e "$T/calls" ] && ok "Q1 no systemctl call" || fehl "Q1 systemctl was called: $(cat "$T/calls")"

# Q2
reset
A=$(CYPHERDJ_STUDIO_CPUS="0-3 8-11" run f)
[ "$A" = "rc=0 S=-p CPUAffinity=4-7 12-15 K= n=2" ] && ok "Q2 off the studio CPUs" || fehl "Q2: $A"
[ ! -e "$T/calls" ] && ok "Q2 seam set: no systemctl call" || fehl "Q2 systemctl was called: $(cat "$T/calls")"

# Q3
reset
A=$(unset CYPHERDJ_STUDIO_CPUS; run f)
[ "$A" = "rc=0 S= K= n=0" ] && ok "Q3 no studio unit: no placement" || fehl "Q3: $A"

# Q3b
reset; echo loaded > "$T/loadstate"
A=$(unset CYPHERDJ_STUDIO_CPUS; run f)
[ "$A" = "rc=0 S= K= n=0" ] && ok "Q3b loaded unit without CPUAffinity: no placement" || fehl "Q3b: $A"

# Q4
reset; echo loaded > "$T/loadstate"; echo "0-1 8-9" > "$T/affinity"
A=$(unset CYPHERDJ_STUDIO_CPUS; run f)
[ "$A" = "rc=0 S=-p CPUAffinity=2-7 10-15 K= n=2" ] && ok "Q4 studio set from the loaded unit" || fehl "Q4: $A"

# Q5
reset
A=$(CYPHERDJ_STUDIO_CPUS="0-15" run f); E=$(cat "$T/err")
[ "$A" = "rc=0 S= K= n=0" ] && ok "Q5 no CPU left: unpinned, return 0" || fehl "Q5: $A"
hat "Q5" "$E" "no online CPU outside"
hat "Q5" "$E" "run unpinned"

# Q5b
reset
A=$(CYPHERDJ_STUDIO_CPUS="0-7 8-15" run f)
[ "$A" = "rc=0 S= K= n=0" ] && ok "Q5b studio 0-7 8-15: unpinned, return 0" || fehl "Q5b: $A"

# Q6
reset
A=$(CYPHERDJ_STUDIO_CPUS="0-3;rm" run f); E=$(cat "$T/err")
case "$A" in "rc=2 "*) ok "Q6 malformed list returns 2";; *) fehl "Q6: $A";; esac
hat "Q6" "$E" "malformed"

# Q8 the own sound server of a test instance: every unit of the letter gets it, with and without a studio on the machine; production never
reset
A=$(export PIPEWIRE_RUNTIME_DIR=/r/x PULSE_SERVER=unix:/r/x/p; CYPHERDJ_STUDIO_CPUS="0-3 8-11" run f)
[ "$A" = "rc=0 S=-p CPUAffinity=4-7 12-15 --setenv=PIPEWIRE_RUNTIME_DIR=/r/x --setenv=PULSE_SERVER=unix:/r/x/p K=--setenv=PIPEWIRE_RUNTIME_DIR=/r/x --setenv=PULSE_SERVER=unix:/r/x/p n=4" ] && ok "Q8 private sound beside a studio" || fehl "Q8: $A"
A=$(unset CYPHERDJ_STUDIO_CPUS; export PIPEWIRE_RUNTIME_DIR=/r/x; run f)
[ "$A" = "rc=0 S=--setenv=PIPEWIRE_RUNTIME_DIR=/r/x K=--setenv=PIPEWIRE_RUNTIME_DIR=/r/x n=1" ] && ok "Q8 private sound without a studio" || fehl "Q8: $A"
A=$(export PIPEWIRE_RUNTIME_DIR=/r/x PULSE_SERVER=unix:/r/x/p; run "")
[ "$A" = "rc=0 S=--slice=cypherdj.slice K=--slice=cypherdj.slice n=1" ] && ok "Q8 production ignores it" || fehl "Q8: $A"

# Q9 the slot token: every unit of the letter carries it, so that the holder later stops its own units and nobody else's
reset
A=$(export CYPHERDJ_SLOT=abc123; unset CYPHERDJ_STUDIO_CPUS; run f)
[ "$A" = "rc=0 S=--setenv=CYPHERDJ_SLOT=abc123 K=--setenv=CYPHERDJ_SLOT=abc123 n=1" ] && ok "Q9 slot on every unit" || fehl "Q9: $A"
A=$(export CYPHERDJ_SLOT=abc123; run "")
[ "$A" = "rc=0 S=--slice=cypherdj.slice K=--slice=cypherdj.slice n=1" ] && ok "Q9 production ignores it" || fehl "Q9: $A"

# Q7 static
N=$(grep -cF '"${SLICE[@]}"' "$START/djk-start"); [ "$N" = 3 ] && ok 'Q7 djk-start: three "${SLICE[@]}"' || fehl "Q7 SLICE count $N instead of 3"
N=$(grep -cF '"${place[@]}"' "$START/djk-start"); [ "$N" = 1 ] && ok 'Q7 djk-start: one "${place[@]}"' || fehl "Q7 place count $N instead of 1"
N=$(grep -cF 'place=("${KERN_SLICE[@]}")' "$START/djk-start"); [ "$N" = 1 ] && ok "Q7 djk-start: kern unit takes KERN_SLICE" || fehl "Q7 KERN_SLICE count $N instead of 1"
R=$(grep -n 'SLICE=(); \[ -z' "$START"/djk-* 2>/dev/null)
[ -z "$R" ] && ok "Q7 no script keeps its own SLICE line" || fehl "Q7 old SLICE line left: $R"

[ "$FEHL" = 0 ] && echo "ALL OK" || echo "FAILED"
exit "$FEHL"
