"""The pins script runs the sidechain key rule generator in both modes.

The script is copied into a stub tree where every generator and every node call is a stub, so only the wiring of the key rule block is tested."""
import json
import os
import re
import socket
import subprocess
import sys
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[1] / "pins_follow_up.sh"

STUB_OK = "import sys\nsys.exit(0)\n"
STUB_KEYS = (
    "import json, os, sys\n"
    "with open(os.environ['STUB_LOG'], 'a') as f:\n"
    "    f.write(json.dumps(sys.argv[1:]) + '\\n')\n"
    "sys.exit(int(os.environ['STUB_RC']))\n"
)


STUB_PULT = (
    "import json, os, sys\n"
    "with open(os.environ['STUB_PULT_LOG'], 'a') as f:\n"
    "    f.write(json.dumps(sys.argv[1:]) + '\\n')\n"
    "sys.exit(int(os.environ['STUB_PULT_RC']))\n"
)


def write(path, text, mode=0o644):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text)
    path.chmod(mode)


@pytest.fixture
def stub_tree(tmp_path):
    tree = tmp_path / "tree"
    tree.mkdir()
    subprocess.run(["git", "init", "-q"], cwd=tree, check=True)
    text = SCRIPT.read_text()
    write(tree / "djk/tools/pins_follow_up.sh", text, 0o755)
    (tree / "djk/ui/tests").mkdir(parents=True)
    # one stub per python file the script passes to "$PY", so a block another strand adds does not break the fixture
    for rel in set(re.findall(r'"\$PY" (djk/[\w./-]+\.py)', text)):
        write(tree / rel, STUB_OK)
    write(tree / "djk/contract/generate_key.py", STUB_KEYS)
    for rel in set(re.findall(r'\bnode (djk/[\w./-]+\.mjs)', text)):
        write(tree / rel, "")
    write(tree / "bin/node", "#!/bin/sh\nexit 0\n", 0o755)
    (tree / "home").mkdir()
    log = tmp_path / "stub.log"
    return tree, log


def run_pins(stub_tree, rc, *args, extra_env=None):
    tree, log = stub_tree
    env = dict(os.environ)
    env.update({
        "PATH": str(tree / "bin") + os.pathsep + os.environ["PATH"],
        "HOME": str(tree / "home"),
        "CYPHERDJ_PYTHON": sys.executable,
        "CYPHERDJ_PINS_OHNE_BROWSER": "1",
        "CYPHERDJ_TEST_INSTANZ": "h",
        "STUB_LOG": str(log),
        "STUB_RC": str(rc),
    })
    if extra_env:
        env.update(extra_env)
    proc = subprocess.run(["bash", "djk/tools/pins_follow_up.sh", *args], cwd=tree, env=env, timeout=60, capture_output=True, text=True)
    calls = [json.loads(line) for line in log.read_text().splitlines()] if log.exists() else []
    return proc, calls


def test_check_mode_reports_stale_key_rules(stub_tree):
    proc, calls = run_pins(stub_tree, 1, "--pruefen")
    assert proc.returncode == 1, proc.stdout + proc.stderr
    assert "DRIFT  files generated from schluessel_regeln.json" in proc.stdout
    assert "files generated from docs/interfaces/schluessel_regeln.json" in proc.stdout
    assert calls == [["--pruefe"]]


def test_check_mode_passes_with_current_key_rules(stub_tree):
    proc, calls = run_pins(stub_tree, 0, "--pruefen")
    assert proc.returncode == 0, proc.stdout + proc.stderr
    assert "ok     files generated from schluessel_regeln.json" in proc.stdout
    assert "pins: no drift" in proc.stdout
    assert calls == [["--pruefe"]]


def test_write_mode_regenerates_key_rules(stub_tree):
    proc, calls = run_pins(stub_tree, 0)
    assert proc.returncode == 0, proc.stdout + proc.stderr
    assert calls == [[]]


def run_pins_pult(stub_tree, pult_rc, *args):
    """Run the script with a logging stub for generate_pult.py; returns the process and the argument lists the stub saw."""
    tree, _ = stub_tree
    pult_log = tree.parent / "stub_pult.log"
    write(tree / "djk/contract/generate_pult.py", STUB_PULT)
    proc, _ = run_pins(stub_tree, 0, *args, extra_env={"STUB_PULT_LOG": str(pult_log), "STUB_PULT_RC": str(pult_rc)})
    calls = [json.loads(line) for line in pult_log.read_text().splitlines()] if pult_log.exists() else []
    return proc, calls


def test_check_mode_reports_stale_pult_files(stub_tree):
    proc, calls = run_pins_pult(stub_tree, 1, "--pruefen")
    assert proc.returncode == 1, proc.stdout + proc.stderr
    assert "DRIFT  files generated from pult.json" in proc.stdout
    assert "files generated from djk/contract/pult.json" in proc.stdout
    assert calls == [["--pruefen"]]


def test_check_mode_passes_with_current_pult_files(stub_tree):
    proc, calls = run_pins_pult(stub_tree, 0, "--pruefen")
    assert proc.returncode == 0, proc.stdout + proc.stderr
    assert "ok     files generated from pult.json" in proc.stdout
    assert "pins: no drift" in proc.stdout
    assert calls == [["--pruefen"]]


def test_invalid_pult_source_fails_not_drift(stub_tree):
    proc, calls = run_pins_pult(stub_tree, 2, "--pruefen")
    assert proc.returncode == 1, proc.stdout + proc.stderr
    assert "FAILED djk/contract/generate_pult.py --pruefen" in proc.stdout
    assert "DRIFT  files generated from pult.json" not in proc.stdout
    assert calls == [["--pruefen"]]


def test_write_mode_regenerates_pult_files(stub_tree):
    proc, calls = run_pins_pult(stub_tree, 0)
    assert "FAILED djk/contract/generate_pult.py" not in proc.stdout, proc.stdout + proc.stderr
    assert calls == [[]]


@pytest.mark.parametrize("rc, code, line", [
    (0, 0, "ok     graph suitability"),
    (1, 1, "DRIFT  graph suitability"),                       # kategorien.json stale: genre_cards.py --pruefen alone stays green over it
    (2, 1, "FAILED djk/tools/eignung_build.py --pruefen"),
])
def test_check_mode_checks_the_graph_suitability(stub_tree, rc, code, line):
    tree, _ = stub_tree
    write(tree / "djk/tools/eignung_build.py", f"import sys\nsys.exit({rc} if '--pruefen' in sys.argv else 0)\n")
    proc, _ = run_pins(stub_tree, 0, "--pruefen")
    assert proc.returncode == code, proc.stdout + proc.stderr
    assert line in proc.stdout, proc.stdout


def test_a_letter_whose_page_port_is_bound_is_not_taken():
    """A running test studio holds the page port of its letter without the lock file; the check then waited 70 s for the port and refused the push."""
    block = re.search(r"^page_port_free\(\).*?^fi$", SCRIPT.read_text(), re.S | re.M).group(0)
    env = {**{k: v for k, v in os.environ.items() if k != "CYPHERDJ_TEST_INSTANZ"}, "PY": sys.executable}

    def pick():
        return subprocess.run(["bash", "-c", block + '\necho "$CYPHERDJ_TEST_INSTANZ"'], env=env, capture_output=True, text=True, check=True).stdout.strip()

    first = pick()
    assert first in list("mlkjhfdcba")
    with socket.socket() as s:
        s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        s.bind(("127.0.0.1", 47300 + 1000 * (ord(first) - 96)))
        s.listen(1)
        assert pick() != first
