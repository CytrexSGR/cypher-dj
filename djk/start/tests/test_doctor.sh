#!/usr/bin/env bash
# Test for djk-doctor: stubs on PATH, temp HOME, nothing real is started or touched.
# Usage: djk/start/tests/test_doctor.sh   (exit 0 all OK, 1 at least one FAIL)
set -uo pipefail
HIER=$(cd "$(dirname "$0")" && pwd)
DOCTOR=$(cd "$HIER/.." && pwd)/djk-doctor
LAUNCHER=$(cd "$HIER/.." && pwd)/cypher-dj
T=$(mktemp -d "${TMPDIR:-/tmp}/doctor-test.XXXX")
trap 'rm -rf "$T"; [ -n "${HOLD:-}" ] && kill "$HOLD" 2>/dev/null' EXIT
OK=0; FAIL=0
check() { if [ "$1" = 0 ]; then echo "OK   $2"; OK=$((OK + 1)); else echo "FAIL $2"; FAIL=$((FAIL + 1)); fi; }

mkdir -p "$T/good" "$T/home" "$T/cwd"
# The test never looks at a real instance port: it picks two free ports itself and hands them over (CYPHERDJ_DOCTOR_PORTS replaces the table).
# They lie below the range the kernel hands out for port 0 (32768 and up): from there another test in the same container could take one while this test runs.
freier_port() { python3 -I - "$1" <<'PY'
import random, socket, sys
kind = socket.SOCK_STREAM if sys.argv[1] == "tcp" else socket.SOCK_DGRAM
for port in random.sample(range(20000, 32000), 200):
    with socket.socket(socket.AF_INET, kind) as s:
        try:
            s.bind(("127.0.0.1", port))
        except OSError:
            continue
        print(port)
        break
PY
}
# waits until the test's own holder listens (no `ss` in the gate's container)
wait_listen() { python3 -I -c 'import socket,sys,time
for _ in range(50):
    try: socket.create_connection(("127.0.0.1", int(sys.argv[1])), 0.2).close(); break
    except OSError: time.sleep(0.1)' "$1"; }
PT=$(freier_port tcp); PU=$(freier_port udp)
export CYPHERDJ_DOCTOR_PORTS="tcp:$PT:test page,udp:$PU:test core"
printf '#!/usr/bin/env bash\necho CUDA\n' > "$T/py-cuda"; printf '#!/usr/bin/env bash\necho CPU\n' > "$T/py-cpu"; printf '#!/usr/bin/env bash\necho NOTORCH\n' > "$T/py-notorch"
chmod +x "$T/py-cuda" "$T/py-cpu" "$T/py-notorch"
export CYPHERDJ_DOCTOR_VENV_PYTHON="$T/py-cuda"
export XDG_RUNTIME_DIR="$T/run"   # the state file of a start (start.env) is read from here, never from a real studio
stub() { printf '#!/usr/bin/env bash\n%s\n' "$2" > "$T/good/$1"; chmod +x "$T/good/$1"; }
stub systemd-run 'printf "4194304\n95\n"'
stub systemctl 'exit 3'
stub pactl 'echo alsa_output.test'
stub pw-link 'echo x'
stub nvidia-smi 'echo NVIDIA-stub'
printf '#!/usr/bin/env bash\nexit 0\n' > "$T/pw-jack"; chmod +x "$T/pw-jack"
# a restricted PATH: the stubs plus the basic tools, never the real pactl or systemd-run
mkdir -p "$T/base"
for p in bash env sed head timeout mktemp rm cat python3 ss grep dirname readlink; do
  w=$(command -v "$p") && ln -sf "$w" "$T/base/$p"
done
run() {  # run <extra PATH dir first> args...: cwd is an unrelated folder
  local d=$1; shift
  ( cd "$T/cwd" && PATH="$d:$T/base" HOME="$T/home" SYSTEMLAGE_PWJACK="$T/pw-jack" SYSTEMLAGE_FRIST=5 "$@" ) > "$T/out" 2> "$T/err"; RC=$?
}

IDS="systemd_sitzung echtzeit pactl pipewire jack senke ports outputs platte surge carla cuda workshop katalog controllers version"

# all good: exit 0, every ID once (lines carry no ID, so count and order are checked through the text of each check)
run "$T/good" "$DOCTOR"
[ "$RC" = 0 ]; check $? "all good: exit 0 (rc $RC)"
[ "$(grep -c '^\[' "$T/out")" = 16 ]; check $? "all good: 16 check lines ($(grep -c '^\[' "$T/out"))"
! grep -q '^\[PROBLEM\]' "$T/out"; check $? "all good: no PROBLEM line"
[ ! -s "$T/err" ]; check $? "all good: stderr empty"

# run from an unrelated cwd under python3 -I still starts (run() already uses $T/cwd)
grep -q 'pactl' "$T/out"; check $? "unrelated cwd: starts and reports pactl"

# no pactl
mkdir -p "$T/nopactl"; cp -P "$T/good/"* "$T/nopactl/"; rm "$T/nopactl/pactl"
run "$T/nopactl" "$DOCTOR"
[ "$RC" = 1 ]; check $? "no pactl: exit 1 (rc $RC)"
grep -q '^\[PROBLEM\].*pactl.*->  *sudo apt install' "$T/out"; check $? "no pactl: PROBLEM line names pactl with a fix"
! grep -q Traceback "$T/err" "$T/out"; check $? "no pactl: no traceback"

# no systemd-run
mkdir -p "$T/nosd"; cp -P "$T/good/"* "$T/nosd/"; rm "$T/nosd/systemd-run"
S=$SECONDS; run "$T/nosd" "$DOCTOR"; D=$((SECONDS - S))
[ "$RC" = 1 ]; check $? "no systemd-run: exit 1 (rc $RC)"
grep -q '^\[PROBLEM\].*systemd' "$T/out"; check $? "no systemd-run: PROBLEM names the systemd user session"
[ "$D" -lt 20 ]; check $? "no systemd-run: finished in ${D} s"
! grep -q Traceback "$T/err" "$T/out"; check $? "no systemd-run: no traceback"

# free space under 5 GB: NOTE on the disk check
run "$T/good" env CYPHERDJ_DOCTOR_FREI_BYTES=1000000000 "$DOCTOR"
grep -q '^\[NOTE\].*disk' "$T/out"; check $? "low space: NOTE on the disk line"
[ "$RC" = 0 ]; check $? "low space: a NOTE does not fail (rc $RC)"
run "$T/good" env CYPHERDJ_DOCTOR_FREI_BYTES=900000000000 "$DOCTOR"
grep -q '^\[OK\].*disk' "$T/out"; check $? "plenty of space: OK on the disk line"

# a bound foreign port (the test's own tcp port), a bound udp port, and the control without either
python3 -I -c 'import socket,sys,time; s=socket.socket(); s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1); s.bind(("127.0.0.1",int(sys.argv[1]))); s.listen(1); time.sleep(60)' "$PT" &
HOLD=$!
wait_listen "$PT"
run "$T/good" "$DOCTOR"
[ "$RC" = 1 ]; check $? "bound port: exit 1 (rc $RC)"
grep -q "^\[PROBLEM\].*$PT" "$T/out"; check $? "bound port: PROBLEM names the port"
kill "$HOLD" 2>/dev/null; wait "$HOLD" 2>/dev/null; HOLD=""
python3 -I -c 'import socket,sys,time; s=socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.bind(("127.0.0.1",int(sys.argv[1]))); time.sleep(60)' "$PU" &
HOLD=$!
sleep 0.5
run "$T/good" "$DOCTOR"
grep -q "^\[PROBLEM\].*udp $PU" "$T/out"; check $? "bound udp port: PROBLEM names udp $PU"
kill "$HOLD" 2>/dev/null; wait "$HOLD" 2>/dev/null; HOLD=""
run "$T/good" "$DOCTOR"
! grep -q '^\[PROBLEM\].*port' "$T/out" && grep -q '^\[OK\].*ports are free' "$T/out"; check $? "control: unbound ports give OK"

# udp_port of kern.toml is respected (the port table is read directly, no real port is touched)
mkdir -p "$T/home/.config/cypherdj"; printf 'udp_port = 51234\n' > "$T/home/.config/cypherdj/kern.toml"
HOME="$T/home" python3 -I - "$DOCTOR" <<'PY'
import importlib.machinery, importlib.util, os, sys
os.environ.pop("CYPHERDJ_DOCTOR_PORTS", None)
l = importlib.machinery.SourceFileLoader("djk_doctor", sys.argv[1]); sp = importlib.util.spec_from_loader("djk_doctor", l)
m = importlib.util.module_from_spec(sp); l.exec_module(m)
t = m.tabelle("", 0)
assert ("udp", 51234, "core commands") in t, t

PY
check $? "kern.toml udp_port is used for the core port"
rm -rf "$T/home/.config"

# CUDA: torch importable and cuda available is the test, not nvidia-smi alone
run "$T/good" "$DOCTOR"; grep -q '^\[OK\].*PyTorch sees the GPU' "$T/out"; check $? "cuda: torch sees the GPU -> OK"
CYPHERDJ_DOCTOR_VENV_PYTHON="$T/py-notorch" run "$T/good" env CYPHERDJ_DOCTOR_VENV_PYTHON="$T/py-notorch" "$DOCTOR"
grep -q '^\[NOTE\].*GPU found.*PyTorch is missing' "$T/out"; check $? "cuda: GPU but no PyTorch -> NOTE 'GPU found but PyTorch missing'"
grep -q 'stem separation is unavailable until PyTorch is installed' "$T/out"
check $? "cuda: no PyTorch -> the note says stems are unavailable (both paths need it)"
run "$T/good" env CYPHERDJ_DOCTOR_VENV_PYTHON="$T/py-cpu" "$DOCTOR"
grep -q '^\[NOTE\].*cuda.is_available() is false' "$T/out"; check $? "cuda: torch without cuda -> NOTE"
grep -q 'stem separation runs on the CPU (htdemucs, four stems, slow)' "$T/out"
check $? "cuda: the note says stems fall back to the CPU (htdemucs, four stems)"
! grep -q 'refused' "$T/out"; check $? "cuda: the note no longer says stems are refused without a GPU"
mkdir -p "$T/nogpu"; cp -P "$T/good/"* "$T/nogpu/"; rm "$T/nogpu/nvidia-smi"
run "$T/nogpu" env CYPHERDJ_DOCTOR_VENV_PYTHON="$T/py-notorch" "$DOCTOR"
grep -q '^\[NOTE\].*no usable GPU' "$T/out"; check $? "cuda: no GPU, no torch -> NOTE"
grep -q 'stem separation is unavailable until PyTorch is installed' "$T/out"
check $? "cuda: no GPU, no torch -> stems unavailable until PyTorch is installed"

# outputs: what pw-link shows as really connected behind the core's master and cue ports
grep -q '^\[OK\] outputs: not checked, the studio is not running' "$T/out"; check $? "outputs: no core running -> says so"
links() {  # links <file of extra pw-link -l lines>: a PATH folder whose pw-link -l prints it
  mkdir -p "$T/links"; cp -P "$T/good/"* "$T/links/"; cp "$1" "$T/links/graph"
  printf '#!/usr/bin/env bash\n[ "${1:-}" = -l ] && { while IFS= read -r l; do echo "$l"; done < %q; exit 0; }\necho x\n' "$T/links/graph" > "$T/links/pw-link"
}
printf '%s\n' 'card:playback_FL' '  |<- cypherdj-kern:master_L' 'cypherdj-kern:master_L' '  |-> card:playback_FL' 'cypherdj-kern:master_R' '  |-> card:playback_FR' \
  'cypherdj-kern:cue_L' '  |-> card:playback_RL' 'cypherdj-kern:cue_R' '  |-> card:playback_RR' 'cypherdj-kern-i:master_L' '  |-> other:playback_FL' 'cypherdj-kern-i:cue_L' > "$T/g1"
links "$T/g1"; run "$T/links" "$DOCTOR"
grep -qx '\[OK\] outputs: master on card:playback_FL, card:playback_FR; headphones on card:playback_RL, card:playback_RR' "$T/out"; check $? "outputs: master and headphones as connected"
run "$T/links" "$DOCTOR" --instanz i
grep -q '^\[NOTE\] outputs: master on other:playback_FL; no headphones are connected  ->  .*SETTINGS, Audio, Headphones' "$T/out"; check $? "outputs: an instance without a cue link -> NOTE with the remedy"
# headphones that the start knows but pw-link does not show: they are chosen already, so choosing them is no remedy
printf '%s\n' 'cypherdj-kern:master_L' '  |-> card:playback_FL' > "$T/g3"; links "$T/g3"; mkdir -p "$T/run/cypherdj"
printf '%s\n' "MASTER='card:playback_F'" "CUE='usb:playback_F'" > "$T/run/cypherdj/start.env"
run "$T/links" "$DOCTOR"
grep -q "^\[NOTE\] outputs: master on card:playback_FL; the headphones on usb:playback_FL, usb:playback_FR are not connected  ->  plug them in" "$T/out" && ! grep -q 'choose them' "$T/out"; check $? "outputs: unplugged headphones -> plug them in"
printf '%s\n' "HP_REFUSED=1" "MASTER='card:playback_F'" "CUE=''" > "$T/run/cypherdj/start.env"
run "$T/links" "$DOCTOR"
grep -q '^\[NOTE\] outputs: .*the chosen headphones could not be used when the studio started  ->  .*restart the studio' "$T/out"; check $? "outputs: chosen headphones refused at the start -> plug in, restart"
printf '%s\n' "MASTER='card:playback_F'" "CUE=''" > "$T/run/cypherdj/start.env"
run "$T/links" "$DOCTOR"
grep -q '^\[NOTE\] outputs: .*no headphones are connected  ->  choose them' "$T/out"; check $? "outputs: a start without headphones -> choose them"
rm -rf "$T/run"
printf '%s\n' 'cypherdj-kern:master_L' 'cypherdj-kern:cue_L' > "$T/g2"; links "$T/g2"; run "$T/links" "$DOCTOR"
grep -q '^\[NOTE\] outputs: the core runs but its master is connected to nothing' "$T/out"; check $? "outputs: a core without any link -> NOTE"

# the workshop (preparing own tracks): missing is a NOTE with the command, never a PROBLEM
ECHT=$(command -v python3)
mkdir -p "$T/nows"; printf '#!/usr/bin/env bash\nexit 1\n' > "$T/nows/python3"; chmod +x "$T/nows/python3"   # an interpreter that cannot import torch
if [ ! -e "$HIER/../../../.venv/bin/python" ] && [ ! -e "$HIER/../../workshop/.venv/bin/python" ]; then
  ( cd "$T/cwd" && env -u CYPHERDJ_PYTHON PATH="$T/nows:$T/good:$T/base" HOME="$T/home" CYPHERDJ_WORKSHOP="$T/no-ws" SYSTEMLAGE_PWJACK="$T/pw-jack" SYSTEMLAGE_FRIST=5 "$ECHT" -I "$DOCTOR" ) > "$T/out" 2> "$T/err"; RC=$?
  grep -q '^\[NOTE\].*preparing your own tracks is not set up.*->  *run: cypher-dj workshop (downloads about [0-9]* MB)' "$T/out"; check $? "workshop: missing -> NOTE with the command and the size"
  [ "$RC" = 0 ]; check $? "workshop: missing never fails the doctor (rc $RC)"
fi
mkdir -p "$T/ws/venv/bin"; : > "$T/ws/venv/bin/python"; : > "$T/ws/ready"
run "$T/good" env -u CYPHERDJ_PYTHON CYPHERDJ_WORKSHOP="$T/ws" "$DOCTOR"
grep -q '^\[OK\].*preparing your own tracks: the workshop is set up' "$T/out"; check $? "workshop: set up -> OK"
: > "$T/own-python"
run "$T/good" env CYPHERDJ_PYTHON="$T/own-python" CYPHERDJ_WORKSHOP="$T/no-ws" "$DOCTOR"
grep -q '^\[OK\].*preparing your own tracks: with CYPHERDJ_PYTHON' "$T/out"; check $? "workshop: CYPHERDJ_PYTHON -> OK"

# version names the project format
grep -q '^\[OK\] cypher-dj .*project format cypherdj-projekt/[0-9]' "$T/out"; check $? "version: line carries the project format"

# Surge XT not installed: the NOTE names the manual path, never the source-checkout script
run "$T/good" "$DOCTOR"; grep -q '^\[NOTE\].*Surge XT is not installed.*lv2/Surge XT.lv2/' "$T/out"; check $? "surge missing: NOTE names the manual install path"
! grep -q 'installiere_surge\|install_surge' "$T/out"; check $? "surge missing: NOTE does not name the checkout script"
# the script itself, run where no bundle exists (package layout): clear English message, rc 2, nothing written
PK="$T/pkg/djk/hosts/carla"; mkdir -p "$PK"; cp "$HIER/../../hosts/carla/install_surge.sh" "$PK/"
HOME="$T/home" bash "$PK/install_surge.sh" >"$T/sout" 2>"$T/serr"; SRC=$?
[ "$SRC" = 2 ] && grep -q 'package does not ship' "$T/serr" && grep -q 'lv2/Surge XT.lv2/manifest.ttl' "$T/serr" && ! grep -q 'fehlt' "$T/serr" && [ ! -e "$T/home/.local/lib/cypherdj/lv2/Surge XT.lv2" ]; check $? "install_surge.sh without bundle: rc 2, English instruction, nothing written (rc $SRC)"

# catalogue: missing, empty, filled
KD="$T/home/.local/share/cypherdj/mediathek"; mkdir -p "$KD"
run "$T/good" "$DOCTOR"; grep -q '^\[NOTE\].*catalog is not built' "$T/out"; check $? "catalog missing: NOTE"
python3 -I -c 'import sqlite3,sys; d=sqlite3.connect(sys.argv[1]); d.execute("CREATE TABLE katalog (sha TEXT)"); d.commit()' "$KD/katalog.sqlite"
run "$T/good" "$DOCTOR"; grep -q '^\[NOTE\].*catalog is empty' "$T/out"; check $? "catalog empty: NOTE"
python3 -I -c 'import sqlite3,sys; d=sqlite3.connect(sys.argv[1]); d.execute("INSERT INTO katalog VALUES (\"x\")"); d.commit()' "$KD/katalog.sqlite"
run "$T/good" "$DOCTOR"; grep -q '^\[OK\].*catalog holds 1 entries' "$T/out"; check $? "catalog filled: OK"

# controllers: a fake sysfs and device tree, so no real controller is looked at; which units run is handed in
grep -q '^\[\(OK\|NOTE\)\] controllers: ' "$T/out"; check $? "controllers: the full run has its line"
python3 -I - "$DOCTOR" "$T/usb" <<'PY'
import importlib.machinery, importlib.util, os, sys
l = importlib.machinery.SourceFileLoader("djk_doctor", sys.argv[1]); sp = importlib.util.spec_from_loader("djk_doctor", l)
m = importlib.util.module_from_spec(sp); l.exec_module(m)
base = sys.argv[2]

def world(name, devices, units=()):
    """devices: (vendor, product, devnum, the logged-in user may open it)"""
    m.USB_SYS, m.USB_DEV = f"{base}/{name}/sys", f"{base}/{name}/dev"
    os.makedirs(m.USB_SYS), os.makedirs(f"{m.USB_DEV}/003")
    os.makedirs(f"{m.USB_SYS}/3-1:1.0")   # an interface folder: no ids
    for i, ((vendor, product), num, access) in enumerate(devices):
        d = f"{m.USB_SYS}/3-{i + 1}"
        os.makedirs(d)
        for f, w in (("idVendor", vendor), ("idProduct", product), ("busnum", "3"), ("devnum", str(num))):
            open(f"{d}/{f}", "w").write(w + "\n")
        if access:
            open(f"{m.USB_DEV}/003/{num:03d}", "w").close()
    m.laeuft = lambda unit: unit in units
    m.zeilen.clear()
    m.controllers()
    assert len(m.zeilen) == 1, m.zeilen
    return m.zeilen[0]

PULT, KERN = "cypherdj-pult.service", "cypherdj-kern.service"
S8, MK2, APC, STRANGER = ("17cc", "1370"), ("17cc", "1140"), ("09e8", "007b"), ("046d", "085b")
st, text, fix = world("none", [(STRANGER, 2, True)])
assert st == "OK" and "none of the known ones is plugged in" in text and not fix, (st, text, fix)
st, text, fix = world("good", [(S8, 7, True), (APC, 8, False)], units=(PULT, KERN))
assert st == "OK" and "Traktor Kontrol S8" in text and "Akai APC20" in text and "the bridge runs" in text, (st, text, fix)
st, text, fix = world("noaccess", [(MK2, 9, False)], units=(PULT, KERN))
assert st == "NOTE" and "Maschine MK2" in text and "no access" in text and "replug it, or log out and in" in fix, (st, text, fix)
st, text, fix = world("stopped", [(S8, 7, True)])
assert st == "OK" and "the bridge is not running" in text and not fix, (st, text, fix)
st, text, fix = world("missing", [(APC, 8, True)], units=(KERN,))
assert st == "NOTE" and "the bridge is not running" in text and "djk-baustein pult an" in fix, (st, text, fix)
m.USB_SYS = f"{base}/nothing-here"; m.zeilen.clear(); m.controllers()
assert m.zeilen[0][0] == "OK", m.zeilen
PY
check $? "controllers: none plugged = OK; NI without access = NOTE with the remedy; a missing bridge is a NOTE only while the studio runs"

# bad argument
run "$T/good" "$DOCTOR" --instanz zz
[ "$RC" = 2 ]; check $? "bad instance: exit 2 (rc $RC)"

echo "$OK OK, $FAIL FAIL"
[ "$FAIL" = 0 ]
