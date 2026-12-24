"""`cypher-dj workshop` (djk/start/workshop_setup.py): the steps, their order, what a second run skips, a broken download, a failing pip,
--status and the hint of `cypher-dj start`. pip, the venv module and the network are stand-ins: nothing is installed or fetched."""
import subprocess
import sys
from pathlib import Path

import pytest

HIER = Path(__file__).resolve().parent
sys.path.insert(0, str(HIER.parent))
import workshop_setup as S  # noqa: E402


STAND_IN = b"model:"            # what a fetched model file holds here


class Machine:
    """The stand-in for every command the setup runs and every file it fetches."""

    def __init__(self):
        self.calls = []                 # argv lists
        self.fetched = []               # names of the model files
        self.pip_fails = None           # a substring of the argv: that pip call fails
        self.pip_said = "ERROR: Read timed out."
        self.fetch_broken = 0           # the next N downloads end early

    def run(self, argv, cwd=None, env=None):
        argv = [str(a) for a in argv]
        self.calls.append(argv)
        if argv[1:3] == ["-m", "venv"]:
            venv = Path(argv[-1])
            (venv / "bin").mkdir(parents=True, exist_ok=True)
            (venv / "bin" / "python").write_text("")
            return 0, ""
        if argv[1:3] == ["-m", "pip"]:
            if self.pip_fails and self.pip_fails in " ".join(argv):
                return 1, self.pip_said
            if "--dry-run" in argv:     # nothing in the wheel folder yet
                return 1, ""
        return 0, ""

    def fetch(self, name, dest):
        self.fetched.append(name)
        if self.fetch_broken:
            self.fetch_broken -= 1
            raise OSError("connection reset")
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(STAND_IN + name.encode())

    def pip(self):
        return [c for c in self.calls if c[1:3] == ["-m", "pip"]]


@pytest.fixture
def box(tmp_path, monkeypatch):
    env = {"HOME": str(tmp_path / "home"), "PATH": "/usr/bin:/bin"}
    monkeypatch.setattr(S, "DJK", tmp_path / "opt" / "djk")   # a package: nothing next to the code
    (tmp_path / "opt" / "djk" / "workshop").mkdir(parents=True)
    real = S.DJK
    for name in ("anforderungen.txt", "anforderungen-cpu.txt", "anforderungen-cpu-torch.txt", "anforderungen-stems-cpu.txt"):
        (real / "workshop" / name).write_text((HIER.parents[1] / "workshop" / name).read_text())
    monkeypatch.setattr(S, "model_there", lambda path, name: Path(path).is_file() and Path(path).read_bytes().startswith(STAND_IN))
    m = Machine()

    def run(*argv, **extra):
        out = []
        rc = S.main(list(argv), env={**env, **extra}, run=m.run, fetch=m.fetch, out=out.append, uid=1000)
        return rc, "\n".join(out)

    m.go = run
    m.folder = tmp_path / "home" / ".local/share/cypherdj/workshop"
    m.env = env
    return m


def test_status_on_a_fresh_machine_reports_and_touches_nothing(box):
    rc, out = box.go("--status")
    assert rc == 1 and "not set up" in out
    assert box.calls == [] and box.fetched == [] and not box.folder.exists()


def test_a_first_run_says_the_size_first_and_ends_ready(box):
    rc, out = box.go()
    assert rc == 0, out
    lines = out.splitlines()
    size = next(i for i, z in enumerate(lines) if "downloads about" in z and "MB" in z)
    first_step = next(i for i, z in enumerate(lines) if z.startswith("[1/"))
    assert size < first_step
    assert [z.split("]")[0] for z in lines if z.startswith("[")] == ["[1/6", "[2/6", "[3/6", "[4/6", "[5/6", "[6/6"]
    assert box.fetched == ["beat_this-final0.ckpt", "htdemucs-955717e8.th"]
    assert (box.folder / "ready").is_file()
    assert "PREPARE" in out


def test_torch_comes_from_the_cpu_index_and_the_rest_from_pypi(box):
    box.go()
    wheels = [c for c in box.pip() if "wheel" in c]
    assert len(wheels) == 2
    assert "https://download.pytorch.org/whl/cpu" in wheels[0] and any(a.endswith("anforderungen-cpu-torch.txt") for a in wheels[0])
    assert "--index-url" not in wheels[1] and any(a.endswith("anforderungen-stems-cpu.txt") for a in wheels[1])
    installs = [c for c in box.pip() if "install" in c and "--dry-run" not in c]
    assert installs and all("--no-index" in c and "--no-deps" in c for c in installs)
    assert all(c[0] == str(box.folder / "venv/bin/python") for c in box.pip()), "nothing is installed outside the user's venv"


def test_a_second_run_skips_everything(box):
    box.go()
    box.calls.clear()
    box.fetched.clear()
    rc, out = box.go()
    assert rc == 0 and box.pip() == [] and box.fetched == []
    assert out.count("already there") >= 5, out


def test_a_broken_download_is_repeated(box):
    box.fetch_broken = 2
    rc, out = box.go()
    assert rc == 0, out
    assert box.fetched.count("beat_this-final0.ckpt") == 3


def test_a_download_that_stays_broken_ends_and_the_next_run_continues(box):
    box.fetch_broken = 3
    rc, out = box.go()
    assert rc == 1 and "again" in out and not (box.folder / "ready").exists()
    box.calls.clear()
    box.fetched.clear()
    rc, out = box.go()
    assert rc == 0 and box.pip() == [], "the finished steps are skipped"
    assert box.fetched == ["beat_this-final0.ckpt", "htdemucs-955717e8.th"]


def test_a_failing_pip_step_names_the_reason_and_leaves_no_ready(box):
    box.pip_fails = "anforderungen-cpu.txt"
    rc, out = box.go()
    assert rc == 1 and "Read timed out" in out and "cypher-dj workshop" in out
    assert not (box.folder / "ready").exists()
    assert box.go("--status")[0] == 1


# what pip prints without a network (docker --network none, 2026-12-24): the last line reads as if the version did not exist
NO_NETWORK = "\n".join(
    [f"WARNING: Retrying (Retry(total={n}, connect=None)) after connection broken by 'NewConnectionError('<HTTPSConnection>: Failed to "
     "establish a new connection: [Errno -3] Temporary failure in name resolution')': /whl/cpu/torch/" for n in range(4, -1, -1)]
    + ["ERROR: Could not find a version that satisfies the requirement torch==2.10.0 (from versions: none)",
       "ERROR: No matching distribution found for torch==2.10.0"])


@pytest.mark.parametrize("file,host", [("anforderungen-cpu-torch.txt", "download.pytorch.org"), ("anforderungen-cpu.txt", "pypi.org")])
def test_no_network_at_a_pip_step_is_said_in_words(box, file, host):
    box.pip_fails, box.pip_said = file, NO_NETWORK
    rc, out = box.go()
    assert rc == 1
    assert f"download from {host} failed" in out and "internet connection" in out and "Temporary failure in name resolution" in out, out
    assert "No matching distribution" not in out and "Retrying" not in out and "connection broken" not in out, out
    assert "\n[Errno -3] Temporary failure in name resolution\n" in out, out


def test_another_pip_failure_keeps_its_own_words(box):
    box.pip_fails, box.pip_said = "anforderungen-cpu.txt", "ERROR: Could not install packages due to an OSError: [Errno 28] No space left on device"
    rc, out = box.go()
    assert rc == 1 and "No space left on device" in out and "internet connection" not in out


@pytest.mark.parametrize("error,network", [(RuntimeError("size not available after 4 tries: URLError(gaierror(-3))"), True),
                                           (OSError(28, "No space left on device"), False)])
def test_a_model_that_cannot_be_fetched_names_the_server(box, error, network):
    def fetch(name, dest):
        raise error

    out = []
    assert S.main([], env=box.env, run=box.run, fetch=fetch, out=out.append, uid=1000) == 1
    text = "\n".join(out)
    assert ("cloud.cp.jku.at" in text and "internet connection" in text) == network, text
    assert str(error.args[-1]) in text


def test_the_downloaders_speak_english_when_the_server_is_unreachable(box, monkeypatch, tmp_path):
    import urllib.error
    from werkstatt import weights as gewichte

    def unreachable(*_a, **_k):
        raise urllib.error.URLError("Temporary failure in name resolution")

    monkeypatch.setattr(gewichte.urllib.request, "urlopen", unreachable)
    monkeypatch.setattr(gewichte.time, "sleep", lambda s: None)
    for name in (S.BEAT, S.STEM):
        with pytest.raises(RuntimeError) as e:
            S._fetch(name, tmp_path / name)
        assert str(e.value).startswith("size not available after 4 tries:"), e.value


def test_new_pins_redo_the_package_step(box):
    box.go()
    req = S.DJK / "workshop" / "anforderungen-cpu.txt"
    req.write_text(req.read_text() + "\nsix==1.0\n")
    box.calls.clear()
    rc, out = box.go()
    assert rc == 0, out
    assert any("wheel" in c for c in box.pip()) and not any("download.pytorch.org" in " ".join(c) for c in box.pip())


def test_the_wheel_cache_of_the_runner_is_used_and_kept(box, tmp_path):
    cache = tmp_path / "cache"
    rc, out = box.go(CYPHERDJ_WORKSHOP_CACHE=str(cache))
    assert rc == 0, out
    assert all(str(cache / "wheels") in c for c in box.pip())
    assert (cache / "weights" / "htdemucs-955717e8.th").is_file()
    import shutil
    shutil.rmtree(box.folder)
    box.fetched.clear()
    assert box.go(CYPHERDJ_WORKSHOP_CACHE=str(cache))[0] == 0
    assert box.fetched == [], "the weights come from the cache"


def test_root_is_refused(box):
    out = []
    assert S.main([], env=box.env, run=box.run, fetch=box.fetch, out=out.append, uid=0) == 2
    assert box.calls == [] and "root" in out[0]


def test_an_old_python_is_refused(box, monkeypatch):
    monkeypatch.setattr(S, "PYTHON_VERSION", (3, 10))
    rc, out = box.go()
    assert rc == 1 and "3.11" in out and box.calls == []


def test_the_hint_of_cypher_dj_start(box, monkeypatch):
    monkeypatch.setattr(S.W, "missing", lambda env, djk: True)
    rc, out = box.go("--hint")
    assert rc == 0 and out.startswith("Your own tracks: run  cypher-dj workshop  once") and "MB" in out and len(out.splitlines()) == 1
    monkeypatch.setattr(S.W, "missing", lambda env, djk: False)
    assert box.go("--hint") == (0, "")


def test_the_script_runs_as_the_launcher_calls_it(tmp_path):
    """`python3 -I`: neither the script's folder nor the current folder is on the path."""
    r = subprocess.run(["python3", "-I", str(HIER.parent / "workshop_setup.py"), "--status"], capture_output=True, text=True, timeout=60,
                       env={"HOME": str(tmp_path), "PATH": "/usr/bin:/bin"}, cwd="/")
    assert r.returncode == 1 and "not set up" in r.stdout, r.stderr
