"""Guard: a test file that no suite of alles.sh runs turns this test red (found 2026-12-27: whole folders of tests no gate ran, nine of them red).

A file counts as run when it is in the file set of a node, pytest or shell suite (check.suite_files over `alles.sh --liste`), is a cargo test below
djk/instruments, or is named by a CMake file of the ctest project it lives in. Everything else needs a line with a reason in tests_without_suite.txt."""
import configparser
import fnmatch
import re
import subprocess
import sys
from pathlib import Path

HIER = Path(__file__).resolve().parent
sys.path.insert(0, str(HIER.parent))
import alles_parts as alles_teile  # noqa: E402
import betroffen  # noqa: E402
import check  # noqa: E402

REPO = HIER.parents[2]
AUSNAHMEN = HIER / "tests_without_suite.txt"
TESTNAME = betroffen.TEST_NAME_RX
# ctest projects alles.sh builds (core, core-hand, core-dsp, link, previewer, fallback)
CTEST_PROJECTS = ("djk/core", "djk/link", "djk/previewer", "djk/fallback")


def all_test_files():
    out = subprocess.run(["git", "-C", str(REPO), "ls-files", "-co", "--exclude-standard"], capture_output=True, text=True, check=True).stdout
    return sorted(r for r in out.splitlines() if TESTNAME.search(Path(r).name) and "node_modules" not in r.split("/") and (REPO / r).is_file())


def suite_names():
    out = subprocess.run(["bash", str(REPO / "djk/tools/alles.sh"), "--liste"], capture_output=True, text=True, check=True).stdout
    return {re.sub(r"^(mock_core|py-contract|py-tools|hand)-\d$", r"\1", s) for s in out.split()}


def pytest_collects(suite, folder, path):
    """A part suite runs the files of its pattern in alles_parts.py; a folder with `testpaths` in pytest.ini collects only below them."""
    base = suite[3:]
    if f"py-{base}" in alles_teile.TEILE:
        sub, pattern = alles_teile.TEILE[f"py-{base}"][:2]
        return path in set((folder if sub == base else REPO / "djk" / sub).glob(pattern))
    ini = configparser.ConfigParser(interpolation=None)
    ini.read(folder / "pytest.ini")
    roots = ini.get("pytest", "testpaths", fallback="").split()
    return not roots or any(path.is_relative_to(folder / r) for r in roots)


def collected():
    """Every file a node, pytest or shell suite runs; a pytest suite collects what its folder holds, the quiet suites what tests/ruhig.txt lists."""
    files = set()
    for s in suite_names():
        folder = check.betroffen.suite_ordner(s)
        if s.endswith("-ruhig") and folder:
            files |= {f"{folder.relative_to(REPO)}/tests/{n}" for n in check.alles_verteilen.lies_ruhig(folder / "tests/ruhig.txt")}
        ran = (None if s in check.COMPILED else check.suite_files(s)) or []
        if s.startswith("py-") and s != "py-loose":
            ran = [r for r in ran if pytest_collects(s, folder, REPO / r)]
        files |= set(ran)
    return files


def run_by_ctest(rel):
    """A CMake file above the test, inside its ctest project, globs it (file(GLOB ... <dir>/tests/test_*.cpp)) or names it."""
    project = next((p for p in CTEST_PROJECTS if rel.startswith(p + "/")), None)
    if not project:
        return False
    stem = re.compile(r"(?<![A-Za-z0-9_])" + re.escape(Path(rel).stem) + r"(?![A-Za-z0-9_])")
    for folder in Path(rel).parents:
        cmake = REPO / folder / "CMakeLists.txt"
        if cmake.is_file():
            text = "\n".join(p.read_text(errors="ignore") for p in [cmake, *sorted((REPO / folder / "cmake").glob("*.cmake"))])
            if stem.search(text) or any(fnmatch.fnmatch(rel, f"{folder}/tests/{g}") for g in re.findall(r"/tests/(test_[A-Za-z0-9_]*\*\.cpp)", text)):
                return True
        if folder.as_posix() == project:
            break
    return False


def exceptions():
    lines = (z.strip() for z in AUSNAHMEN.read_text().splitlines())
    return dict(z.split(None, 1) if len(z.split(None, 1)) == 2 else (z, "") for z in lines if z and not z.startswith("#"))


def without_suite():
    run = collected()
    return [r for r in all_test_files() if r not in run and not (r.startswith("djk/instruments/") and r.endswith(".rs")) and not run_by_ctest(r)]


def test_every_test_file_is_run_by_a_suite_or_has_a_reason():
    allowed = exceptions()
    fehlt = [r for r in without_suite() if not any(fnmatch.fnmatch(r, m) for m in allowed)]
    assert not fehlt, "no suite of djk/tools/alles.sh runs these test files; wire them in (or give a reason in tools/tests/tests_without_suite.txt):\n" + "\n".join(fehlt)


def test_every_exception_has_a_reason_and_still_names_a_file_no_suite_runs():
    orphans = without_suite()
    for muster, grund in exceptions().items():
        assert grund, f"{muster}: no reason"
        assert any(fnmatch.fnmatch(r, muster) for r in orphans), f"{muster}: matches no unrun test file, remove the line"


def test_the_noten_tests_are_registered():
    """A subdirectory added before enable_testing() builds its tests and registers none."""
    text = (REPO / "djk/core/CMakeLists.txt").read_text()
    assert -1 < text.find("\nenable_testing()") < text.find("add_subdirectory(${CMAKE_CURRENT_SOURCE_DIR}/noten noten)")
