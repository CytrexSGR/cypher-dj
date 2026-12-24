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
the whole output is in ~/.cache/cypherdj-check/ (the last 10 per worktree). Exit 0 green, 1 red, 2 usage or environment.
"""
import argparse
import concurrent.futures
import contextlib
import dataclasses
import datetime
import functools
import hashlib
import json
import os
import re
import shlex
import shutil
import subprocess
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import alles_verteilen  # noqa: E402
import betroffen  # noqa: E402
import fast as schnell  # noqa: E402

REPO, DJK = schnell.REPO, schnell.DJK
BOX = DJK / "tools/test_box.sh"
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
class Auswahl:
    tests: set = dataclasses.field(default_factory=set)        # test files, relative to the repo
    typen: bool = False
    uebersetzt: set = dataclasses.field(default_factory=set)   # suites that need a build
    hinweise: list = dataclasses.field(default_factory=list)


def rel(path):
    return Path(path).relative_to(REPO).as_posix()


def suite_dateien(suite):
    """Test files of a node, pytest or shell suite that runs whole (the file sets of alles.sh); None for a suite that is none of those."""
    if suite == "start-sh":
        return sorted(rel(p) for p in (DJK / "start/tests").glob("test_*.sh"))
    ordner = DJK / "generator" if suite == "generator-ruhig" else betroffen.suite_ordner(suite)
    if ordner is None:
        return None
    if suite.startswith("py-"):
        return sorted(rel(p) for p in schnell.test_dateien(ordner, "test_*.py") if ".venv" not in p.parts)
    ruhig = {f"tests/{n}" for n in alles_verteilen.lies_ruhig(ordner / "tests/ruhig.txt")}
    if suite == "generator-ruhig":
        return sorted(rel(ordner / n) for n in ruhig)
    muster = "*.test.ts" if suite in ("conductor", "player_cli") else "*.test.mjs"
    files = [p for p in (ordner / "tests").glob(muster) if p.relative_to(ordner).as_posix() not in ruhig]
    if suite == "conductor":
        files += (DJK / "announcement/tests").glob(muster)
    return sorted(rel(p) for p in files)


@contextlib.contextmanager
def gemerkt():
    """The selection functions are made for one call per gate job and walk the imports of every test once per changed file. Here their two hot
    spots are remembered while one selection runs: the same result, a fraction of the time."""
    alt = schnell.importiert_transitiv, schnell.test_dateien
    schnell.importiert_transitiv, schnell.test_dateien = functools.cache(alt[0]), functools.cache(alt[1])
    try:
        yield
    finally:
        schnell.importiert_transitiv, schnell.test_dateien = alt


@gemerkt()
def waehle(dateien, zeilen_fn=None):
    """The selection for changed paths: the plan of the quick run of the gate, expanded to files."""
    a = Auswahl()
    plan = lambda d: betroffen.plane(d, zeilen_fn=zeilen_fn, auswahl_fn=betroffen.auswahl_schmal)
    gruende, suites, datei, _ = plan(dateien)
    if gruende:
        # the gate runs every suite for this change; here: the plan of the rest, and the tests that name or import what escalated
        a.hinweise.append(f"the big run tests everything for this change ({gruende[0][:110]}); here only the tests that name or import it")
        offen = [r for r in dateien if betroffen.eskalation(r)]
        rest = [r for r in dateien if r not in offen]
        g2, suites, datei, _ = plan(rest)
        if g2:
            suites, datei, offen = set(), {}, list(dateien)
        node, py, kern, _ = betroffen.auswahl_schmal(offen)
        for ts in list(node.values()) + list(py.values()) + list(betroffen.py_tests_die_nennen({Path(r).name for r in offen} or {"-"}).values()):
            a.tests |= {rel(t) for t in ts}
        a.uebersetzt |= {"core"} if kern else set()
    a.typen = "typen" in suites or any(betroffen.typen_datei(r) for r in dateien)
    for s in sorted(suites - {"typen"}):
        files = None if s in COMPILED else suite_dateien(s)
        if files is None:
            a.uebersetzt.add(s)
        a.tests |= set(files or [])
    for s, namen in datei.items():
        ordner = DJK / "generator" if s == "generator-ruhig" else betroffen.suite_ordner(s)
        a.tests |= {os.path.relpath(ordner / n, REPO) for n in namen}
    a.tests = {t for t in a.tests if (REPO / t).is_file()}
    return a


def waehle_dateien(dateien):
    a = Auswahl()
    for r in dateien:
        if schnell.ist_test(Path(r)) and r.startswith("djk/core/"):
            a.uebersetzt.add("core")           # a ctest source or script: it runs through ctest, with --core
        elif schnell.ist_test(Path(r)) and r.endswith((".py", ".mjs", ".ts", ".js", ".sh")):
            a.tests.add(r)
        else:
            b = waehle([r])
            a.tests |= b.tests
            a.uebersetzt |= b.uebersetzt | ({"core"} if r.startswith("djk/core/") else set())
            a.hinweise += b.hinweise
    return a


def kern_ziele(dateien):
    """ctest targets (test sources of djk/core) whose name or text carries the stem of a changed core file."""
    staemme = {Path(r).name.split(".")[0] for r in dateien if r.startswith("djk/core/")}
    quellen = {p: p.read_text(errors="ignore") for p in (DJK / "core/tests").rglob("test_*.cpp")}
    ziele = set()
    for s in staemme:
        rx = re.compile(r"(?<![A-Za-z0-9_])" + re.escape(s) + r"(?![A-Za-z0-9_])")
        ziele |= {p.stem for p, text in quellen.items() if s in p.stem or (len(s) >= 4 and rx.search(text))}
    return sorted(ziele)


# ---- how a file starts

def hauptordner():
    """The main checkout of this worktree: it holds the Python environments the worktrees share."""
    return Path(schnell.git("rev-parse", "--path-format=absolute", "--git-common-dir").strip()).parent


def interpreter(bereich):
    if bereich == "carla":
        return "python3"
    wahl = [os.environ.get("CYPHERDJ_PYTHON")]
    orte = ("cues/venv-mik", "djk/workshop/.venv") if bereich == "key_energy" else ("djk/workshop/.venv",)
    haupt = hauptordner()
    wahl += [str(basis / o / "bin/python") for o in orte for basis in (REPO, haupt)]
    return next((p for p in wahl if p and Path(p).exists()), sys.executable)


def ui_liste(name):
    return alles_verteilen.lies_ruhig(DJK / "ui/tests" / name)


def ist_ruhig(r):
    for ordner in ("djk/ui/tests/", "djk/generator/tests/"):
        if r.startswith(ordner):
            return r[len(ordner):] in alles_verteilen.lies_ruhig(REPO / ordner / "ruhig.txt")
    return False


def lauf_von(r):
    """(folder, command, environment) of a test file or of a fixed check (`static:<name>`), with the settings the gate gives its suite."""
    if r.startswith("static:"):
        return REPO, STATIC[r[7:]], {"CYPHERDJ_PYTHON": interpreter("workshop")} if r == "static:pins" else {}
    p, env = REPO / r, {}
    if r.endswith(".py"):
        ordner = schnell.bereich(r)[1]
        if ordner.name == "carla":
            env["CYPHERDJ_TEST_INSTANZ"] = "f"
        return ordner, [interpreter(ordner.name), "-m", "pytest", "-q", "-rfE", "-p", "no:cacheprovider", p.relative_to(ordner).as_posix()], env
    if r.endswith(".sh"):
        return p.parent, ["env", "-u", "DJK_INTEGRATION_INSTANZ", "bash", p.name], env
    ordner = schnell.wurzel_von(p) or DJK / "conductor"       # announcement/tests run from the conductor
    if ordner == DJK / "hand":
        env["CYPHERDJ_TEST_INSTANZ"] = "g"
    if ordner == DJK / "ui":
        seriell = alles_verteilen.lies_serial(DJK / "ui/tests/serial.txt")
        if p.name in ui_liste("ruhig.txt"):
            env.update(CYPHERDJ_TEST_INSTANZ="h", CYPHERDJ_STAPEL_INSTANZ="i")
        elif p.name in seriell:
            fest = alles_verteilen.lies_fest(DJK / "ui/tests/serial_instanz.txt").get(p.name, "h")
            env.update(CYPHERDJ_TEST_INSTANZ=fest, CYPHERDJ_STAPEL_INSTANZ="i", CYPHERDJ_QUITTUNG_KAPPE_MS="1000")
    return ordner, ["node", "--test", "--test-force-exit", "--test-timeout=600000", "--test-reporter=tap", os.path.relpath(p, ordner)], env


# ---- reading results

def lies_node(aus):
    """(passed, failed, skipped, [(test, message lines)]) of a TAP output of node --test."""
    zahl = {k: int(v) for k, v in re.findall(r"^# (pass|fail|cancelled|skipped) (\d+)", aus, re.M)}
    zeilen, fehler = aus.splitlines(), []
    for i, z in enumerate(zeilen):
        m = re.match(r"^(\s*)not ok \d+ - (.*)$", z)
        if not m or re.search(r"# (TODO|SKIP)", m.group(2)):
            continue
        block = []
        for y in zeilen[i + 1:]:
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
            text = [y.lstrip("# ") for y in zeilen if y.startswith("# ") and "Error" in y] or text
        fehler.append((m.group(2), [t for t in text if t][:2]))
    return zahl.get("pass", 0), zahl.get("fail", 0) + zahl.get("cancelled", 0), zahl.get("skipped", 0), fehler


def lies_pytest(aus):
    summe = [z for z in aus.splitlines() if re.search(r"\d+ (passed|failed|skipped|errors?|deselected)\b.* in [\d.]+", z)]
    zahl = {k: int(v) for v, k in re.findall(r"(\d+) (passed|failed|skipped|error)", summe[-1])} if summe else {}
    fehler = []
    for art, wo, text in re.findall(r"^(FAILED|ERROR) (\S+)(?: - (.*))?$", aus, re.M):
        fehler.append((wo.split("::", 1)[-1], [text] if text else []))
    return zahl.get("passed", 0), zahl.get("failed", 0) + zahl.get("error", 0), zahl.get("skipped", 0), fehler


@dataclasses.dataclass
class Ergebnis:
    path: str
    rc: int
    seconds: float
    output: str
    passed: int = 0
    failed: int = 0
    skipped: int = 0
    failures: list = dataclasses.field(default_factory=list)
    flaky: list = dataclasses.field(default_factory=list)


def ergebnis(r, rc, seconds, aus):
    e = Ergebnis(r, rc, seconds, aus)
    ende = [z for z in aus.splitlines() if z.strip()][-3:]
    if r.startswith("static:"):
        return e
    if r.endswith(".py"):
        e.passed, e.failed, e.skipped, e.failures = lies_pytest(aus)
        e.rc = 0 if rc == 5 else rc          # 5: every test of the file is deselected (markers gpu, cpu_modell)
    elif r.endswith(".sh"):
        if rc == 77 or (rc == 2 and "explicit test instance" in aus):
            e.rc, e.skipped = 0, 1
        else:
            e.passed = int(rc == 0)
    else:
        e.passed, e.failed, e.skipped, e.failures = lies_node(aus)
    if e.rc != 0:
        e.failed = max(e.failed, 1)
        e.failures = e.failures or [("(whole file)", ende)]
    return e


# ---- running

def buendle(rels, sek, klein=10.0, voll=30.0, hoechstens=12):
    """Boxes for the files, the longest first: a file from `klein` seconds on has its own, smaller ones share one up to `voll` seconds."""
    packs, offen = [], []
    for r in sorted(rels, key=lambda r: (-sek(r), r)):
        if sek(r) >= klein:
            packs.append([r])
            continue
        offen.append(r)
        if sum(map(sek, offen)) >= voll or len(offen) >= hoechstens:
            packs.append(offen)
            offen = []
    packs += [offen] if offen else []
    return sorted(packs, key=lambda p: -sum(map(sek, p)))


def skript(paket, marke):
    teile = []
    for i, r in enumerate(paket):
        ordner, befehl, env = lauf_von(r)
        setzen = " ".join(f"{k}={shlex.quote(v)}" for k, v in env.items())
        teile.append(f'echo "{marke} begin {i} ${{EPOCHREALTIME/,/.}}"\n'
                     f"T=$(mktemp -d)\n"
                     f"( cd {shlex.quote(str(ordner))} && TMPDIR=$T {setzen} exec timeout -k 30 {FILE_TIMEOUT} {shlex.join(befehl)} ) 2>&1 < /dev/null\n"
                     f'rc=$?; rm -rf "$T"; echo; echo "{marke} end {i} $rc ${{EPOCHREALTIME/,/.}}"')
    return "\n".join(teile) + "\n"


def kasten(script, mem):
    r = subprocess.run(["bash", str(BOX), "-m", mem, "--", "bash", "-c", script], cwd=REPO, capture_output=True, text=True, errors="replace")
    return r.returncode, r.stdout, r.stderr


def lauf_paket(paket, box):
    marke = f"@@check-{os.getpid()}-{time.monotonic_ns()}"
    mem = "6G" if any(r == "static:typen" or r.startswith("djk/workshop/") for r in paket) else "3G"
    t0 = time.time()
    rc, aus, err = box(skript(paket, marke), mem)
    out = []
    for i, r in enumerate(paket):
        m = re.search(rf"^{marke} begin {i} ([\d.]+)\n(.*?)(?:\n)?^{marke} end {i} (\d+) ([\d.]+)$", aus, re.M | re.S)
        if m:
            out.append(ergebnis(r, int(m.group(3)), round(float(m.group(4)) - float(m.group(1)), 2), m.group(2)))
        else:
            text = f"did not finish: the box ended with {rc} {err.strip()[-200:]}"
            out.append(Ergebnis(r, rc or 1, round(time.time() - t0, 2), aus + err, failed=1, failures=[("(whole file)", [text])]))
    return out


def fahre(rels, sek, box=kasten, boxes=BOXES):
    """Runs the files (and static checks): at most `boxes` boxes at once, the quiet ones alone at the end, a red test file once more alone."""
    ruhig = sorted(r for r in rels if ist_ruhig(r))
    with concurrent.futures.ThreadPoolExecutor(boxes) as pool:
        out = [e for es in pool.map(lambda p: lauf_paket(p, box), buendle([r for r in rels if r not in ruhig], sek)) for e in es]
    out += [e for r in ruhig for e in lauf_paket([r], box)]
    rot = [i for i, e in enumerate(out) if e.rc != 0 and not e.path.startswith("static:")]
    if len(rot) <= RERUN_MAX:
        for i in rot:
            zweit = lauf_paket([out[i].path], box)[0]
            if zweit.rc == 0:
                zweit.flaky = [name for name, _ in out[i].failures]
            zweit.output = f"{out[i].output}\n--- second run, alone ---\n{zweit.output}"
            out[i] = zweit
    return out


def kern_lauf(dateien, box):
    """Builds the affected core tests outside the box (ccache) and runs them inside. -> Ergebnis."""
    bau, t0 = DJK / "core/build-own", time.time()
    kappe = ["systemd-run", "--user", "--scope", "--quiet", "-p", "MemoryMax=8G"] if shutil.which("systemd-run") else []
    kappe += ["nice", "-n", "19"]
    aus = ""
    for befehl in (["cmake", "-S", str(DJK / "core"), "-B", str(bau), "-G", "Ninja", "-DCMAKE_BUILD_TYPE=Release"], None):
        if befehl is None:
            vorhanden = schnell.ninja_ziele(subprocess.run(["ninja", "-C", str(bau), "-t", "targets", "all"], capture_output=True, text=True).stdout)
            ziele = [z for z in kern_ziele(dateien) if z in vorhanden]
            befehl = ["ninja", "-C", str(bau), "-j6", *ziele]
        r = subprocess.run(kappe + befehl, capture_output=True, text=True, errors="replace")
        aus += r.stdout + r.stderr
        if r.returncode != 0:
            fehler = [z for z in aus.splitlines() if "error" in z.lower()][:2]
            return Ergebnis("core build", r.returncode, time.time() - t0, aus, failed=1, failures=[("build", fehler)])
    wahl = ["-R", "^(" + "|".join(ziele) + ")(_.*)?$"] if ziele else []
    test = ["ctest", "--test-dir", str(bau), "-j4", "--timeout", "300", "--output-on-failure", "--no-tests=error", "-LE", "langsam|pipewire", *wahl]
    rc, o, err = box(shlex.join(test), "8G")
    m = re.search(r"(\d+) tests failed out of (\d+)", o)
    rot = re.findall(r"^\s*\d+ - (\S+) \((.*)\)", o, re.M)
    e = Ergebnis("core tests", rc, time.time() - t0, aus + o + err)
    if m:
        e.failed, e.passed = int(m.group(1)), int(m.group(2)) - int(m.group(1))
    e.failures = [(name, [wie]) for name, wie in rot] if rc else []
    if rc and not e.failures:
        e.failed, e.failures = 1, [("ctest", [(o + err).strip()[-200:]])]
    return e


# ---- report

def meldung(aus):
    """The lines of a failed fixed check that say what is wrong."""
    zeilen = [z.strip() for z in aus.splitlines() if z.strip()]
    for i, z in enumerate(zeilen):
        if z.startswith(("DRIFT", "FAILED", "new type errors")):
            return zeilen[i:i + 3]
    return zeilen[-3:]


def rueckgabe(results, static):
    return int(any(e.rc != 0 for e in results) or any(rc != 0 for rc, _ in static.values()))


def bericht(results, static, offen, hinweise, log, seconds, ref):
    wort = "RED" if rueckgabe(results, static) else "GREEN"
    kopf = [f"check: {wort}, {len(results)} test files, {len(static)} fixed checks, {seconds:.0f} s, against {ref[:10]}"]
    for art, endung in (("node", (".mjs", ".ts", ".js")), ("python", (".py",)), ("shell", (".sh",)), ("core", (" tests", " build"))):
        es = [e for e in results if e.path.endswith(endung)]
        if es:
            kopf.append(f"{art}: {len(es)} files, {sum(e.passed for e in es)} passed, {sum(e.failed for e in es)} failed, "
                        f"{sum(e.skipped for e in es)} skipped")
    if static:
        rot = [n for n, (rc, _) in static.items() if rc]
        kopf.append("fixed checks: " + (f"FAILED {', '.join(rot)}; " if rot else "") + "ok " + ", ".join(n for n in static if n not in rot))
    bloecke = [[f"FAIL {n}"] + [f"    {z}" for z in static[n][1].splitlines()[:3]] for n in static if static[n][0]]
    bloecke += [[f"FAIL {e.path} :: {name}"] + [f"    {z}" for z in text[:2]] for e in results if e.rc for name, text in e.failures]
    fuss = []
    flaky = [f"{e.path} :: {n}" for e in results for n in e.flaky]
    if flaky:
        fuss.append(f"flaky (green on the second run, counts as green): {'; '.join(flaky[:3])}" + (f"; +{len(flaky) - 3}" if flaky[3:] else ""))
    fuss += offen[:3] + [f"note: {h}" for h in hinweise[:2]]
    if results:
        fuss.append("slowest: " + ", ".join(f"{e.path} {e.seconds:.0f} s" for e in sorted(results, key=lambda e: -e.seconds)[:3]))
    fuss.append(f"log: {log}")
    platz, mitte, gezeigt = LINES - len(kopf) - len(fuss) - 1, [], 0
    for b in bloecke:
        if len(mitte) + len(b) > platz:
            break
        mitte += b
        gezeigt += 1
    if gezeigt < len(bloecke):
        mitte.append(f"+{len(bloecke) - gezeigt} more failing, see the log")
    return [z[:220] for z in kopf + mitte + fuss]


def sekunden():
    """-> (remembered, lookup): seconds per file, from earlier calls of any worktree, else the gate's measured ones, else 5."""
    try:
        gemerkt = json.loads((CACHE / "seconds.json").read_text())
    except (OSError, ValueError):
        gemerkt = {}
    saat = alles_verteilen.lies_zeiten(DJK / "ui/tests/serial_zeiten.txt")
    return gemerkt, lambda r: gemerkt.get(r) or (saat.get(Path(r).name) if r.startswith("djk/ui/") else None) or 5.0


def schreibe(results):
    """Remembers the seconds and writes the whole output; keeps the last LOGS logs of this worktree. -> path of the log."""
    ordner = CACHE / f"{REPO.name}-{hashlib.sha1(str(REPO).encode()).hexdigest()[:6]}"
    ordner.mkdir(parents=True, exist_ok=True)
    gemerkt = sekunden()[0]
    gemerkt.update({e.path: e.seconds for e in results if e.rc == 0 and not e.path.startswith("core ")})
    neu = CACHE / f"seconds.{os.getpid()}"
    neu.write_text(json.dumps(gemerkt, indent=0, sort_keys=True))
    os.replace(neu, CACHE / "seconds.json")
    log = ordner / f"{datetime.datetime.now():%Y-%m-%d_%H-%M-%S}-{os.getpid()}.log"
    log.write_text("".join(f"===== {e.path}  exit {e.rc}  {e.seconds} s\n{e.output}\n" for e in results), errors="replace")
    for alt in sorted(ordner.glob("*.log"), key=lambda p: p.stat().st_mtime)[:-LOGS]:
        alt.unlink(missing_ok=True)
    return log


def main(argv=None):
    ap = argparse.ArgumentParser(prog="check.py", description=__doc__.split("\n\n")[0])
    ap.add_argument("dateien", nargs="*", metavar="FILE")
    for name in ("list", "static", "core"):
        ap.add_argument(f"--{name}", action="store_true")
    a = ap.parse_args(argv)
    t0 = time.time()
    try:
        genannt = []
        for d in a.dateien:
            p = next((p.resolve() for p in (Path(d), REPO / d) if p.is_file()), None)
            if p is None or not p.is_relative_to(REPO):
                print(f"check: no such file in this worktree: {d}", file=sys.stderr)
                return 2
            genannt.append(rel(p))
        ref = schnell.basis(None)
        geaendert = schnell.geaendert(ref)
        if genannt:
            wahl, geaendert = waehle_dateien(genannt), genannt
            fest = []
        elif a.static:
            wahl, fest = Auswahl(), list(STATIC)
        else:
            if not geaendert:
                print(f"check: nothing changed against {ref[:10]}, nothing to run")
                return 0
            wahl = waehle(geaendert, betroffen.git_zeilen(ref))
            fest = [n for n in STATIC if n != "typen" or wahl.typen]
    except SystemExit as e:       # schnell and betroffen report git trouble this way
        print(f"check: {e}", file=sys.stderr)
        return 2

    offen = []
    if wahl.uebersetzt:
        kern = wahl.uebersetzt & {"core", "core-ruhig"}
        andere = sorted(wahl.uebersetzt - {"core", "core-ruhig"})
        if kern and not a.core:
            ziele = kern_ziele(geaendert)
            offen.append(f"NOT RUN core tests ({', '.join(ziele[:5]) or 'all ctest targets'}{f', +{len(ziele) - 5}' if ziele[5:] else ''}): "
                         "python3 djk/tools/check.py --core")
        if andere:
            offen.append(f"NOT RUN compiled suites: bash djk/tools/alles.sh --nur {','.join(andere)}")
    if a.list:
        print(f"check: {len(geaendert)} paths against {ref[:10]}: {len(wahl.tests)} test files")
        for zeile in sorted(wahl.tests) + ([f"fixed checks: {', '.join(fest)}"] if fest else []) + offen + wahl.hinweise:
            print(zeile)
        return 0

    boxed = Path(f"/run/user/{os.getuid()}/boxed").is_dir()
    probe = subprocess.run(["bash", str(BOX), "true"], cwd=REPO, capture_output=True, text=True)
    if probe.returncode != 0:
        print(f"check: the test box does not start: {probe.stderr.strip()[-300:]}", file=sys.stderr)
        return 2
    boxes = BOXES
    if boxed or "unboxed" in probe.stderr:       # one network for all files: one at a time
        boxes = 1
        wahl.hinweise.append("no box of its own here: files run one at a time" + (", unsealed" if not boxed else ""))

    gemerkt, sek = sekunden()
    alle = fahre(sorted(wahl.tests) + [f"static:{n}" for n in fest], sek, kasten, boxes)
    results = [e for e in alle if not e.path.startswith("static:")]
    static = {e.path[7:]: (e.rc, "\n".join(meldung(e.output)) if e.rc else "") for e in alle if e.path.startswith("static:")}
    if a.core and wahl.uebersetzt & {"core", "core-ruhig"}:
        e = kern_lauf(geaendert, kasten)
        results.append(e)
        alle.append(e)
    try:
        log = schreibe(alle)
    except OSError as fehler:
        log = f"not written ({fehler})"
    print("\n".join(bericht(results, static, offen, wahl.hinweise, log, time.time() - t0, ref)))
    return rueckgabe(results, static)


if __name__ == "__main__":
    sys.exit(main())
