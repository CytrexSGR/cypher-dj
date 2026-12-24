"""The pre-push hook (.githooks/pre-push): its third step runs the one-source fence and refuses the push when the fence fails."""
import os
import shutil
import subprocess
from pathlib import Path

HOOK = Path(__file__).resolve().parents[3] / ".githooks" / "pre-push"
STUB_CHECK = """import os, sys
open(os.environ["STUB_LOG"], "a").write(" ".join(sys.argv[1:]) + "\\n")
sys.exit(int(os.environ.get("STUB_RC", "0")))
"""


def stub_repo(tmp_path):
    """A git repo with the real hook and stubs for the export sieve, the pins script and the fence."""
    subprocess.run(["git", "init", "-q", str(tmp_path)], check=True)
    (tmp_path / ".githooks").mkdir()
    shutil.copy(HOOK, tmp_path / ".githooks" / "pre-push")
    for rel in ("djk/tools/ci/sieb.sh", "djk/tools/pins_follow_up.sh"):
        p = tmp_path / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text("exit 0\n")
    (tmp_path / "djk/tools/one_source_check.py").write_text(STUB_CHECK)
    return tmp_path


def push(repo, stdin, rc):
    env = dict(os.environ, STUB_LOG=str(repo / "log.txt"), STUB_RC=str(rc))
    return subprocess.run(["bash", str(repo / ".githooks" / "pre-push"), "origin", "x"], cwd=repo, input=stdin, capture_output=True,
                          text=True, env=env)


BRANCH = "refs/heads/woche/x 1111111111111111111111111111111111111111 refs/heads/woche/x 2222222222222222222222222222222222222222\n"


def test_a_branch_push_runs_the_fence_with_the_repo_root(tmp_path):
    repo = stub_repo(tmp_path)
    r = push(repo, BRANCH, 0)
    assert r.returncode == 0, r.stderr
    assert "pre-push: one-source fence" in r.stderr
    root = subprocess.run(["git", "rev-parse", "--show-toplevel"], cwd=repo, capture_output=True, text=True).stdout.strip()
    assert (repo / "log.txt").read_text() == f"--root {root}\n"


def test_a_failing_fence_refuses_the_push(tmp_path):
    repo = stub_repo(tmp_path)
    r = push(repo, BRANCH, 1)
    assert r.returncode == 1
    assert "pre-push: refused, a count site next to an entity word is new or gone" in r.stderr


def test_every_failing_check_is_reported_with_its_output(tmp_path):
    repo = stub_repo(tmp_path)
    (repo / "djk/tools/ci/sieb.sh").write_text("echo a-finding; exit 1\n")
    (repo / "djk/tools/pins_follow_up.sh").write_text("echo a-drift; exit 1\n")
    r = push(repo, BRANCH, 0)
    assert r.returncode == 1
    for text in ("a-finding", "pre-push: refused, fix the findings above", "a-drift", "pre-push: refused, run djk/tools/pins_follow_up.sh"):
        assert text in r.stderr


def test_a_delete_only_push_runs_nothing(tmp_path):
    repo = stub_repo(tmp_path)
    r = push(repo, "(delete) 0000000000000000000000000000000000000000 refs/heads/woche/x 2222222222222222222222222222222222222222\n", 1)
    assert r.returncode == 0 and not (repo / "log.txt").exists()
