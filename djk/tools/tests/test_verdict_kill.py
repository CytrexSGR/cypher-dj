"""Tests for djk/tools/ci/paket/verdict_kill.py: the verdict of the kill stage from the guest log of the package VM."""
import importlib.util
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
PATH = os.path.join(HERE, "..", "ci", "paket", "verdict_kill.py")
spec = importlib.util.spec_from_file_location("verdict_kill", PATH)
vk = importlib.util.module_from_spec(spec)
spec.loader.exec_module(vk)

GOOD = [
    "KILL page server unit=oberflaeche ready=yes ready_s=1.69 lost=no",
    "KILL leitstand unit=leitstand ready=yes ready_s=0.91 lost=no",
    "KILL core unit=kern ready=yes ready_s=0.44 lost=no",
    "KILL instrument host unit=wirt-arr1 ready=yes ready_s=2.5 lost=no",
]


def guest_log(tmp_path, kill_lines=(), result=None, extra=()):
    """Write a guest.log made of noise, K kill_line entries, an optional KILL RESULT line and extra raw lines."""
    lines = ["== provisioning", "K install_rc=0", "some apt noise"]
    lines += [f"K kill_line={l}" for l in kill_lines]
    if result is not None:
        lines.append(f"K kill_line={result}")
    lines += list(extra)
    (tmp_path / "guest.log").write_text("\n".join(lines) + "\n")
    return str(tmp_path)


def run_cli(res):
    p = subprocess.run([sys.executable, "-I", PATH, res], capture_output=True, text=True)
    return p.returncode, p.stdout.splitlines()


def test_four_good_lines_and_kill_result_pass(tmp_path):
    res = guest_log(tmp_path, GOOD, "KILL RESULT PASS")
    code, out = run_cli(res)
    assert code == 0
    assert out == GOOD + ["KILL RESULT PASS", "RESULT PASS"]


def test_lost_change_fails(tmp_path):
    bad = GOOD[:2] + ["KILL core unit=kern ready=yes ready_s=0.44 lost=yes"] + GOOD[3:]
    res = guest_log(tmp_path, bad, "KILL RESULT FAIL a change was lost")
    code, out = run_cli(res)
    assert code == 1
    assert out[-1] == "RESULT FAIL KILL core unit=kern ready=yes ready_s=0.44 lost=yes"


def test_unit_not_back_fails(tmp_path):
    bad = GOOD[:3] + ["KILL instrument host unit=wirt-arr1 ready=no ready_s=30.0 lost=no"]
    code, out = run_cli(guest_log(tmp_path, bad, "KILL RESULT FAIL unit did not come back"))
    assert code == 1
    assert out[-1].startswith("RESULT FAIL KILL instrument host unit=wirt-arr1 ready=no")


def test_unknown_loss_is_not_a_pass(tmp_path):
    bad = GOOD[:3] + ["KILL instrument host unit=wirt-arr1 ready=yes ready_s=2.5 lost=unknown"]
    code, out = run_cli(guest_log(tmp_path, bad, "KILL RESULT FAIL x"))
    assert code == 1
    assert out[-1].startswith("RESULT FAIL ")


def test_kill_result_fail_text_when_all_lines_look_fine(tmp_path):
    code, out = run_cli(guest_log(tmp_path, GOOD, "KILL RESULT FAIL a finding was reported"))
    assert code == 1
    assert out[-1] == "RESULT FAIL a finding was reported"


def test_pass_result_with_a_bad_line_still_fails(tmp_path):
    bad = GOOD[:1] + ["KILL leitstand unit=leitstand ready=yes ready_s=0.9 lost=yes"] + GOOD[2:]
    code, out = run_cli(guest_log(tmp_path, bad, "KILL RESULT PASS"))
    assert code == 1
    assert out[-1].startswith("RESULT FAIL KILL leitstand")


def test_setup_problem_without_kill_lines(tmp_path):
    res = guest_log(tmp_path, extra=["K setup_problem=missing /opt/cypher-dj/djk/start/djk-instrumente"])
    code, out = run_cli(res)
    assert code == 2
    assert out == ["RESULT SETUP missing /opt/cypher-dj/djk/start/djk-instrumente"]


def test_setup_problem_wins_over_kill_lines(tmp_path):
    res = guest_log(tmp_path, GOOD, "KILL RESULT PASS", extra=["K setup_problem=instance a did not come up"])
    code, out = run_cli(res)
    assert code == 2
    assert out[-1] == "RESULT SETUP instance a did not come up"


def test_three_kill_lines_and_no_result_line_is_setup_never_pass(tmp_path):
    code, out = run_cli(guest_log(tmp_path, GOOD[:3]))
    assert code == 2
    assert out[-1] == "RESULT SETUP guest ended early"
    assert "RESULT PASS" not in out


def test_three_kill_lines_with_a_pass_result_is_setup_never_pass(tmp_path):
    code, out = run_cli(guest_log(tmp_path, GOOD[:3], "KILL RESULT PASS"))
    assert code == 2
    assert out[-1] == "RESULT SETUP guest ended early"


def test_four_pass_looking_lines_without_result_line_is_setup(tmp_path):
    code, out = run_cli(guest_log(tmp_path, GOOD))
    assert code == 2
    assert out[-1] == "RESULT SETUP guest ended early"


def test_more_than_four_kill_lines_cannot_pass(tmp_path):
    code, out = run_cli(guest_log(tmp_path, GOOD + [GOOD[0]], "KILL RESULT PASS"))
    assert code == 1
    assert out[-1].startswith("RESULT FAIL ")


def test_missing_guest_log_is_setup(tmp_path):
    code, out = run_cli(str(tmp_path))
    assert code == 2
    assert out[-1] == "RESULT SETUP no guest log"


def test_judge_is_pure():
    code, out = vk.judge([f"K kill_line={l}" for l in GOOD] + ["K kill_line=KILL RESULT PASS"])
    assert (code, out[-1]) == (0, "RESULT PASS")
