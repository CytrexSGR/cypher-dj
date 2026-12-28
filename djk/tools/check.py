#!/usr/bin/env python3
"""The one check before every commit.

    djk/tools/check.py              everything the branch and the working tree touch, against the merge base with origin/main
    djk/tools/check.py FILE...      only these test files; a source stands for its tests
    djk/tools/check.py --list       only show the selection
    djk/tools/check.py --static     only the fixed checks: types, console tables, OSC, schemas, pins, count words, one source
    djk/tools/check.py --core       also build (djk/core/build-own) and run the affected C++ core tests

The selection is the one of the quick run of the gate (betroffen.plane with the narrow page selection). Every test file and check runs in
test_box.sh, at most BOXES boxes per call, the longest first, small files sharing a box (their seconds are remembered); the quiet page tests
run one at a time at the end. A red file runs once more alone: green then is flaky, counts as green and is named. At most LINES lines come out,
the whole output is in ~/.cache/cypherdj-check/ (the last 10 per worktree). A test file is green only if it ran to its end: no test collected or
a process that left early is red. When the caller of check.py dies, check.py and what it started die too.
Exit 0 green, 1 red, 2 usage or environment, 3 nothing failed but not all was tested (the NOT RUN lines say what).
"""
import argparse
import concurrent.futures
import contextlib
import ctypes
import dataclasses
import datetime
import functools
import hashlib
import json
import os
import re
import shlex
import shutil
import signal
import subprocess
import sys
import time
import urllib.parse
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import alles_verteilen  # noqa: E402
import betroffen  # noqa: E402
import fast as schnell  # noqa: E402

REPO, DJK = schnell.REPO, schnell.DJK
BOX = DJK / "tools/test_box.sh"
NOT_A_TEST = "djk/tools/test_box.sh"      # named like a shell test, but it is the box itself
# A test file that calls process.exit (itself or through the code under test) leaves its remaining tests unrun, and `node --test` counts that as
# green. In the process of a test file such a call fails; the forced exit of the runner comes from node's own code and passes.
NODE_GUARD = "--import=data:text/javascript," + urllib.parse.quote(
    'const exit=process.exit;if(/\\.test\\.[mc]?[jt]s$/.test(process.argv[1]??""))process.exit=(code=process.exitCode)=>{'
    'if(!Number(code)&&!new Error().stack.split("\\n")[2]?.includes("node:internal")){'
    'process.stderr.write("Error: process.exit() before the tests of the file had ended\\n");code=1}exit.call(process,code)}')
BOXES, LINES, LOGS = 4, 25, 10
RERUN_MAX = 30          # more red files than this is a breakage, not a flake (the gate's rule)
FILE_TIMEOUT = 2400     # seconds per file: the names checker takes over 13 minutes on a loaded computer
COMPILED = ("core", "core-ruhig", "core-hand", "core-dsp", "link", "previewer", "fallback", "instruments")
CACHE = Path(os.environ.get("XDG_CACHE_HOME") or Path.home() / ".cache") / "cypherdj-check"
STATIC = {
    "typen": ["node", "djk/tools/types.mjs"],
    "pult": ["python3", "djk/contract/generate_pult.py", "--pruefen"],
    "osc": ["python3", "djk/contract/check_osc.py"],
    "schemas": ["python3", "djk/contract/check_schemas.py"],
    "pins": ["bash", "djk/tools/pins_follow_up.sh", "--pruefen"],
    "count-words": ["python3", "djk/tools/count_words_check.py"],
    "one-source": ["python3", "djk/tools/one_source_check.py"],
}


# ---- selection

@dataclasses.dataclass
class Selection:
    tests: set = dataclasses.field(default_factory=set)        # test files, relative to the repo
    types: bool = False
    compiled: set = dataclasses.field(default_factory=set)     # suites that need a build
    untested: list = dataclasses.field(default_factory=list)   # paths no test names or imports
    notes: list = dataclasses.field(default_factory=list)


def rel(path):
    return Path(path).relative_to(REPO).as_posix()


def suite_files(suite):
    """Test files of a node, pytest or shell suite that runs whole (the file sets of alles.sh); None for a suite that is none of those."""
    if suite == "start-sh":
        return sorted(rel(p) for p in (DJK / "start/tests").glob("test_*.sh"))
    folder = DJK / "generator" if suite == "generator-ruhig" else betroffen.suite_ordner(suite)
    if folder is None:
        return None
    if suite == "py-loose":
        return sorted(f"djk/{t}" for t in betroffen.loose_tests())
    if suite.startswith("py-"):
        return sorted(rel(p) for p in schnell.test_dateien(folder, "test_*.py") if ".venv" not in p.parts)
    quiet = {f"tests/{n}" for n in alles_verteilen.lies_ruhig(folder / "tests/ruhig.txt")}
    if suite == "generator-ruhig":
        return sorted(rel(folder / n) for n in quiet)
    pattern = "*.test.ts" if suite in ("conductor", "player_cli", "net") else "*.test.mjs"
    files = [p for p in (folder / "tests").glob(pattern) if p.relative_to(folder).as_posix() not in quiet]
    if suite == "conductor":
        files += (DJK / "announcement/tests").glob(pattern)
    return sorted(rel(p) for p in files)


@contextlib.contextmanager
def memoised():
    """The selection functions are made for one call per gate job and walk the imports of every test once per changed file. Here their two hot
    spots are remembered while one selection runs: the same result, a fraction of the time."""
    old = schnell.importiert_transitiv, schnell.test_dateien
    schnell.importiert_transitiv, schnell.test_dateien = functools.cache(old[0]), functools.cache(old[1])
    try:
        yield
    finally:
        schnell.importiert_transitiv, schnell.test_dateien = old


def naming_tests(paths):
    """-> (the test files that name or import these paths, whether core tests do)"""
    node, py, core, _ = betroffen.auswahl_schmal(paths)
    also = betroffen.py_tests_die_nennen({Path(r).name for r in paths})
    return {rel(t) for found in [*node.values(), *py.values(), *also.values()] for t in found}, core


@memoised()
def select(paths, lines_fn=None):
    """The selection for changed paths: the plan of the quick run of the gate, expanded to files."""
    sel = Selection()
    plan = lambda d: betroffen.plane(d, zeilen_fn=lines_fn, auswahl_fn=betroffen.auswahl_schmal)
    set_aside, rest = [], list(paths)
    while True:
        reasons, suites, by_file, _ = plan(rest)
        if not reasons:
            break
        # the gate runs every suite for this change; here: set aside the paths it names ("<path>: why") and plan what is left
        if not set_aside:
            sel.notes.append(f"the big run tests everything for this change ({reasons[0][:110]}); here only what names or imports it")
        named = [r for r in rest if any(g.startswith(f"{r}:") for g in reasons)] or rest
        set_aside += named
        rest = [r for r in rest if r not in named]
    if set_aside:
        found, core = naming_tests(set_aside)
        sel.tests |= found
        sel.compiled |= {"core"} if core else set()
        sel.untested += [r for r in set_aside if not any(naming_tests([r]))]
    # a panel, a preset or a data file of modular_dsp that no test names is set aside above: its tests are named here
    if any(betroffen.modular_datei(r) for r in paths):
        sel.tests |= set(suite_files("py-modular_dsp"))
    if any(betroffen.paneel_datei(r) for r in paths):
        sel.tests |= {rel(t) for t in betroffen.panel_tests()}
    if betroffen.waechter_noetig(paths):
        sel.tests.add(betroffen.GUARD_TEST)
    sel.types = "typen" in suites or any(betroffen.typen_datei(r) for r in paths)
    for s in sorted(suites - {"typen"}):
        files = None if s in COMPILED else suite_files(s)
        if files is None:
            sel.compiled.add(s)
        sel.tests |= set(files or [])
    for s, names in by_file.items():
        folder = DJK / "generator" if s == "generator-ruhig" else betroffen.suite_ordner(s)
        sel.tests |= {os.path.relpath(folder / n, REPO) for n in names}
    sel.tests = {t for t in sel.tests if t != NOT_A_TEST and (REPO / t).is_file()}
    return sel


def select_named(paths):
    sel = Selection()
    for r in paths:
        if schnell.ist_test(Path(r)) and r.startswith("djk/core/"):
            sel.compiled.add("core")           # a ctest source or script: it runs through ctest, with --core
        elif r != NOT_A_TEST and schnell.ist_test(Path(r)) and r.endswith((".py", ".mjs", ".ts", ".js", ".sh")):
            sel.tests.add(r)
            if betroffen.waechter_noetig([r]) and (REPO / betroffen.GUARD_TEST).is_file():
                sel.tests.add(betroffen.GUARD_TEST)
        else:
            one = select([r])
            compiled = one.compiled | ({"core"} if r.startswith("djk/core/") else set())
            sel.tests |= one.tests
            sel.compiled |= compiled
            sel.untested += [] if one.tests or compiled else [r]
            sel.notes += one.notes
    return sel


def core_targets(paths):
    """ctest targets (test sources of djk/core) whose name or text carries the stem of a changed core file."""
    stems = {Path(r).name.split(".")[0] for r in paths if r.startswith("djk/core/")}
    sources = {p: p.read_text(errors="ignore") for p in (DJK / "core/tests").rglob("test_*.cpp")}
    targets = set()
    for s in stems:
        rx = re.compile(r"(?<![A-Za-z0-9_])" + re.escape(s) + r"(?![A-Za-z0-9_])")
        targets |= {p.stem for p, text in sources.items() if s in p.stem or (len(s) >= 4 and rx.search(text))}
    return sorted(targets)


# ---- how a file starts

@functools.cache
def main_checkout():
    """The main checkout of this worktree: it holds the Python environments the worktrees share."""
    return Path(schnell.git("rev-parse", "--path-format=absolute", "--git-common-dir").strip()).parent


def interpreter(area):
    if area == "carla":
        return "python3"
    choices = [os.environ.get("CYPHERDJ_PYTHON")]
    places = ("cues/venv-mik", "djk/workshop/.venv") if area == "key_energy" else ("djk/workshop/.venv",)
    main_dir = main_checkout()
    choices += [str(base / o / "bin/python") for o in places for base in (REPO, main_dir)]
    return next((p for p in choices if p and Path(p).exists()), sys.executable)


def ui_list(name):
    return alles_verteilen.lies_ruhig(DJK / "ui/tests" / name)


def is_quiet(r):
    for folder in ("djk/ui/tests/", "djk/generator/tests/"):
        if r.startswith(folder):
            return r[len(folder):] in alles_verteilen.lies_ruhig(REPO / folder / "ruhig.txt")
    return False


def is_script(r):
    """A test_*.py with a __main__ block and no test function: pytest collects nothing in it, its own exit status is the result."""
    try:
        text = (REPO / r).read_text(errors="ignore")
    except OSError:
        return False
    return "__main__" in text and not re.search(r"^\s*(async )?def test|^class Test", text, re.M)


def command_for(r):
    """(folder, command, environment) of a test file or of a fixed check (`static:<name>`), with the settings the gate gives its suite."""
    if r.startswith("static:"):
        return REPO, STATIC[r[7:]], {"CYPHERDJ_PYTHON": interpreter("workshop")} if r == "static:pins" else {}
    p, env = REPO / r, {}
    if r.endswith(".py"):
        folder = schnell.bereich(r)[1]
        if folder.name == "carla":
            env["CYPHERDJ_TEST_INSTANZ"] = "f"
        how = [] if is_script(r) else ["-m", "pytest", "-q", "-rfE", "-p", "no:cacheprovider"]
        return folder, [interpreter(folder.name), *how, p.relative_to(folder).as_posix()], env
    if r.endswith(".sh"):
        return p.parent, ["env", "-u", "DJK_INTEGRATION_INSTANZ", "bash", p.name], env
    folder = schnell.wurzel_von(p) or DJK / "conductor"       # announcement/tests run from the conductor
    if folder == DJK / "hand":
        env["CYPHERDJ_TEST_INSTANZ"] = "g"
    if folder == DJK / "ui":
        serial = alles_verteilen.lies_serial(DJK / "ui/tests/serial.txt")
        if p.name in ui_list("ruhig.txt"):
            env.update(CYPHERDJ_TEST_INSTANZ="h", CYPHERDJ_STAPEL_INSTANZ="i")
        elif p.name in serial:
            fixed = alles_verteilen.lies_fest(DJK / "ui/tests/serial_instanz.txt").get(p.name, "h")
            env.update(CYPHERDJ_TEST_INSTANZ=fixed, CYPHERDJ_STAPEL_INSTANZ="i", CYPHERDJ_QUITTUNG_KAPPE_MS="1000")
    test = ["node", NODE_GUARD, "--test", "--test-force-exit", "--test-timeout=600000", "--test-reporter=tap", os.path.relpath(p, folder)]
    return folder, test, env


# ---- reading results

def read_node(out):
    """(passed, failed, skipped, [(test, message lines)]) of a TAP output of node --test."""
    counts = {k: int(v) for k, v in re.findall(r"^# (pass|fail|cancelled|skipped) (\d+)", out, re.M)}
    lines, failures = out.splitlines(), []
    for i, line in enumerate(lines):
        m = re.match(r"^(\s*)not ok \d+ - (.*)$", line)
        if not m or re.search(r"# (TODO|SKIP)", m.group(2)):
            continue
        block = []
        for y in lines[i + 1:]:
            if y.strip() == "...":
                break
            block.append(y)
        if any("subtestsFailed" in y for y in block):
            continue
        text = []
        for j, y in enumerate(block):
            e = re.match(r"^(\s*)error: (.*)$", y)
            if not e:
                continue
            if e.group(2) in ("|-", "|", ">-"):
                for x in block[j + 1:]:
                    if x.strip() and len(x) - len(x.lstrip()) <= len(e.group(1)):
                        break
                    text.append(x.strip())
            else:
                text = [e.group(2).strip("'\"")]
        if text in ([], ["test failed"]):
            text = [y.lstrip("# ") for y in lines if y.startswith("# ") and "Error" in y] or text
        failures.append((m.group(2), [t for t in text if t][:2]))
    return counts.get("pass", 0), counts.get("fail", 0) + counts.get("cancelled", 0), counts.get("skipped", 0), failures


def pytest_summary(out):
    """The closing line of a pytest run; empty if there is none."""
    found = [line for line in out.splitlines() if re.search(r"\d+ (passed|failed|skipped|errors?|deselected|x\w+)\b.* in [\d.]+", line)]
    return found[-1] if found else ""


def read_pytest(out):
    counts = {k: int(v) for v, k in re.findall(r"(\d+) (passed|failed|skipped|error)", pytest_summary(out))}
    failures = []
    for kind, where, text in re.findall(r"^(FAILED|ERROR) (\S+)(?: - (.*))?$", out, re.M):
        failures.append((where.split("::", 1)[-1], [text] if text else []))
    return counts.get("passed", 0), counts.get("failed", 0) + counts.get("error", 0), counts.get("skipped", 0), failures


@dataclasses.dataclass
class Result:
    path: str
    rc: int
    seconds: float
    output: str
    passed: int = 0
    failed: int = 0
    skipped: int = 0
    failures: list = dataclasses.field(default_factory=list)
    flaky: list = dataclasses.field(default_factory=list)


def result_of(r, rc, seconds, out):
    res = Result(r, rc, seconds, out)
    tail = [line for line in out.splitlines() if line.strip()][-3:]
    if r.startswith("static:"):
        return res
    if r.endswith(".py") and is_script(r):
        res.passed = int(rc == 0)
    elif r.endswith(".py"):
        res.passed, res.failed, res.skipped, res.failures = read_pytest(out)
        summary = pytest_summary(out)
        if rc == 5 and re.search(r"\d+ (deselected|skipped)", summary):
            res.rc = 0                          # every test of the file is deselected (markers gpu, cpu_modell) or skipped
        elif rc == 0 and not summary:
            res.rc, tail = 1, ["no summary from pytest: the process ended before the tests had"]
    elif r.endswith(".sh"):
        if rc == 77 or (rc == 2 and "explicit test instance" in out):
            res.rc, res.skipped = 0, 1
        else:
            res.passed = int(rc == 0)
    else:
        res.passed, res.failed, res.skipped, res.failures = read_node(out)
        if rc == 0 and not re.search(r"^# tests \d+", out, re.M):
            res.rc, tail = 1, ["no summary from node: the process ended before the tests had"]
    if res.rc != 0:
        res.failed = max(res.failed, 1)
        res.failures = res.failures or [("(whole file)", tail)]
    return res


# ---- running

def make_packs(rels, seconds, small=10.0, full=30.0, most=12):
    """Boxes for the files, the longest first: a file from `small` seconds on has its own, smaller ones share one up to `full` seconds
    (a box may have to wait for a free place on a busy computer, so small files wait for one together)."""
    packs, pending = [], []
    for r in sorted(rels, key=lambda r: (-seconds(r), r)):
        if seconds(r) >= small:
            packs.append([r])
            continue
        pending.append(r)
        if sum(map(seconds, pending)) >= full or len(pending) >= most:
            packs.append(pending)
            pending = []
    packs += [pending] if pending else []
    return sorted(packs, key=lambda p: -sum(map(seconds, p)))


def box_script(pack, mark):
    parts = []
    for i, r in enumerate(pack):
        folder, command, env = command_for(r)
        setting = " ".join(f"{k}={shlex.quote(v)}" for k, v in env.items())
        parts.append(f'echo "{mark} begin {i} ${{EPOCHREALTIME/,/.}}"\n'
                     f"T=$(mktemp -d)\n"
                     f"( cd {shlex.quote(str(folder))} && TMPDIR=$T {setting} exec timeout -k 30 {FILE_TIMEOUT} {shlex.join(command)} ) 2>&1 < /dev/null\n"
                     f'rc=$?; rm -rf "$T"; echo; echo "{mark} end {i} $rc ${{EPOCHREALTIME/,/.}}"')
    return "\n".join(parts) + "\n"


def run_box(script, mem):
    r = subprocess.run(["bash", str(BOX), "-m", mem, "--", "bash", "-c", script], cwd=REPO, capture_output=True, text=True, errors="replace")
    return r.returncode, r.stdout, r.stderr


def run_pack(pack, box):
    mark = f"@@check-{os.getpid()}-{time.monotonic_ns()}"
    mem = "6G" if any(r == "static:typen" or r.startswith("djk/workshop/") for r in pack) else "3G"
    t0 = time.time()
    rc, out, err = box(box_script(pack, mark), mem)
    done = []
    for i, r in enumerate(pack):
        m = re.search(rf"^{mark} begin {i} ([\d.]+)\n(.*?)(?:\n)?^{mark} end {i} (\d+) ([\d.]+)$", out, re.M | re.S)
        if m:
            done.append(result_of(r, int(m.group(3)), round(float(m.group(4)) - float(m.group(1)), 2), m.group(2)))
        else:
            text = f"did not finish: the box ended with {rc} {err.strip()[-200:]}"
            done.append(Result(r, rc or 1, round(time.time() - t0, 2), out + err, failed=1, failures=[("(whole file)", [text])]))
    return done


def run_all(rels, seconds, box=run_box, boxes=BOXES):
    """Runs the files (and static checks): at most `boxes` boxes at once, the quiet ones alone at the end, a red test file once more alone."""
    quiet = sorted(r for r in rels if is_quiet(r))
    with concurrent.futures.ThreadPoolExecutor(boxes) as pool:
        done = [res for part in pool.map(lambda p: run_pack(p, box), make_packs([r for r in rels if r not in quiet], seconds)) for res in part]
    done += [res for r in quiet for res in run_pack([r], box)]
    red = [i for i, res in enumerate(done) if res.rc != 0 and not res.path.startswith("static:")]
    if len(red) <= RERUN_MAX:
        for i in red:
            second = run_pack([done[i].path], box)[0]
            if second.rc == 0:
                second.flaky = [name for name, _ in done[i].failures]
            second.output = f"{done[i].output}\n--- second run, alone ---\n{second.output}"
            done[i] = second
    return done


def run_core(paths, box):
    """Builds the affected core tests outside the box (ccache) and runs them inside. -> Result."""
    build, t0 = DJK / "core/build-own", time.time()
    limit = ["systemd-run", "--user", "--scope", "--quiet", "-p", "MemoryMax=8G"] if shutil.which("systemd-run") else []
    limit += ["nice", "-n", "19", "setpriv", "--pdeathsig", "TERM", "--"]      # a build does not outlive check.py
    out = ""
    for command in (["cmake", "-S", str(DJK / "core"), "-B", str(build), "-G", "Ninja", "-DCMAKE_BUILD_TYPE=Release"], None):
        if command is None:
            present = schnell.ninja_ziele(subprocess.run(["ninja", "-C", str(build), "-t", "targets", "all"], capture_output=True, text=True).stdout)
            targets = [z for z in core_targets(paths) if z in present]
            command = ["ninja", "-C", str(build), "-j6", *targets]
        r = subprocess.run(limit + command, capture_output=True, text=True, errors="replace")
        out += r.stdout + r.stderr
        if r.returncode != 0:
            errors = [z for z in out.splitlines() if "error" in z.lower()][:2]
            return Result("core build", r.returncode, time.time() - t0, out, failed=1, failures=[("build", errors)])
    only = ["-R", "^(" + "|".join(targets) + ")(_.*)?$"] if targets else []
    test = ["ctest", "--test-dir", str(build), "-j4", "--timeout", "300", "--output-on-failure", "--no-tests=error", "-LE", "langsam|pipewire", *only]
    rc, o, err = box(shlex.join(test), "8G")
    m = re.search(r"(\d+) tests failed out of (\d+)", o)
    red = re.findall(r"^\s*\d+ - (\S+) \((.*)\)", o, re.M)
    res = Result("core tests", rc, time.time() - t0, out + o + err)
    if m:
        res.failed, res.passed = int(m.group(1)), int(m.group(2)) - int(m.group(1))
    res.failures = [(name, [how]) for name, how in red] if rc else []
    if rc and not res.failures:
        res.failed, res.failures = 1, [("ctest", [(o + err).strip()[-200:]])]
    return res


# ---- report

def check_message(out):
    """The lines of a failed fixed check that say what is wrong."""
    lines = [line.strip() for line in out.splitlines() if line.strip()]
    for i, line in enumerate(lines):
        if line.startswith(("DRIFT", "FAILED", "new type errors")):
            return lines[i:i + 3]
    return lines[-3:]


def exit_code(results, static, not_run=()):
    """1 red; 3 nothing failed, but a part was left out or nothing ran at all; 0 green."""
    if any(res.rc != 0 for res in results) or any(rc != 0 for rc, _ in static.values()):
        return 1
    return 3 if not_run or not (results or static) else 0


def report(results, static, not_run, notes, log, seconds, ref):
    code = exit_code(results, static, not_run)
    word = "RED" if code == 1 else "GREEN" if code == 0 else "INCOMPLETE" if results or static else "NOT TESTED"
    head = [f"check: {word}, {len(results)} test files, {len(static)} fixed checks, {seconds:.0f} s, against {ref[:10]}"]
    for kind, ending in (("node", (".mjs", ".ts", ".js")), ("python", (".py",)), ("shell", (".sh",)), ("core", (" tests", " build"))):
        mine = [res for res in results if res.path.endswith(ending)]
        if mine:
            head.append(f"{kind}: {len(mine)} files, {sum(r.passed for r in mine)} passed, {sum(r.failed for r in mine)} failed, "
                        f"{sum(r.skipped for r in mine)} skipped")
    if static:
        red = [n for n, (rc, _) in static.items() if rc]
        head.append("fixed checks: " + (f"FAILED {', '.join(red)}; " if red else "") + "ok " + ", ".join(n for n in static if n not in red))
    blocks = [[f"FAIL {n}"] + [f"    {z}" for z in static[n][1].splitlines()[:3]] for n in static if static[n][0]]
    blocks += [[f"FAIL {res.path} :: {name}"] + [f"    {z}" for z in text[:2]] for res in results if res.rc for name, text in res.failures]
    foot = []
    flaky = [f"{res.path} :: {n}" for res in results for n in res.flaky]
    if flaky:
        foot.append(f"flaky (green on the second run, counts as green): {'; '.join(flaky[:3])}" + (f"; +{len(flaky) - 3}" if flaky[3:] else ""))
    foot += not_run[:3] + [f"note: {n}" for n in notes[:2]]
    if results:
        foot.append("slowest: " + ", ".join(f"{r.path} {r.seconds:.0f} s" for r in sorted(results, key=lambda r: -r.seconds)[:3]))
    foot.append(f"log: {log}")
    room, middle, shown = LINES - len(head) - len(foot) - 1, [], 0
    for b in blocks:
        if len(middle) + len(b) > room:
            break
        middle += b
        shown += 1
    if shown < len(blocks):
        middle.append(f"+{len(blocks) - shown} more failing, see the log")
    return [line[:220] for line in head + middle + foot]


def file_seconds():
    """-> (remembered, lookup): seconds per file, from earlier calls of any worktree, else the gate's measured ones, else 5."""
    try:
        remembered = json.loads((CACHE / "seconds.json").read_text())
    except (OSError, ValueError):
        remembered = {}
    seed = alles_verteilen.lies_zeiten(DJK / "ui/tests/serial_zeiten.txt")
    return remembered, lambda r: remembered.get(r) or (seed.get(Path(r).name) if r.startswith("djk/ui/") else None) or 5.0


def write_log(results):
    """Remembers the seconds and writes the whole output; keeps the last LOGS logs of this worktree. -> path of the log."""
    folder = CACHE / f"{REPO.name}-{hashlib.sha1(str(REPO).encode()).hexdigest()[:6]}"
    folder.mkdir(parents=True, exist_ok=True)
    remembered = file_seconds()[0]
    remembered.update({res.path: res.seconds for res in results if res.rc == 0 and not res.path.startswith("core ")})
    fresh = CACHE / f"seconds.{os.getpid()}"
    fresh.write_text(json.dumps(remembered, indent=0, sort_keys=True))
    os.replace(fresh, CACHE / "seconds.json")
    log = folder / f"{datetime.datetime.now():%Y-%m-%d_%H-%M-%S}-{os.getpid()}.log"
    log.write_text("".join(f"===== {res.path}  exit {res.rc}  {res.seconds} s\n{res.output}\n" for res in results), errors="replace")
    for old in sorted(folder.glob("*.log"), key=lambda p: p.stat().st_mtime)[:-LOGS]:
        old.unlink(missing_ok=True)
    return log


def inside_box():
    return Path(f"/run/user/{os.getuid()}/boxed").is_dir()


def die_with_caller():
    """SIGTERM for this process when the one that started it dies, so a killed shell leaves no run behind: the running boxes die with check.py
    (bwrap --die-with-parent) and the waiting ones give up."""
    ctypes.CDLL(None).prctl(1, signal.SIGTERM)          # 1: PR_SET_PDEATHSIG


def main(argv=None):
    ap = argparse.ArgumentParser(prog="check.py", description=__doc__.split("\n\n")[0])
    ap.add_argument("files", nargs="*", metavar="FILE")
    for name in ("list", "static", "core"):
        ap.add_argument(f"--{name}", action="store_true")
    args = ap.parse_args(argv)
    t0 = time.time()
    try:
        named = []
        for d in args.files:
            p = next((p.resolve() for p in (Path(d), REPO / d) if p.is_file()), None)
            if p is None or not p.is_relative_to(REPO):
                print(f"check: no such file in this worktree: {d}", file=sys.stderr)
                return 2
            named.append(rel(p))
        ref = schnell.basis(None)
        changed = schnell.geaendert(ref)
        if named:
            sel, changed = select_named(named), named
            fixed = []
        elif args.static:
            sel, fixed = Selection(), list(STATIC)
        else:
            if not changed:
                print(f"check: nothing changed against {ref[:10]}, nothing to run")
                return 0
            sel = select(changed, betroffen.git_zeilen(ref))
            fixed = [n for n in STATIC if n != "typen" or sel.types]
    except SystemExit as e:       # schnell and betroffen report git trouble this way
        print(f"check: {e}", file=sys.stderr)
        return 2

    not_run = []
    if sel.untested:
        more = f", +{len(sel.untested) - 5}" if sel.untested[5:] else ""
        not_run.append(f"NOT RUN no test names or imports: {', '.join(sel.untested[:5])}{more}")
    if sel.compiled:
        core = sel.compiled & {"core", "core-ruhig"}
        others = sorted(sel.compiled - {"core", "core-ruhig"})
        if core and not args.core:
            targets = core_targets(changed)
            not_run.append(f"NOT RUN core tests ({', '.join(targets[:5]) or 'all ctest targets'}{f', +{len(targets) - 5}' if targets[5:] else ''}): "
                           "python3 djk/tools/check.py --core")
        if others:
            not_run.append(f"NOT RUN compiled suites: {', '.join(others)} (check.py does not build them, the run on the runner does)")
    if args.list:
        print(f"check: {len(changed)} paths against {ref[:10]}: {len(sel.tests)} test files")
        for line in sorted(sel.tests) + ([f"fixed checks: {', '.join(fixed)}"] if fixed else []) + not_run + sel.notes:
            print(line)
        return 0

    boxed = inside_box()
    probe = subprocess.run(["bash", str(BOX), "true"], cwd=REPO, capture_output=True, text=True)
    if probe.returncode != 0:
        print(f"check: the test box does not start: {probe.stderr.strip()[-300:]}", file=sys.stderr)
        return 2
    boxes = BOXES
    if boxed or "unboxed" in probe.stderr:       # one network for all files: one at a time
        boxes = 1
        # first: the report cuts the notes, never this one
        sel.notes.insert(0, "no box of its own here: files run one at a time" + (", unsealed" if not boxed else ""))

    seconds = file_seconds()[1]
    done = run_all(sorted(sel.tests) + [f"static:{n}" for n in fixed], seconds, run_box, boxes)
    results = [res for res in done if not res.path.startswith("static:")]
    static = {r.path[7:]: (r.rc, "\n".join(check_message(r.output)) if r.rc else "") for r in done if r.path.startswith("static:")}
    if args.core and sel.compiled & {"core", "core-ruhig"}:
        res = run_core(changed, run_box)
        results.append(res)
        done.append(res)
    try:
        log = write_log(done)
    except OSError as error:
        log = f"not written ({error})"
    print("\n".join(report(results, static, not_run, sel.notes, log, time.time() - t0, ref)))
    return exit_code(results, static, not_run)


if __name__ == "__main__":
    die_with_caller()
    sys.exit(main())
