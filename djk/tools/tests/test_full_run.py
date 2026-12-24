"""The workstation command djk/tools/ci/full_run.sh (start, status, show, probe) against stub curl and ssh."""
import importlib.util
import json
import os
import subprocess
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[2]
SCRIPT = HERE.parent / "ci" / "full_run.sh"
REPORT = HERE.parent / "ci" / "full_run_report.py"

SHA_A = "a" * 40
SHA_B = "b" * 40
TOKEN = "s3cr3t-token-value"
STAGES = ["pins", "sieve", "gate", "quiet", "slow"]

CURL_STUB = r'''#!/usr/bin/env python3
import json, sys
from pathlib import Path
TMP = Path(__NAME_TMP__)
argv = sys.argv[1:]
stdin = sys.stdin.read()
url, method, body, i = "", "GET", "", 0
while i < len(argv):
    a = argv[i]
    if a in ("-X", "-m", "-w", "-H", "-d", "--config"):
        if a == "-X":
            method = argv[i + 1]
        if a == "-d":
            body = argv[i + 1]
            method = "POST"
        i += 2
        continue
    if a.startswith("http"):
        url = a
    i += 1
with open(TMP / "curl.log", "a") as f:
    f.write(json.dumps({"argv": argv, "stdin": stdin, "method": method, "url": url, "body": body}) + "\n")
if method == "POST":
    code = (TMP / "post-code").read_text().strip() if (TMP / "post-code").exists() else "204"
    sys.stdout.write("\n" + code)
else:
    counter = TMP / "get-count"
    k = int(counter.read_text()) + 1 if counter.exists() else 1
    counter.write_text(str(k))
    code = (TMP / "get-code").read_text().strip() if (TMP / "get-code").exists() else "200"
    if code != "200":
        sys.stdout.write('{"message":"nope"}\n' + code)
    else:
        files = sorted(TMP.glob("tasks-*.json"), key=lambda p: int(p.stem.split("-")[1]))
        pick = [p for p in files if int(p.stem.split("-")[1]) <= k]
        text = pick[-1].read_text() if pick else '{"total_count": 0, "workflow_runs": []}'
        sys.stdout.write(text + "\n200")
'''

SSH_STUB = r'''#!/usr/bin/env python3
import subprocess, sys
from pathlib import Path
TMP = Path(__NAME_TMP__)
rest = " ".join(sys.argv[2:])
data = sys.stdin.read()
with open(TMP / "ssh.log", "a") as f:
    f.write("CMD " + rest + "\n")
    f.write("STDIN " + data + "\nEND\n")
r = subprocess.run(["bash", "-c", rest], input=data, text=True)
sys.exit(r.returncode)
'''


def iso(offset_s=0):
    return (datetime.now(timezone.utc) + timedelta(seconds=offset_s)).strftime("%Y-%m-%dT%H:%M:%SZ")


def task(name, sha, status, created_at, run=7, event="workflow_dispatch"):
    return {
        "id": run * 10, "name": name, "head_branch": "main", "head_sha": sha, "run_number": run, "event": event,
        "display_title": name, "status": status, "workflow_id": "ci.yml", "url": f"http://forge.invalid/o/r/actions/runs/{run}",
        "created_at": created_at, "updated_at": created_at, "run_started_at": created_at,
    }


def marker(sha, run=7, red=False, stages_last=True):
    head = f"full-run {run} {sha} 2026-12-20T01:30:00Z {'RED' if red else 'GREEN'}"
    stage = [f"stage {s} {'red' if red and s == 'slow' else 'green'}" for s in STAGES]
    suites = [
        "suite gate core green passed=512 failed=0 skipped=1 seconds=377",
        "suite quiet core-ruhig green passed=9 failed=0 skipped=0 seconds=40",
        "suite slow core-langsam " + ("red" if red else "green") + " passed=3 failed=0 skipped=0 seconds=900",
        "missing instruments cargo not found",
    ]
    lines = [head] + suites + stage if stages_last else [head] + stage + suites
    return "\n".join(lines) + "\n"


class Env:
    def __init__(self, tmp):
        self.tmp = tmp
        self.store = tmp / "store"
        self.store.mkdir()
        self.conf = tmp / "ci.env"
        self.token = tmp / "token"
        self.token.write_text(f"TOKEN={TOKEN}\n")
        self.write_conf()
        for name, body in (("curl", CURL_STUB), ("ssh", SSH_STUB)):
            p = tmp / name
            p.write_text(body.replace("__NAME_TMP__", repr(str(tmp))))
            p.chmod(0o755)
        self.env = dict(
            os.environ,
            CYPHERDJ_CI_ENV=str(self.conf), FULL_RUN_CURL=str(tmp / "curl"), FULL_RUN_SSH=str(tmp / "ssh"),
            FULL_RUN_POLL_S="0", FULL_RUN_GIT_SHA=SHA_A,
        )

    def write_conf(self, drop=None):
        keys = {
            "CI_FORGE_API": "http://forge.invalid/api/v1/repos/o/r",
            "CI_FORGE_TOKEN_FILE": str(self.token),
            "CI_RUNNER_SSH": "u@runner.invalid",
            "CI_RUNNER_STORE": str(self.store),
        }
        keys.pop(drop, None)
        self.conf.write_text("# test config\n" + "".join(f"{k}={v}\n" for k, v in keys.items()))

    def tasks(self, k, tasks):
        (self.tmp / f"tasks-{k}.json").write_text(json.dumps({"total_count": len(tasks), "workflow_runs": tasks}))

    def put_marker(self, sha, text, mtime=None):
        p = self.store / sha
        p.write_text(text)
        if mtime:
            os.utime(p, (mtime, mtime))

    def run(self, *args, **extra):
        env = dict(self.env, **extra)
        return subprocess.run(["bash", str(SCRIPT), *args], capture_output=True, text=True, env=env, timeout=60)

    def curl_log(self):
        p = self.tmp / "curl.log"
        return [json.loads(x) for x in p.read_text().splitlines()] if p.exists() else []

    def posts(self):
        return [c for c in self.curl_log() if c["method"] == "POST"]


@pytest.fixture
def env(tmp_path):
    return Env(tmp_path)


def test_config_missing_key_exits_2_and_names_it(env):
    env.write_conf(drop="CI_RUNNER_SSH")
    r = env.run("start")
    assert r.returncode == 2
    assert "CI_RUNNER_SSH" in r.stderr and str(env.conf) in r.stderr
    assert env.curl_log() == []


def test_busy_runner_refuses_without_queue(env):
    now = iso()
    env.tasks(1, [task("quick", SHA_B, "running", now, run=5, event="push")])
    r = env.run("start")
    assert r.returncode == 5
    assert "quick" in r.stdout
    assert env.posts() == []
    # with --queue the dispatch goes ahead and the run is waited for
    env.tasks(2, [task("full-run", SHA_A, "success", iso())])
    env.put_marker(SHA_A, marker(SHA_A))
    r = env.run("start", "--queue")
    assert r.returncode == 0, r.stdout + r.stderr
    assert len(env.posts()) == 1


def test_dispatch_body_and_token_not_in_argv(env):
    env.tasks(1, [])
    env.tasks(2, [task("full-run", SHA_A, "waiting", iso())])
    r = env.run("start", "--no-wait")
    assert r.returncode == 0, r.stdout + r.stderr
    assert "dispatched full-run run 7 for " + "a" * 12 in r.stdout
    posts = env.posts()
    assert len(posts) == 1
    assert posts[0]["url"].endswith("/actions/workflows/ci.yml/dispatches")
    assert json.loads(posts[0]["body"]) == {"ref": "main"}
    log = env.curl_log()
    assert log
    for call in log:
        assert TOKEN not in " ".join(call["argv"])
        assert TOKEN in call["stdin"]
    assert TOKEN not in r.stdout and TOKEN not in r.stderr


def test_poll_ignores_older_and_other_tasks_then_prints_marker(env):
    env.tasks(1, [])
    env.tasks(2, [task("full-run", SHA_B, "success", iso(-86400), run=3), task("quick", SHA_A, "running", iso(), run=8, event="push")])
    env.tasks(3, [task("full-run", SHA_A, "running", iso())])
    env.tasks(4, [task("full-run", SHA_A, "success", iso())])
    env.put_marker(SHA_A, marker(SHA_A, stages_last=True))
    r = env.run("start")
    assert r.returncode == 0, r.stdout + r.stderr
    lines = r.stdout.splitlines()
    assert lines[0].startswith("full-run 7 " + SHA_A)
    assert [x.split()[1] for x in lines[1:6]] == STAGES and all(x.startswith("stage ") for x in lines[1:6])
    assert any(x.startswith("suite gate core ") for x in lines[6:])
    # the same with a red marker
    env.put_marker(SHA_A, marker(SHA_A, red=True))
    (env.tmp / "get-count").unlink()
    r = env.run("start")
    assert r.returncode == 1, r.stdout + r.stderr
    assert r.stdout.splitlines()[0].endswith("RED")


def test_main_moved_uses_the_task_sha(env):
    env.tasks(1, [])
    env.tasks(2, [task("full-run", SHA_B, "success", iso())])
    env.put_marker(SHA_B, marker(SHA_B))
    r = env.run("start")
    assert r.returncode == 0, r.stdout + r.stderr
    assert "main moved" in r.stdout and "b" * 12 in r.stdout
    assert r.stdout.splitlines()[-1] != ""
    assert "full-run 7 " + SHA_B in r.stdout


def test_run_without_marker_exits_3(env):
    env.tasks(1, [])
    env.tasks(2, [task("full-run", SHA_A, "failure", iso())])
    r = env.run("start")
    assert r.returncode == 3
    assert "no marker" in r.stdout and "http://forge.invalid/o/r/actions/runs/7" in r.stdout


def test_poll_timeout_exits_4(env):
    env.tasks(1, [])
    env.tasks(2, [task("full-run", SHA_A, "waiting", iso())])
    t0 = time.time()
    r = env.run("start", FULL_RUN_TIMEOUT_S="1", FULL_RUN_POLL_S="1")
    assert r.returncode == 4, r.stdout + r.stderr
    assert "timeout" in r.stdout
    assert time.time() - t0 < 30


def test_dispatch_refused_exits_6(env):
    env.tasks(1, [])
    (env.tmp / "post-code").write_text("404")
    r = env.run("start")
    assert r.returncode == 6
    assert "404" in r.stdout


def test_status_runs_last_on_the_runner(env):
    r = env.run("status")
    assert r.returncode == 0, r.stdout + r.stderr
    assert r.stdout.strip() == "last full run: none"
    log = (env.tmp / "ssh.log").read_text()
    assert "python3 - last --store" in log
    stdin = log.split("STDIN ", 1)[1].rsplit("\nEND", 1)[0]
    assert stdin == REPORT.read_text()


def test_show_newest_and_missing(env):
    now = time.time()
    env.put_marker(SHA_A, marker(SHA_A, run=1), mtime=now - 7200)
    env.put_marker(SHA_B, marker(SHA_B, run=2, red=True), mtime=now - 60)
    r = env.run("show")
    assert r.returncode == 1, r.stdout + r.stderr
    lines = r.stdout.splitlines()
    assert lines[0].startswith("full-run 2 " + SHA_B) and lines[0].endswith("RED")
    assert all(x.startswith("stage ") for x in lines[1:6])
    r = env.run("show", SHA_A)
    assert r.returncode == 0 and r.stdout.startswith("full-run 1 " + SHA_A)
    r = env.run("show", "c" * 40)
    assert r.returncode == 3, r.stdout + r.stderr


def test_probe_lists_tasks(env):
    env.tasks(1, [task("full-run", SHA_A, "success", iso(), run=7), task("quick", SHA_B, "running", iso(), run=8, event="push")])
    r = env.run("probe")
    assert r.returncode == 0, r.stdout + r.stderr
    assert r.stdout.splitlines() == ["full-run 7 success workflow_dispatch", "quick 8 running push"]
    (env.tmp / "get-code").write_text("401")
    r = env.run("probe")
    assert r.returncode == 6


def test_scripts_pass_the_export_sieve():
    export = REPO / "docs" / "veroeffentlichung" / "export.py"
    if not export.exists():
        pytest.skip("no export script in this tree (public export)")
    spec = importlib.util.spec_from_file_location("export_sieve", export)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    files = [SCRIPT, REPORT, HERE / "test_full_run.py", HERE / "test_full_run_report.py"]
    hits = []
    for f in files:
        for n, line in enumerate(f.read_text().splitlines(), 1):
            for kind, rx in mod.SIEB_RE:
                if rx.search(line):
                    hits.append(f"{f.name}:{n}: {kind}")
    assert hits == []
