"""Capped child processes (library plan task 9). Stub children (sleep, a busy loop, an allocator, an exit with a message).

Two groups: the plain mode (no systemd, `prlimit --as`) runs everywhere; the unit mode needs a user manager and skips without one.
The unit tests use the instance suffix `kt` for every unit and slice, never the core, and stop their slice at the end."""
import json
import os
import signal
import subprocess
import sys
import textwrap
import threading
import time
import uuid
from pathlib import Path

import pytest

from vorbereitung import kind, unit

DJK = Path(__file__).resolve().parents[2]
PY = sys.executable
INST = "kt"
MIT_UNIT = pytest.mark.skipif(not kind.benutzerverwaltung(), reason="no systemd user manager")


def _prozesse(marke: str) -> list[int]:
    """Pids whose command line contains the marker (read through /proc, the test runner itself excluded)."""
    aus = []
    for p in Path("/proc").iterdir():
        if p.name.isdigit() and int(p.name) != os.getpid():
            try:
                if marke.encode() in (p / "cmdline").read_bytes():
                    aus.append(int(p.name))
            except OSError:
                pass
    return aus


def _warte_bis(bedingung, frist=10.0):
    ende = time.monotonic() + frist
    while time.monotonic() < ende:
        if bedingung():
            return True
        time.sleep(0.1)
    return bedingung()


def _marke():
    return "MARKE" + uuid.uuid4().hex[:12]


def _py(code: str) -> list[str]:
    return [PY, "-c", textwrap.dedent(code)]


# ---- the plain mode: no systemd, runs everywhere ---------------------------------------------------------------------------------------

def _einfach(befehl, speicher_mb=512, zeitlimit_s=30, **kw):
    kw.setdefault("takt_s", 0.2)
    return kind.starte(befehl, speicher_mb, zeitlimit_s, None, modus="einfach", **kw)


def test_ok_child_gives_its_output_and_rc_zero():
    e = _einfach(_py("print('hello')")).warte(threading.Event())
    assert (e.status, e.grund, e.rc) == ("ok", "", 0)
    assert "hello" in e.ausgabe and e.sekunden >= 0


def test_exit_two_with_a_message_gives_the_message_as_reason():
    e = _einfach(_py("import sys; print('noise'); print('bad thing: wrong format', file=sys.stderr); sys.exit(2)")).warte(threading.Event())
    assert (e.status, e.rc) == ("fehler", 2)
    assert e.grund == "bad thing: wrong format"


def test_reason_is_cut_to_160_characters_and_never_empty():
    e = _einfach(_py("import sys; print('x' * 500, file=sys.stderr); sys.exit(1)")).warte(threading.Event())
    assert len(e.grund) == 160 and set(e.grund) == {"x"}
    e = _einfach(_py("import sys; sys.exit(3)")).warte(threading.Event())
    assert e.grund == "rc 3"


def test_working_folder_is_honoured(tmp_path):
    k = kind.starte(_py("import os; print(os.getcwd())"), 512, 30, str(tmp_path), modus="einfach", takt_s=0.2)
    assert str(tmp_path) in k.warte(threading.Event()).ausgabe


def test_time_limit_ends_the_child_as_zeitlimit():
    t = time.monotonic()
    e = _einfach(["sleep", "30"], zeitlimit_s=1).warte(threading.Event())
    assert (e.status, e.grund) == ("fehler", "zeitlimit")
    assert time.monotonic() - t < 6


def test_hang_is_a_minute_without_cpu_time_here_shortened():
    t = time.monotonic()
    e = _einfach(["sleep", "30"], haengt_s=1.0).warte(threading.Event())
    assert (e.status, e.grund) == ("fehler", "haengt")
    assert time.monotonic() - t < 6


def test_a_busy_child_is_not_a_hang():
    code = "import time\nt = time.time()\nwhile time.time() - t < 2.5:\n    sum(range(10000))\n"
    e = _einfach(_py(code), haengt_s=1.0, zeitlimit_s=20).warte(threading.Event())
    assert (e.status, e.grund) == ("ok", "")


def test_allocating_past_the_cap_is_speicher():
    e = _einfach(_py("b = bytearray(700 * 1024 * 1024); print(len(b))"), speicher_mb=300).warte(threading.Event())
    assert (e.status, e.grund) == ("fehler", "speicher")


def test_stop_event_ends_the_child_quickly_and_leaves_nothing_behind():
    m = _marke()
    # a child that starts a grandchild: both must be gone after the stop
    code = f"import subprocess, time\nsubprocess.Popen(['sleep', '60', '{m}'])\ntime.sleep(60)  # {m}\n"
    stop = threading.Event()
    k = _einfach(_py(code))
    threading.Timer(0.5, stop.set).start()
    t = time.monotonic()
    e = k.warte(stop)
    assert (e.status, e.grund) == ("abgebrochen", "abgebrochen")
    assert time.monotonic() - t < 5
    assert _warte_bis(lambda: not _prozesse(m), 5), _prozesse(m)


def test_beende_from_another_thread():
    m = _marke()
    k = _einfach(_py(f"import time\ntime.sleep(60)  # {m}\n"))
    threading.Timer(0.4, k.beende).start()
    e = k.warte(threading.Event())
    assert (e.status, e.grund) == ("abgebrochen", "abgebrochen")
    assert _warte_bis(lambda: not _prozesse(m), 5)


def test_a_command_that_does_not_exist_is_a_failed_result_not_an_exception():
    e = _einfach(["/no/such/program"]).warte(threading.Event())
    assert e.status == "fehler" and e.grund.startswith("start")


def test_time_limits_per_stage():
    assert kind.zeitlimit_s("analyse") == 1200
    for s in ("inhalt", "welle_cue", "welle_seite", "eins", "pruefen"):
        assert kind.zeitlimit_s(s) == 600


def test_the_module_never_builds_a_scope():
    """No argument `--scope` in either module (the docstrings may name it)."""
    for datei in (kind.__file__, unit.__file__):
        text = Path(datei).read_text()
        assert '"--scope"' not in text and "'--scope'" not in text and "--scope=" not in text


# ---- the unit mode: a real user manager ------------------------------------------------------------------------------------------------

@pytest.fixture
def scheibe():
    if kind.benutzerverwaltung():
        kind.scheibe_einrichten(INST)
    yield unit.scheibe(INST)
    if kind.benutzerverwaltung():
        kind.scheibe_aufraeumen(INST)


def _cgroup(einheit: str) -> str:
    return subprocess.run(["systemctl", "--user", "show", "-p", "ControlGroup", "--value", einheit + ".service"],
                          capture_output=True, text=True).stdout.strip()


def _aktiv(einheit: str) -> bool:
    return subprocess.run(["systemctl", "--user", "is-active", "-q", einheit + ".service"]).returncode == 0


def _mit_unit(befehl, speicher_mb=512, zeitlimit_s=30, **kw):
    kw.setdefault("takt_s", 0.2)
    return kind.starte(befehl, speicher_mb, zeitlimit_s, None, instanz=INST, modus="einheit", **kw)


@MIT_UNIT
def test_slice_gets_its_caps_and_the_read_back_agrees(scheibe):
    d = kind.scheibe_einrichten(INST)
    assert d["CPUWeight"] == 10 and d["MemoryMax"] == 28 * 1024 ** 3 and d["MemorySwapMax"] == 0
    assert {"cpu", "memory"} <= set(d["regler"])   # the plan relies on cpu and memory only (the user manager has no io here)


@MIT_UNIT
def test_child_lies_in_the_slice_not_under_app_slice(scheibe):
    k = _mit_unit(["sleep", "30"])
    assert _warte_bis(lambda: _aktiv(k.einheit), 5)
    cg = _cgroup(k.einheit)
    assert f"/{scheibe}/{k.einheit}.service" in cg and "/app.slice/" not in cg
    k.beende()
    e = k.warte(threading.Event())
    assert (e.status, e.grund) == ("abgebrochen", "abgebrochen")
    assert _warte_bis(lambda: not _aktiv(k.einheit), 5)


@MIT_UNIT
def test_unit_exit_two_with_a_message(scheibe):
    e = _mit_unit(_py("import sys; print('out'); print('bad thing: wrong format', file=sys.stderr); sys.exit(2)")).warte(threading.Event())
    assert (e.status, e.rc, e.grund) == ("fehler", 2, "bad thing: wrong format")
    assert "out" in e.ausgabe and "Finished with result" not in e.fehler   # the messages of systemd-run are not part of the child's output


@MIT_UNIT
def test_unit_ok_child(scheibe):
    e = _mit_unit(_py("print('fine')")).warte(threading.Event())
    assert (e.status, e.grund, e.rc) == ("ok", "", 0) and "fine" in e.ausgabe


@MIT_UNIT
def test_unit_environment_and_working_folder_arrive(scheibe, tmp_path):
    e = _mit_unit(_py("import os; print(os.environ['KIND_PROBE'], os.getcwd())"), umgebung={"KIND_PROBE": "ü #"}).warte(threading.Event())
    assert "ü #" in e.ausgabe
    k = kind.starte(_py("import os; print(os.getcwd())"), 256, 30, str(tmp_path), instanz=INST, modus="einheit", takt_s=0.2)
    assert str(tmp_path) in k.warte(threading.Event()).ausgabe


@MIT_UNIT
def test_unit_allocating_past_the_cap_ends_with_oom_kill_as_speicher(scheibe):
    e = _mit_unit(_py("b = bytearray(500 * 1024 * 1024)\nb[::4096] = b'x' * len(b[::4096])\nprint('survived')"), speicher_mb=120).warte(threading.Event())
    assert (e.status, e.grund) == ("fehler", "speicher") and "survived" not in e.ausgabe


@MIT_UNIT
def test_unit_time_limit_by_runtime_max_sec(scheibe):
    # our own watch is set far beyond the unit's RuntimeMaxSec, so the unit ends the child and the result line says why
    k = _mit_unit(["sleep", "30"], zeitlimit_s=2, haengt_s=999, eigene_frist_s=999)
    t = time.monotonic()
    e = k.warte(threading.Event())
    assert (e.status, e.grund) == ("fehler", "zeitlimit") and time.monotonic() - t < 8


@MIT_UNIT
def test_unit_hang_by_cpu_stat_of_the_cgroup(scheibe):
    e = _mit_unit(["sleep", "30"], haengt_s=1.5).warte(threading.Event())
    assert (e.status, e.grund) == ("fehler", "haengt")


@MIT_UNIT
def test_unit_busy_child_is_no_hang_and_cpu_time_grows(scheibe):
    code = "import time\nt = time.time()\nwhile time.time() - t < 3:\n    sum(range(10000))\n"
    k = _mit_unit(_py(code), haengt_s=1.5)
    assert _warte_bis(lambda: (k.cpu_s() or 0) > 0.2, 5)
    assert k.warte(threading.Event()).status == "ok"


@MIT_UNIT
def test_unit_stop_event_leaves_no_process_and_no_unit_behind(scheibe):
    m = _marke()
    code = f"import subprocess, time\nsubprocess.Popen(['sleep', '60', '{m}'])\ntime.sleep(60)  # {m}\n"
    stop = threading.Event()
    k = _mit_unit(_py(code))
    assert _warte_bis(lambda: len(_prozesse(m)) >= 2, 5)
    stop.set()
    t = time.monotonic()
    e = k.warte(stop)
    assert (e.status, e.grund) == ("abgebrochen", "abgebrochen") and time.monotonic() - t < 5
    assert _warte_bis(lambda: not _prozesse(m), 3) and not _aktiv(k.einheit)


@MIT_UNIT
def test_stoppe_scheibe_stops_every_child(scheibe):
    ks = [_mit_unit(["sleep", "30"]) for _ in range(3)]
    assert _warte_bis(lambda: all(_aktiv(k.einheit) for k in ks), 5)
    kind.stoppe_scheibe(INST)
    assert _warte_bis(lambda: not any(_aktiv(k.einheit) for k in ks), 6)
    for k in ks:
        assert k.warte(threading.Event()).status == "abgebrochen"   # "terminated by SIGTERM from outside"


@MIT_UNIT
def test_systemd_run_refusing_to_start_is_a_failed_result(scheibe):
    e = _mit_unit(["sleep", "1"], laeufer="cypherdj-vorbereitung-gibtesnicht-kt").warte(threading.Event())
    assert e.status == "fehler" and e.grund.startswith("start")


RUNNER = '''
import sys, time
sys.path.insert(0, {djk!r})
from vorbereitung import kind
einheit, ausgabe, bindung, frist = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4])
k = kind.starte(["sleep", "120"], 128, frist, None, instanz={inst!r}, laeufer=(einheit if bindung == "ja" else None), modus="einheit")
open(ausgabe, "w").write(k.einheit)
k.warte(None)
'''


def _starte_laeufer(tmp_path, bindung: str, frist: int):
    skript = tmp_path / "runner.py"
    skript.write_text(RUNNER.format(djk=str(DJK), inst=INST))
    ausgabe = tmp_path / "kind.txt"
    name = unit.laeufer_einheit("jetzt", INST)
    a = unit.laeufer_argumente("jetzt", [PY, str(skript), name + ".service", str(ausgabe), bindung, str(frist)], instanz=INST)
    r = subprocess.run(a, capture_output=True, text=True)
    assert r.returncode == 0, r.stderr
    assert _warte_bis(ausgabe.exists, 8)
    k = ausgabe.read_text()
    assert _warte_bis(lambda: _aktiv(k), 5)
    return name, k


def _laeufer_pid(name: str) -> int:
    return int(subprocess.run(["systemctl", "--user", "show", "-p", "MainPID", "--value", name + ".service"], capture_output=True, text=True).stdout)


@MIT_UNIT
def test_stopping_the_runner_unit_takes_its_child_along(scheibe, tmp_path):
    name, k = _starte_laeufer(tmp_path, "ja", 600)
    assert f"/{unit.scheibe(INST)}/" in _cgroup(k) and f"/{unit.scheibe(INST)}/" in _cgroup(name)   # runner and child share the slice
    subprocess.run(["systemctl", "--user", "stop", name + ".service"], check=True)
    assert _warte_bis(lambda: not _aktiv(k), 6)


@MIT_UNIT
def test_kill_nine_of_the_runner_leaves_no_child_bound_by_bindsto(scheibe, tmp_path):
    name, k = _starte_laeufer(tmp_path, "ja", 600)
    os.kill(_laeufer_pid(name), signal.SIGKILL)
    assert _warte_bis(lambda: not _aktiv(k), 8), "child survived the kill of its runner"
    assert not _aktiv(name)


@MIT_UNIT
def test_runtime_max_sec_ends_a_child_whose_runner_is_gone(scheibe, tmp_path):
    name, k = _starte_laeufer(tmp_path, "nein", 4)   # no BindsTo: the time limit carried by the unit is the only backstop
    os.kill(_laeufer_pid(name), signal.SIGKILL)
    time.sleep(1.0)
    assert _aktiv(k), "without BindsTo the child must outlive its runner until RuntimeMaxSec"
    assert _warte_bis(lambda: not _aktiv(k), 8), "RuntimeMaxSec did not end the orphan"
