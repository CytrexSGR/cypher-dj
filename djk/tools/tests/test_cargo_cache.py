"""djk/tools/cargo_cache.py: what its key covers, when it refuses to store, and that two checkouts share one build. Uses the real cargo on tiny
workspaces in tmp_path (no dependency from outside, so offline); every run gets its own HOME, so the cache of this machine is never read or written."""
import errno
import fcntl
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

import pytest

TOOLS = Path(__file__).resolve().parents[1]
TOOL = TOOLS / "cargo_cache.py"
sys.path.insert(0, str(TOOLS))
import cargo_cache as cc  # noqa: E402

CARGO = shutil.which("cargo")
pytestmark = pytest.mark.skipif(not CARGO, reason="no cargo")

LIB = """const WORD: &str = include_str!("../word.txt");
#[no_mangle]
pub extern "C" fn answer(i: usize) -> u64 { dep::twice([WORD.len() as u64, 2][i]) }
"""


def write(path, text):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text)


def workspace(root):
    """app (static library) -> dep (path); other is a member outside the chain."""
    write(root / "Cargo.toml", '[workspace]\nresolver = "2"\nmembers = ["app", "dep", "other"]\n')
    for name, extra in (("app", '[lib]\ncrate-type = ["staticlib"]\n[features]\nloud = []\n[dependencies]\ndep = { path = "../dep" }\n'),
                        ("dep", ""), ("other", "")):
        write(root / name / "Cargo.toml", f'[package]\nname = "{name}"\nversion = "0.1.0"\nedition = "2021"\n{extra}')
    write(root / "app/src/lib.rs", LIB)
    write(root / "app/word.txt", "embedded")
    write(root / "app/tests/unused.rs", "#[test]\nfn nothing() {}\n")
    write(root / "dep/src/lib.rs", "pub fn twice(x: u64) -> u64 { x * 2 }\n")
    write(root / "other/src/lib.rs", "pub fn other() {}\n")
    subprocess.run([CARGO, "generate-lockfile", "--offline", "--quiet", "--manifest-path", str(root / "Cargo.toml")], check=True)
    return root


def environment(home, **more):
    real = Path.home()
    env = dict(os.environ, HOME=str(home), CARGO_HOME=os.environ.get("CARGO_HOME", str(real / ".cargo")),
               RUSTUP_HOME=os.environ.get("RUSTUP_HOME", str(real / ".rustup")))
    for name in ("CDJCI_CONTAINER", "CARGO_TARGET_DIR"):
        env.pop(name, None)
    env.update(more)
    return env


def args(root, *more):
    return ["build", "--release", "--quiet", "-p", "app", "--manifest-path", str(root / "Cargo.toml"), *more]


def build(root, home, *more, **env):
    """-> (the tool's own line, the built library)."""
    target = env.pop("target", root / "target")
    r = subprocess.run([sys.executable, str(TOOL), CARGO, *args(root, *more)], cwd=root, capture_output=True, text=True,
                       env=environment(home, CARGO_TARGET_DIR=str(target), **env))
    assert r.returncode == 0, r.stderr
    lines = [z for z in r.stderr.splitlines() if z.startswith("cargo_cache:")]
    assert len(lines) <= 1, r.stderr
    return (lines[0] if lines else ""), target / "release/libapp.a"


def key(root, home, monkeypatch, *more, **env):
    monkeypatch.chdir(root)
    for name, value in environment(home, **env).items():
        monkeypatch.setenv(name, value)
    monkeypatch.delenv("CDJCI_CONTAINER", raising=False)
    return cc.plan(CARGO, cc.parse(args(root, *more))).key


@pytest.fixture
def ws(tmp_path):
    return workspace(tmp_path / "a")


@pytest.fixture
def home(tmp_path):
    (tmp_path / "home").mkdir()
    return tmp_path / "home"


# ---- the key -------------------------------------------------------------------------------------------------------------------------
def test_the_key_is_the_same_in_another_checkout(ws, tmp_path, home, monkeypatch):
    other = workspace(tmp_path / "somewhere" / "else")
    assert key(ws, home, monkeypatch) == key(other, home, monkeypatch)


@pytest.mark.parametrize("file, text", [
    ("dep/src/lib.rs", "pub fn twice(x: u64) -> u64 { x + x }\n"),                  # a dependency of the workspace
    ("app/word.txt", "changed"),                                                    # embedded by include_str!, outside src/
    ("dep/src/notes.txt", "any file below src/"),
    ("dep/Cargo.toml", '[package]\nname = "dep"\nversion = "0.2.0"\nedition = "2021"\n'),
    ("Cargo.toml", '[workspace]\nresolver = "2"\nmembers = ["app", "dep", "other"]\n[profile.release]\nopt-level = 2\n'),
    (".cargo/config.toml", "[build]\nrustflags = [\"-Cdebug-assertions\"]\n"),
])
def test_every_input_changes_the_key(ws, home, monkeypatch, file, text):
    before = key(ws, home, monkeypatch)
    write(ws / file, text)
    if file.endswith("Cargo.toml"):
        subprocess.run([CARGO, "generate-lockfile", "--offline", "--quiet", "--manifest-path", str(ws / "Cargo.toml")], check=True)
    assert key(ws, home, monkeypatch) != before


def test_lock_and_flags_change_the_key(ws, home, monkeypatch):
    before = key(ws, home, monkeypatch)
    assert key(ws, home, monkeypatch, RUSTFLAGS="-Copt-level=1") != before
    monkeypatch.delenv("RUSTFLAGS")
    assert key(ws, home, monkeypatch) == before
    with open(ws / "Cargo.lock", "a") as f:
        f.write("# another lock\n")
    assert key(ws, home, monkeypatch) != before


def test_another_compiler_changes_the_key(ws, tmp_path, home, monkeypatch):
    before = key(ws, home, monkeypatch)
    fake = tmp_path / "rustc"
    real = shutil.which("rustc")
    fake.write_text(f'#!/bin/sh\nif [ "$1" = -vV ]; then {real} -vV; echo "patched: yes"; else exec {real} "$@"; fi\n')
    fake.chmod(0o755)
    assert key(ws, home, monkeypatch, RUSTC=str(fake)) != before


def test_an_environment_variable_read_by_env_macro_changes_the_key(ws, home, monkeypatch):
    with open(ws / "dep/src/lib.rs", "a") as f:
        f.write('pub const FLAVOUR: Option<&str> = option_env!("APP_FLAVOUR");\n')
    before = key(ws, home, monkeypatch)
    assert key(ws, home, monkeypatch, APP_FLAVOUR="sour") != before


def test_what_is_no_input_keeps_the_key(ws, home, monkeypatch):
    before = key(ws, home, monkeypatch)
    write(ws / "other/src/lib.rs", "pub fn other() { }\n")          # a member outside the dependency chain
    write(ws / "app/tests/unused.rs", "#[test]\nfn more() {}\n")    # an integration test
    write(ws / "app/notes.py", "print()\n")
    assert key(ws, home, monkeypatch, CARGO_TARGET_DIR="/elsewhere", CARGO_BUILD_JOBS="3") == before


@pytest.mark.parametrize("extra", [["--target", "x86_64-unknown-linux-gnu"], ["--all-targets"], ["--profile", "dist"], ["--bin", "tool"],
                                   ["--features", "loud"]])
def test_an_unknown_argument_is_left_to_cargo(tmp_path, extra):
    assert cc.parse(args(tmp_path, *extra)) is None
    assert cc.parse(["test", "-p", "app"]) is None
    assert cc.parse(["build", "-p", "app"]) is None   # not a release build


def test_only_a_static_library_is_cached(ws, home, monkeypatch):
    manifest = ws / "app/Cargo.toml"
    manifest.write_text(manifest.read_text().replace('["staticlib"]', '["staticlib", "cdylib"]'))
    monkeypatch.chdir(ws)
    for name, value in environment(home).items():
        monkeypatch.setenv(name, value)
    assert cc.plan(CARGO, cc.parse(args(ws))) is None     # a hit would bring the .a and leave the .so unbuilt


# ---- building and storing ----------------------------------------------------------------------------------------------------------
def test_a_second_checkout_gets_the_library_without_cargo(ws, tmp_path, home):
    line, lib = build(ws, home)
    assert "miss, stored" in line, line
    other = workspace(tmp_path / "b")
    line, lib2 = build(other, home)
    assert "hit" in line, line
    assert lib2.read_bytes() == lib.read_bytes()
    assert not (other / "target/release/deps").exists()


def test_a_changed_source_builds_again(ws, home):
    build(ws, home)
    write(ws / "app/word.txt", "another word")
    line, _ = build(ws, home, target=ws / "fresh")
    assert "miss, stored" in line, line


def test_a_crate_left_over_from_an_earlier_build_is_not_published(ws, home):
    build(ws, home)
    write(ws / "app/src/lib.rs", LIB + "\n")     # app is rebuilt, dep is reused from the folder: what it was built from is not proven
    line, _ = build(ws, home)
    assert "not stored" in line and "dep" in line, line


def test_a_reachable_checkout_path_is_not_shared(ws, home):
    with open(ws / "app/src/lib.rs", "a") as f:
        f.write('#[no_mangle]\npub extern "C" fn home() -> *const u8 { std::hint::black_box(env!("CARGO_MANIFEST_DIR")).as_ptr() }\n')
    line, _ = build(ws, home)
    assert "not stored" in line and "path" in line, line


def test_a_checkout_path_in_dead_code_is_shared(ws, home):
    with open(ws / "dep/src/lib.rs", "a") as f:
        f.write('pub fn whence() -> String { String::from(env!("CARGO_MANIFEST_DIR")) + "/data" }\n')
    line, _ = build(ws, home)
    assert "miss, stored" in line, line


def test_only_names_the_core_can_call_count_as_exports():
    """ThinLTO promotes private constants to global symbols (anon.<hash>.llvm.<n>): taken as roots they keep strings of dead code alive."""
    listing = ("0000 T cypher_hall_process\n0000 D cypher_table\n0000 T __divti3\n0000 R anon.cff1a2.12.llvm.345\n0000 T _ZN3app3foo17hE\n"
               "0000 T _RNvC3app3bar\n0000 V DW.ref.rust_eh_personality\n                 U memcpy\n0000 t local_one\n\nlibapp.o:\n")
    assert cc.exports(listing) == ["cypher_hall_process", "cypher_table", "__divti3"]


def test_an_input_the_key_does_not_cover_is_not_stored(ws, home):
    write(ws / "extra.txt", "outside every package")
    with open(ws / "app/src/lib.rs", "a") as f:
        f.write('pub const EXTRA: &str = include_str!(concat!("../../", "extra.txt"));\n')
    line, _ = build(ws, home)
    assert "not stored" in line and "extra.txt" in line, line


def test_a_damaged_entry_is_a_miss(ws, tmp_path, home):
    build(ws, home)
    (entry,) = (home / ".cache/cypherdj-cargo").glob("*/libapp.a")
    entry.write_bytes(b"rubbish")
    line, lib = build(workspace(tmp_path / "b"), home)
    assert "miss, stored" in line, line
    assert lib.read_bytes() != b"rubbish"


def test_two_requests_at_once_build_once(ws, tmp_path, home):
    other = workspace(tmp_path / "b")
    procs = [subprocess.Popen([sys.executable, str(TOOL), CARGO, *args(r)], cwd=r, stderr=subprocess.PIPE, text=True,
                              env=environment(home, CARGO_TARGET_DIR=str(r / "target"))) for r in (ws, other)]
    lines = [p.communicate()[1] for p in procs]
    assert [p.returncode for p in procs] == [0, 0], lines
    assert sorted("miss, stored" in z for z in lines) == [False, True], lines
    assert sorted(" hit " in z for z in lines) == [False, True], lines


def test_a_change_while_waiting_for_the_lock_is_built(ws, tmp_path, home, monkeypatch, capsys):
    """Another worktree holds the lock of the same key and a source changes while this one waits: the library of the old sources would be a wrong
    hit, and ninja would not build again."""
    build(ws, home)
    other = workspace(tmp_path / "b")
    holder = open(home / ".cache/cypherdj-cargo/locks" / key(other, home, monkeypatch), "w")
    real = fcntl.flock
    real(holder, fcntl.LOCK_EX)

    def flock(file, how):
        if how == fcntl.LOCK_EX and not holder.closed:     # the tool starts to wait
            write(other / "dep/src/lib.rs", "pub fn twice(x: u64) -> u64 { x * 3 }\n")
            holder.close()
        real(file, how)

    monkeypatch.setattr(cc.fcntl, "flock", flock)
    monkeypatch.setenv("CARGO_TARGET_DIR", str(other / "target"))
    assert cc.main([CARGO, *args(other)]) == 0
    assert holder.closed
    line = capsys.readouterr().err
    assert "miss, stored" in line, line


def test_a_package_with_a_build_script_is_left_to_cargo(ws, home):
    """A build script reads what it likes (here a variable nobody declared): no key can vouch for its result."""
    write(ws / "dep/build.rs", 'fn main() { println!("cargo:rustc-env=FACTOR={}", std::env::var("APP_FACTOR").unwrap_or("2".into())); }\n')
    write(ws / "dep/src/lib.rs", 'pub fn twice(x: u64) -> u64 { x * env!("FACTOR").parse::<u64>().unwrap() }\n')
    build(ws, home, target=ws / "one", APP_FACTOR="2")
    line, lib = build(ws, home, target=ws / "two", APP_FACTOR="7")
    assert "off" in line and "build script" in line and lib.exists(), line


def test_a_full_target_disk_keeps_the_entry(ws, home, monkeypatch):
    build(ws, home)
    key(ws, home, monkeypatch)                             # the environment of the build above
    plan_ = cc.plan(CARGO, cc.parse(args(ws)))

    def full(source, target):
        Path(target).write_bytes(b"half")
        raise OSError(errno.ENOSPC, "No space left on device")

    monkeypatch.setattr(cc.shutil, "copy", full)
    assert cc.fetch(plan_) is False
    assert (home / ".cache/cypherdj-cargo" / plan_.key / "libapp.a").is_file()
    assert not list((plan_.target / "release").glob(".*.cache"))


def test_in_the_test_container_cargo_runs_as_before(ws, home):
    line, lib = build(ws, home, CDJCI_CONTAINER="1")
    assert line == "" and lib.exists()
    assert not (home / ".cache").exists()


def test_a_cache_that_cannot_be_written_does_not_break_the_build(ws, home):
    write(home / ".cache", "a file where the folder should be")
    line, lib = build(ws, home)
    assert "off" in line and lib.exists(), line


def test_a_failing_build_returns_cargos_status(ws, home):
    write(ws / "dep/src/lib.rs", "not rust")
    r = subprocess.run([sys.executable, str(TOOL), CARGO, *args(ws)], cwd=ws, capture_output=True, text=True, env=environment(home))
    assert r.returncode == 101 and "error" in r.stderr, r.stderr
    assert not list((home / ".cache/cypherdj-cargo").glob("*/meta.json"))


def test_the_oldest_entries_go_first(tmp_path):
    for age, name in enumerate(["newest", "middle", "oldest"]):
        write(tmp_path / name / "meta.json", "{}")
        write(tmp_path / name / "lib.a", "x" * 1000)
        os.utime(tmp_path / name / "meta.json", (time.time() - age * 100,) * 2)
    cc.prune(tmp_path, 2100)
    assert sorted(p.name for p in tmp_path.iterdir() if p.name != "locks") == ["middle", "newest"]


# ---- the build command of the strands ----------------------------------------------------------------------------------------------
def test_core_build_configures_like_the_gate():
    """core_build.sh and the big test's prepare.sh must name the same generator and settings, else the folders share nothing."""
    def settings(path):
        line = next(z for z in path.read_text().splitlines() if "cmake -S" in z and "-DCMAKE_BUILD_TYPE" in z)
        words = line.replace('"', "").replace("$REPO", "$ROOT").split()
        return words[words.index("-G") + 1], sorted(w for w in words if w.startswith("-D"))
    assert settings(TOOLS / "core_build.sh") == settings(TOOLS / "ci/prepare.sh")
