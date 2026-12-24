"""The private sound server of a test instance: which units it starts, what the caller gets, what a failure leaves behind."""
import subprocess
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tour import private_sound as P  # noqa: E402


class Run:
    def __init__(self, refuse=None):
        self.calls, self.refuse = [], refuse

    def __call__(self, args, **_):
        self.calls.append(args)
        if args[0] == "systemd-run":
            name = next(a for a in args if a.startswith("--unit=")).rsplit("-", 1)[1]
            if name == self.refuse:
                return subprocess.CompletedProcess(args, 1, "", "refused")
            socket = {p: s for p, _, s in P.PARTS}[name]
            if socket:
                f = P.folder("e") / socket
                f.parent.mkdir(exist_ok=True)
                f.touch()
        return subprocess.CompletedProcess(args, 0, "", "")


@pytest.fixture(autouse=True)
def runtime(tmp_path, monkeypatch):
    monkeypatch.setenv("XDG_RUNTIME_DIR", str(tmp_path))
    monkeypatch.setattr(P, "SETTLE_S", 0)
    return tmp_path


def test_three_units_in_an_own_folder_and_the_two_variables_of_a_client(runtime):
    run = Run()
    env = P.start("e", run=run, which=lambda n: f"/usr/bin/{n}")
    d = runtime / "djk-private-sound-e"
    assert env == {"PIPEWIRE_RUNTIME_DIR": str(d), "PULSE_SERVER": f"unix:{d}/pulse/native"}
    started = [c for c in run.calls if c[0] == "systemd-run"]
    assert [next(a for a in c if a.startswith("/")) for c in started] == ["/usr/bin/pipewire", "/usr/bin/pipewire-pulse", "/usr/bin/wireplumber"]
    assert started[2][-2:] == ["-p", "policy"], "the session manager must not take a device of the machine"
    assert all(f"--setenv=PIPEWIRE_RUNTIME_DIR={d}" in c and f"--setenv=XDG_STATE_HOME={d}/state" in c for c in started)
    assert not any(a.startswith("--unit=cypherdj-") for c in started for a in c), "these names would count as units of the instance"
    P.stop("e", run=run)
    assert not d.exists() and run.calls[-1][:3] == ["systemctl", "--user", "stop"] and len(run.calls[-1]) == 6


def test_the_units_carry_the_slot_of_their_holder():
    run = Run()
    env = P.start("e", run=run, which=lambda n: f"/usr/bin/{n}", slot="abc123")
    assert all("--setenv=CYPHERDJ_SLOT=abc123" in c for c in run.calls if c[0] == "systemd-run")
    assert "CYPHERDJ_SLOT" not in env, "the caller has its slot already"


def test_a_missing_program_means_the_shared_server_and_starts_nothing():
    run = Run()
    assert P.start("e", run=run, which=lambda n: None if n == "wireplumber" else n) == {}
    assert run.calls == []


def test_a_part_that_does_not_start_is_an_error_and_leaves_nothing(runtime):
    run = Run(refuse="pulse")
    with pytest.raises(RuntimeError, match="pulse did not start: refused"):
        P.start("e", run=run, which=lambda n: f"/usr/bin/{n}")
    assert not (runtime / "djk-private-sound-e").exists() and run.calls[-1][:3] == ["systemctl", "--user", "stop"]
