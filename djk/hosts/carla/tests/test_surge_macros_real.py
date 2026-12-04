"""One dock 5b task 5: does the Surge XT LV2 hold its eight macros as host parameters, and does the host drive them?
Needs Surge XT (LV2, ~/.local/lib/cypherdj/lv2) and pw-jack. The probe runs a private Carla engine (dummy driver, no JACK client);
the host test starts one private instrument_host.py with its own JACK client name (unconnected) and terminates it at the end."""
import json
import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from host_control import sende  # noqa: E402

WIRT = Path(__file__).resolve().parent.parent / "instrument_host.py"
BEREICHE = Path(__file__).resolve().parent.parent / "surge_bereiche.json"
LV2_PFAD = Path.home() / ".local/lib/cypherdj/lv2"
SURGE = "https://surge-synthesizer.github.io/lv2/surge-xt"
pytestmark = [pytest.mark.skipif(not (LV2_PFAD / "Surge XT.lv2").is_dir(), reason="Surge XT LV2 not installed"),
              pytest.mark.skipif(shutil.which("pw-jack") is None, reason="needs pw-jack")]
MAKRO = re.compile(r"macro|^M[1-8]\b", re.I)


def surge_parameter():
    """[(index, name, min, max)] of the Surge LV2 in a private Carla engine."""
    sys.path.insert(0, "/usr/share/carla")
    from carla_backend import (BINARY_NATIVE, PLUGIN_LV2, CarlaHostDLL, ENGINE_OPTION_OSC_ENABLED, ENGINE_OPTION_PATH_BINARIES,
                               ENGINE_OPTION_PATH_RESOURCES, ENGINE_OPTION_PLUGIN_PATH, ENGINE_OPTION_PROCESS_MODE,
                               ENGINE_PROCESS_MODE_CONTINUOUS_RACK)
    host = CarlaHostDLL("/usr/lib/carla/libcarla_standalone2.so", False)
    host.set_engine_option(ENGINE_OPTION_PATH_BINARIES, 0, "/usr/lib/carla")
    host.set_engine_option(ENGINE_OPTION_PATH_RESOURCES, 0, "/usr/share/carla/resources")
    host.set_engine_option(ENGINE_OPTION_PROCESS_MODE, ENGINE_PROCESS_MODE_CONTINUOUS_RACK, "")
    host.set_engine_option(ENGINE_OPTION_OSC_ENABLED, 0, "")
    host.set_engine_option(ENGINE_OPTION_PLUGIN_PATH, PLUGIN_LV2, str(LV2_PFAD))
    assert host.engine_init("Dummy", "t5-makro-probe")
    try:
        assert host.add_plugin(BINARY_NATIVE, PLUGIN_LV2, "", "", SURGE, 0, None, 0), host.get_last_error()
        out = []
        for i in range(host.get_parameter_count(0)):
            r = host.get_parameter_ranges(0, i)
            out.append((i, host.get_parameter_info(0, i)["name"], r["min"], r["max"]))
        return out
    finally:
        host.engine_close()


def test_surge_has_eight_continuous_macros_as_host_parameters():
    par = surge_parameter()
    erste = par[:3]
    treffer = [p for p in par if MAKRO.search(p[1])]
    assert len(treffer) == 8 and all((p[3] - p[2]) > 0 for p in treffer), \
        f"indices 0-2: {erste}; names with 'acro': {[p for p in par if 'acro' in p[1]]}; matches: {treffer}"
    assert [p[0] for p in treffer] == list(range(treffer[0][0], treffer[0][0] + 8)), treffer


def test_macro_entries_of_the_table_match_the_host():
    tab = json.loads(BEREICHE.read_text())["parameter"]
    par = {p[0]: p for p in surge_parameter()}
    for n in range(1, 9):
        e = tab[f"makro_{n}"]
        assert par[e["index"]][1].startswith(f"M{n}"), (n, e, par[e["index"]])
        assert e["carla"] == par[e["index"]][1] and e["punkte"] == [0, 0.25, 0.5, 0.75, 1] and e["index"] == 759 + n


@pytest.fixture
def wirt(tmp_path):
    status, sock = tmp_path / "w.json", str(tmp_path / "w.sock")
    p = subprocess.Popen(["pw-jack", sys.executable, str(WIRT), "--name", "t5-makro", "--lv2", SURGE, "--sock", sock,
                          "--status", str(status)], stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    for _ in range(120):
        if status.exists() and json.loads(status.read_text()).get("bereit"):
            break
        assert p.poll() is None, p.stdout.read().decode()[-800:]
        time.sleep(0.25)
    yield sock
    if p.poll() is None:
        p.terminate()
    try:
        p.wait(10)
    except subprocess.TimeoutExpired:
        p.kill()
        p.wait()


def test_host_drives_makro_1(wirt):
    r = sende(wirt, {"befehl": "fahre", "name": "makro_1", "bis": 1, "dauer": 0, "von": 0})
    assert r["ok"], r
    time.sleep(0.3)
    assert sende(wirt, {"befehl": "ist", "namen": ["makro_1"]})["werte"]["makro_1"] == pytest.approx(1.0, abs=0.01)


def test_fahre_without_von_and_first_ist_of_a_macro(wirt):
    """The adapter of the card sends no `von` and reads `ist` before any drive: both need the macro value from the patch state."""
    first = sende(wirt, {"befehl": "ist", "namen": ["makro_2"]})
    assert first["ok"] and first["werte"]["makro_2"] == pytest.approx(0.0, abs=0.01), first
    r = sende(wirt, {"befehl": "fahre", "name": "makro_3", "bis": 0.5, "dauer": 0})
    assert r["ok"], r
