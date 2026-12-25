#!/usr/bin/env bash
# djk-demo start with OBS out of reach: the set recording runs then, so it must be noted (demo.json, .aktuell) and `djk-demo stopp` must end it.
# systemctl, systemd-run, pw-link and journalctl are stubs on PATH, the recordings go to a temp folder: nothing real is started.
# Usage: tests/test_demo_obs.sh      Exit 0 when every point is OK, 1 otherwise.
set -uo pipefail
HIER=$(cd "$(dirname "$0")" && pwd)
START=$(cd "$HIER/.." && pwd)
T=$(mktemp -d "${TMPDIR:-/tmp}/djk-demo-test.XXXX")
trap 'rm -rf "$T"' EXIT
OK=0; FEHL=0
pruef() { if [ "$1" = 0 ]; then echo "OK   $2"; OK=$((OK + 1)); else echo "FEHL $2"; FEHL=$((FEHL + 1)); fi; }
mkdir -p "$T/bin" "$T/aktiv" "$T/home" "$T/run" "$T/rec"
touch "$T/aktiv/cypherdj-kern-h"
cat > "$T/bin/systemctl" <<STUB
#!/usr/bin/env bash
[ "\$2" = is-active ] && { [ -e "$T/aktiv/\${@: -1}" ]; exit \$?; }
exit 0
STUB
# the recorder stub: it is up from systemd-run until its stop file appears
cat > "$T/bin/systemd-run" <<STUB
#!/usr/bin/env bash
for a in "\$@"; do case "\$a" in --unit=*) u=\${a#--unit=}; u=\${u%.service}; touch "$T/aktiv/\$u";; esac; done
while [ \$# -gt 0 ]; do [ "\$1" = --stopp ] && { S=\$2; (for _ in \$(seq 100); do [ -e "\$S" ] && break; sleep 0.05; done; rm -f "$T/aktiv/\$u") >/dev/null 2>&1 & }; shift; done
exit 0
STUB
for s in pw-link journalctl; do printf '#!/usr/bin/env bash\nexit 0\n' > "$T/bin/$s"; done
chmod +x "$T/bin/"*
demo() {
  env -i PATH="$T/bin:$PATH" HOME="$T/home" XDG_RUNTIME_DIR="$T/run" DJK_DEMO_ORDNER="$T/rec" CYPHERDJ_STUDIO_CPUS= CYPHERDJ_INSTANZ=h "$START/djk-demo" "$@"
}
REC="$T/aktiv/cypherdj-setmitschnitt-h"
demo start --name x > "$T/out" 2>&1; RC=$?
D=$(cat "$T/rec/.aktuell-h" 2>/dev/null)
[ "$RC" = 0 ] && [ -e "$REC" ] && [ -n "$D" ] && grep -q '"obs":false' "$D/demo.json" && grep -qi 'obs' "$T/out"
pruef $? "O1 OBS out of reach: the recording is noted and the missing OBS is said (rc $RC)"
demo stopp > "$T/out" 2>&1; RC=$?
[ "$RC" = 0 ] && [ ! -e "$REC" ] && [ ! -e "$T/rec/.aktuell-h" ]
pruef $? "O2 stopp ends it and succeeds (rc $RC)"
demo start --name y --ohne-obs > "$T/out" 2>&1; demo stopp > "$T/out" 2>&1; RC=$?
[ "$RC" = 0 ] && [ ! -e "$REC" ]
pruef $? "O3 stopp after --ohne-obs succeeds (rc $RC)"
echo "test_demo_obs: $OK ok, $FEHL fail"
[ "$FEHL" = 0 ]
