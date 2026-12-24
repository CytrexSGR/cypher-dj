"""superseded.sh: is a commit still the head of its branch on origin."""
import os
import subprocess
from pathlib import Path

import pytest

TOOLS = Path(__file__).resolve().parents[1]
SCRIPT = TOOLS / "ci" / "superseded.sh"
REF = "refs/heads/topic"


def git(cwd, *args):
    return subprocess.run(
        ["git", "-c", "user.name=t", "-c", "user.email=t@t", *args],
        cwd=cwd, check=True, capture_output=True, text=True,
    ).stdout.strip()


def commit(work, message):
    git(work, "commit", "-q", "--allow-empty", "-m", message)
    return git(work, "rev-parse", "HEAD")


@pytest.fixture
def repo(tmp_path):
    """A bare origin, a clone with one commit pushed to refs/heads/topic."""
    origin = tmp_path / "origin.git"
    work = tmp_path / "work"
    git(tmp_path, "init", "-q", "--bare", str(origin))
    git(tmp_path, "clone", "-q", str(origin), str(work))
    first = commit(work, "first")
    git(work, "push", "-q", "origin", f"HEAD:{REF}")
    return tmp_path, work, first


def run(work, tmp_path, *args, extra_env=None):
    env = dict(os.environ, GIT_CONFIG_NOSYSTEM="1", HOME=str(tmp_path))
    env.update(extra_env or {})
    return subprocess.run(
        ["bash", str(SCRIPT), *args], cwd=work, capture_output=True, text=True, env=env
    )


def test_the_head_is_not_superseded(repo):
    tmp_path, work, first = repo
    r = run(work, tmp_path, REF, first)
    assert (r.returncode, r.stdout) == (1, "")


def test_a_newer_push_supersedes(repo):
    tmp_path, work, first = repo
    second = commit(work, "second")
    git(work, "push", "-q", "origin", f"HEAD:{REF}")
    r = run(work, tmp_path, REF, first)
    assert (r.returncode, r.stdout) == (0, f"superseded by {second}\n")


def test_a_force_push_supersedes(repo):
    tmp_path, work, first = repo
    git(work, "checkout", "-q", "--orphan", "other")
    other = commit(work, "other")
    git(work, "push", "-q", "-f", "origin", f"HEAD:{REF}")
    r = run(work, tmp_path, REF, first)
    assert (r.returncode, r.stdout) == (0, f"superseded by {other}\n")


def test_a_deleted_branch_runs_normally(repo):
    tmp_path, work, first = repo
    git(work, "push", "-q", "origin", "--delete", "topic")
    r = run(work, tmp_path, REF, first)
    assert (r.returncode, r.stdout) == (1, "")


def test_an_unreachable_origin_runs_normally(repo):
    tmp_path, work, first = repo
    git(work, "remote", "set-url", "origin", str(tmp_path / "missing.git"))
    r = run(work, tmp_path, REF, first)
    assert (r.returncode, r.stdout) == (1, "")
    assert "run normally" in r.stderr


def test_a_longer_ref_with_the_same_tail_is_not_the_branch(repo):
    tmp_path, work, first = repo
    commit(work, "second")
    git(work, "push", "-q", "origin", "HEAD:refs/heads/x/topic")
    # refs/heads/topic still points at the first commit; only the longer ref moved on
    r = run(work, tmp_path, REF, first)
    assert (r.returncode, r.stdout) == (1, "")


def test_the_auth_pair_is_passed_to_git(repo):
    tmp_path, work, first = repo
    r = run(work, tmp_path, REF, first, extra_env={"CI_GIT_AUTH": "http.extraheader=X-Probe: 1"})
    assert (r.returncode, r.stdout) == (1, "")


def test_bad_arguments_are_a_usage_error(repo):
    tmp_path, work, _ = repo
    for args in [(), ("topic", "a" * 40), (REF, "xyz")]:
        r = run(work, tmp_path, *args)
        assert r.returncode == 2, args
        assert "usage" in r.stderr, args
