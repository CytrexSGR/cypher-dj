"""The CI checkouts are shallow; djk/tools/ci/fetch_test_history.sh fetches the old commits that tests compare against, in every job that runs the gate."""
import os
import re
import subprocess
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[3]
SCRIPT = REPO / "djk/tools/ci/fetch_test_history.sh"
MODULAR = REPO / "djk/instruments/modular_dsp"


def _ref(module, name):
    return re.search(rf'^{name} = "([0-9a-f]+)\^?"', (MODULAR / module).read_text(), re.M).group(1)


# what the tests read: the graphs before the Drift knob (and of that commit) and before the two family patches
REFS = {"drift": lambda: _ref("measure_null.py", "DRIFT_VOR"), "drift parent": lambda: _ref("measure_null.py", "DRIFT_VOR") + "^",
        "mono patch": lambda: _ref("patch_familie.py", "GRAPH_VOR_PATCH"),
        "neuro patch": lambda: _ref("tests/test_patch_familie.py", "GRAPH_NEURO_VOR_PATCH")}


def _git(cwd, *args):
    return subprocess.run(["git", "-C", str(cwd), *args], capture_output=True, text=True)


def test_every_gate_job_of_the_workflow_fetches_the_test_history():
    ci = sorted(REPO.glob(".*/workflows/ci.yml"))
    if not ci:
        pytest.skip("no CI workflow in this tree (public export)")
    text = ci[0].read_text()
    jobs = dict(zip(*[iter(re.split(r"^  (quick|full|slow|full-run):\n", text, flags=re.M)[1:])] * 2))
    for job in ("quick", "full", "full-run"):
        assert "djk/tools/ci/fetch_test_history.sh" in jobs[job], job


def test_a_depth_one_checkout_has_every_old_commit_after_the_script(tmp_path):
    if _git(REPO, "cat-file", "-e", REFS["drift parent"]() + "^{commit}").returncode:
        pytest.skip("the source tree has no history (public export)")
    klon = tmp_path / "klon"
    subprocess.run(["git", "clone", "-q", "--depth", "1", "--no-checkout", f"file://{REPO}", str(klon)], check=True)
    assert _git(klon, "cat-file", "-e", REFS["mono patch"]() + "^{commit}").returncode, "the clone is not shallow"
    for _ in range(2):   # the runner keeps its work folder: a second call finds everything there
        r = subprocess.run(["bash", str(SCRIPT)], cwd=klon, capture_output=True, text=True, env={**os.environ, "CI_GIT_AUTH": ""})
        assert r.returncode == 0, r.stderr
    for name, ref in REFS.items():
        assert _git(klon, "cat-file", "-e", ref() + "^{tree}").returncode == 0, name
