"""latency.py against recorded pw-dump shapes written here. No PipeWire, no device is touched."""
import json
import subprocess
import sys
from pathlib import Path

HIER = Path(__file__).resolve().parent
LATENZ = HIER.parent / "latency.py"
PORT = "cypherdj-kern:master_L"


def port(alias, latency=None, object_path=None):
    props = {"port.alias": alias}
    if object_path:
        props["object.path"] = object_path
    params = {} if latency is None else {"Latency": latency}
    return {"type": "PipeWire:Interface:Port", "info": {"props": props, "params": params}}


def eintrag(richtung, quantum, rate, ns):
    return {"direction": richtung, "minQuantum": 0.0, "maxQuantum": quantum, "minRate": 0, "maxRate": rate,
            "minNs": 0, "maxNs": ns}


def lauf(tmp_path, daten, *args, roh=None):
    datei = tmp_path / "dump.json"
    datei.write_text(roh if roh is not None else json.dumps(daten))
    return subprocess.run([sys.executable, str(LATENZ), *args, "--dump", str(datei)], capture_output=True, text=True, timeout=10)


def test_input_entry_gives_microseconds(tmp_path):
    daten = [port(PORT, [eintrag("Input", 1.0, 128, 2000000)])]
    r = lauf(tmp_path, daten, PORT, "--quantum", "256")
    assert r.returncode == 0, r.stderr
    assert r.stdout.strip() == "10000"   # (1.0 * 256 + 128) / 48000 * 1e6 + 2000000 / 1000


def test_default_quantum_is_256(tmp_path):
    daten = [port(PORT, [eintrag("Input", 1.0, 128, 2000000)])]
    assert lauf(tmp_path, daten, PORT).stdout.strip() == "10000"


def test_output_entry_is_ignored(tmp_path):
    daten = [port(PORT, [eintrag("Output", 1.0, 128, 9000000), eintrag("Input", 0.0, 0, 3000000)])]
    r = lauf(tmp_path, daten, PORT)
    assert r.returncode == 0 and r.stdout.strip() == "3000"


def test_object_path_fallback(tmp_path):
    daten = [port("something else", [eintrag("Input", 0.0, 0, 1000000)], object_path=PORT)]
    assert lauf(tmp_path, daten, PORT).stdout.strip() == "1000"


def test_missing_port_prints_zero_exit_3(tmp_path):
    r = lauf(tmp_path, [port("other:port", [eintrag("Input", 1.0, 0, 1)])], PORT)
    assert r.returncode == 3 and r.stdout.strip() == "0"


def test_no_latency_param_prints_zero_exit_3(tmp_path):
    r = lauf(tmp_path, [port(PORT)], PORT)
    assert r.returncode == 3 and r.stdout.strip() == "0"


def test_only_output_entry_prints_zero_exit_3(tmp_path):
    r = lauf(tmp_path, [port(PORT, [eintrag("Output", 1.0, 0, 5)])], PORT)
    assert r.returncode == 3 and r.stdout.strip() == "0"


def test_not_json_exits_2(tmp_path):
    r = lauf(tmp_path, None, PORT, roh="this is not json")
    assert r.returncode == 2 and r.stdout.strip() == ""
