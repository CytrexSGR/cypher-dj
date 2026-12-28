"""What betroffen.py and check.py choose for the suites wired on 2026-12-27: the Python tests of modular_dsp, the loose pytest files, the panel tests,
and the guard against test files that no suite runs. The names are imported into betroffen.py; use them from there."""
import fnmatch
import re
import subprocess
from pathlib import Path

import fast as schnell

REPO = schnell.REPO
# Programs with a CMake project of their own (cmake -S djk/<name>, ctest there; the suite carries the folder's name). Nothing of djk/core links them, so a CMake
# change in them reaches only their own suite. Their sources and tests are chosen by path prefix (djk/previewer/laeufe holds measurement runs, not tests).
EIGENE_PROGRAMME = ("djk/link/", "djk/previewer/", "djk/fallback/")
MODULAR = "djk/instruments/modular_dsp/"
MODULAR_PRESETS = "djk/ui/presets/factory/modular/"
LOOSE_LIST = "djk/tools/pytest_loose.txt"


# The guard against test files no suite runs (djk/tools/tests/test_every_test_has_a_suite.py) has to see a new test file in the quick run already:
# such a file selects no suite of its own. TEST_NAME_RX is what the guard calls a test file.
GUARD_TEST = "djk/tools/tests/test_every_test_has_a_suite.py"
GUARD_EXCEPTIONS = "djk/tools/tests/tests_without_suite.txt"
TEST_NAME_RX = re.compile(r"(^test_.*\.(py|sh|c|cpp)$)|(_test\.(py|cpp)$)|(\.test\.(ts|mjs|js)$)")


def ausnahme_muster():
    """The path patterns of the guard's exception list."""
    liste = REPO / GUARD_EXCEPTIONS
    zeilen = liste.read_text().splitlines() if liste.exists() else []
    return [z.split()[0] for z in zeilen if z.strip() and not z.lstrip().startswith("#")]


def waechter_noetig(pfade, ref=None):
    """True when this change can leave a test file without a suite: a test file that ref (default: merge base with origin/main) does not have, a
    deleted one that has an exception line, or a change to a list that says what runs (pytest_loose.txt, the exceptions, a CMake file of a ctest
    project). Without a readable base every test file counts as new."""
    if not (REPO / GUARD_TEST).is_file():
        return False
    for rel in pfade:
        if rel in (LOOSE_LIST, GUARD_EXCEPTIONS) or (Path(rel).name == "CMakeLists.txt" and rel.startswith(("djk/core/",) + EIGENE_PROGRAMME)):
            return True
    tests = [r for r in pfade if TEST_NAME_RX.search(Path(r).name) and "node_modules" not in r.split("/")]
    if any(fnmatch.fnmatch(r, m) for r in tests if not (REPO / r).is_file() for m in ausnahme_muster()):
        return True
    da = [r for r in tests if (REPO / r).is_file()]
    if not da:
        return False
    git = ["git", "-C", str(REPO)]
    if ref is None:
        basis = subprocess.run([*git, "merge-base", "HEAD", "origin/main"], capture_output=True, text=True)
        ref = basis.stdout.strip() if basis.returncode == 0 else None
    if not ref:
        return True
    alt = subprocess.run([*git, "ls-tree", "-r", "--name-only", ref, "--", *da], capture_output=True, text=True)
    return alt.returncode != 0 or not set(da) <= set(alt.stdout.splitlines())


def loose_tests():
    """The pytest files of suite py-loose, relative to djk/."""
    liste = REPO / LOOSE_LIST
    zeilen = liste.read_text().splitlines() if liste.exists() else []
    return [z.strip() for z in zeilen if z.strip() and not z.startswith("#")]


def loose_wahl(rel):
    """True when a changed path is the list itself, a file on it, or the module beside such a test (x.py for test_x.py)."""
    if rel == LOOSE_LIST:
        return True
    p = Path(rel)
    for t in loose_tests():
        q = Path("djk") / t
        if p == q or (p.suffix == ".py" and p.name == q.name.removeprefix("test_") and p.parent in (q.parent, q.parent.parent)):
            return True
    return False


def paneel_datei(rel):
    """A front panel (paneele/<graph>.json) of the modular instruments, or a builder that writes one."""
    if not rel.startswith(MODULAR):
        return False
    rest = rel[len(MODULAR):]
    if rest.startswith("paneele/") and rest.endswith(".json"):
        return True
    if "/" in rest or not (rest.startswith("bau") and rest.endswith(".py")):
        return False
    pfad = REPO / rel
    return not pfad.exists() or "paneele" in pfad.read_text(errors="ignore")


def modular_datei(rel):
    """A file the Python tests of modular_dsp read: its builders and data (not the Rust crate, that is the instruments suite) and the presets they write."""
    return rel.startswith((MODULAR, MODULAR_PRESETS)) and not rel.endswith((".md", ".rs", ".toml"))


def panel_tests():
    tests = schnell.DJK / "ui/tests"
    return set(tests.glob("panel*.test.mjs")) | {tests / "devices_vollstaendig.test.mjs"}
