"""alles_parts.py: the parts of the long suites are disjoint, cover exactly the files of the suite, keep hand's instance files in part 1."""
import re
import subprocess
import sys
from pathlib import Path

import pytest

TOOLS = Path(__file__).resolve().parents[1]
REPO = TOOLS.parents[1]
sys.path.insert(0, str(TOOLS))
import alles_parts as at  # noqa: E402


def glob_dateien(basis):
    ordner, muster, _ = at.TEILE[basis]
    return sorted(str(p.relative_to(REPO / "djk" / ordner)) for p in (REPO / "djk" / ordner).glob(muster))


@pytest.mark.parametrize("basis", sorted(at.TEILE))
def test_parts_are_disjoint_and_cover_the_glob(basis):
    teile = [at.teil_dateien(t) for t in at.teilnamen(basis)]
    alle = [d for t in teile for d in t]
    assert all(teile), "a part without a file would run everything"
    assert len(alle) == len(set(alle))
    assert sorted({d.split("::")[0] for d in alle}) == glob_dateien(basis)   # a `file::Class` unit stands for its file


def test_hand_pins_the_instance_files_to_part_1():
    z = at.lies_zeiten(TOOLS / "teile_zeiten.txt")
    pins = [d for d in glob_dateien("hand") if re.search(r"instanz|INSTANZ|durchstich_|support/mediathek\.mjs", (REPO / "djk/hand" / d).read_text(errors="ignore"))]
    assert pins and set(pins) <= set(at.teil_dateien("hand-1"))
    assert not set(pins) & set(at.teil_dateien("hand-2"))
    assert z["hand"]["tests/hand_mcp.test.mjs"] > 0


def test_greedy_is_balanced_and_a_tie_goes_to_the_lower_part(tmp_path):
    (tmp_path / "djk/contract/mock_core/tests").mkdir(parents=True)
    zt = tmp_path / "z.txt"
    zt.write_text("mock_core 100 tests/a.test.mjs\nmock_core 60 tests/b.test.mjs\nmock_core 60 tests/c.test.mjs\nmock_core 40 tests/d.test.mjs\n")
    z = at.lies_zeiten(zt)
    assert at.verteile("mock_core", ["tests/a.test.mjs", "tests/b.test.mjs", "tests/c.test.mjs", "tests/d.test.mjs"], z, tmp_path) == \
        [["tests/a.test.mjs"], ["tests/b.test.mjs", "tests/d.test.mjs"], ["tests/c.test.mjs"]]
    # an unknown file counts 5 s: it goes to the lightest part
    assert at.verteile("mock_core", ["tests/x.test.mjs"], z, tmp_path)[0] == ["tests/x.test.mjs"]


def test_node_id_units_replace_their_file(tmp_path):
    (tmp_path / "djk/tools/tests").mkdir(parents=True)
    for n in ("test_a.py", "test_b.py"):
        (tmp_path / "djk/tools/tests" / n).write_text("")
    zt = tmp_path / "z.txt"
    zt.write_text("py-tools 500 tests/test_a.py::TestX\npy-tools 400 tests/test_a.py::TestY\npy-tools 10 tests/test_b.py\n")
    z = at.lies_zeiten(zt)
    assert at.einheiten("py-tools", tmp_path, z) == ["tests/test_a.py::TestX", "tests/test_a.py::TestY", "tests/test_b.py"]
    assert at.verteile("py-tools", at.einheiten("py-tools", tmp_path, z), z, tmp_path, 2) == [["tests/test_a.py::TestX"], ["tests/test_a.py::TestY", "tests/test_b.py"]]


def test_erweitere_without_a_selection_file_gives_all_parts_and_keeps_part_names():
    assert at.erweitere("core hand py-tools-2 mock_core") == "core hand-1 hand-2 py-tools-2 mock_core-1 mock_core-2 mock_core-3"
    assert at.erweitere("hand-2 hand") == "hand-2 hand-1"   # no duplicate
    assert at.erweitere("") == ""


def test_erweitere_spreads_a_selection_file_and_drops_empty_parts(tmp_path):
    (tmp_path / "mock_core.txt").write_text("tests/deadline.test.mjs\ntests/invarianten.test.mjs\n")
    (tmp_path / "hand.txt").write_text("tests/hand_mcp.test.mjs\n")
    out = at.erweitere("core mock_core hand py-tools", str(tmp_path))
    assert out.split()[0] == "core"
    teile = out.split()
    assert teile[1:3] == ["mock_core-1", "mock_core-2"] and "mock_core-3" not in teile   # two files, three parts: the empty one drops out
    assert "hand-1" in teile and "hand-2" not in teile   # the instance file is pinned to part 1
    assert (tmp_path / "hand-1.txt").read_text() == "tests/hand_mcp.test.mjs\n" and not (tmp_path / "hand-2.txt").exists()
    got = sorted(f for n in ("mock_core-1.txt", "mock_core-2.txt") for f in (tmp_path / n).read_text().split())
    assert got == ["tests/deadline.test.mjs", "tests/invariants.test.mjs"]
    assert teile[-3:] == ["py-tools-1", "py-tools-2", "py-tools-3"]   # no file for py-tools: all whole parts


def test_erweitere_merges_an_existing_part_file(tmp_path):
    (tmp_path / "hand.txt").write_text("tests/hand_mcp.test.mjs\n")
    (tmp_path / "hand-1.txt").write_text("tests/old.test.mjs\n")
    assert at.erweitere("hand", str(tmp_path)) == "hand-1"
    assert (tmp_path / "hand-1.txt").read_text().split() == ["tests/hand_mcp.test.mjs", "tests/old.test.mjs"]


def test_names_follow_alles_sh_and_the_rest_of_the_list_is_unchanged():
    liste = subprocess.run(["bash", str(TOOLS / "alles.sh"), "--liste"], capture_output=True, text=True, check=True).stdout.split()
    namen = subprocess.run([sys.executable, str(TOOLS / "alles_parts.py"), "--namen"], capture_output=True, text=True, check=True).stdout.split()
    assert sorted(x for x in liste if x in namen) == sorted(namen)   # every part is in the list, once
    for basis in ("mock_core", "py-contract", "py-tools", "hand"):   # the parts of one base keep their numbers in order (the order between the bases is the pool's own: alles.sh ALLE, longest first)
        teile = [x for x in liste if re.fullmatch(basis + r"-\d", x)]
        assert teile == sorted(teile) and teile
    assert [x for x in liste if x not in namen] and not set(namen) - set(liste)
    ohne = [x for x in liste if x not in namen]
    assert not any(re.match(r"^(mock_core|py-contract|py-tools|hand)(-\d)?$", x) for x in ohne)
    assert len(liste) == len(set(liste))


def test_pruefe_lauf_sums_the_parts(tmp_path):
    tap = "# tests 5\n# pass {p}\n# fail 0\n# skipped {s}\n"
    for t, p, s, sek in (("hand-1", 3, 0, 100), ("hand-2", 1, 1, 80)):
        (tmp_path / f"{t}.log").write_text(tap.format(p=p, s=s))
        (tmp_path / f"{t}.meta").write_text(f"kind=node\nseconds={sek}\nexit=0\n")
    r = subprocess.run([sys.executable, str(TOOLS / "alles_parts.py"), "--pruefe-lauf", str(tmp_path), "--erwartet", "hand=5"], capture_output=True, text=True)
    assert r.returncode == 0 and "hand: sum 5 tests, parts together 180 s, expected 5: OK" in r.stdout
    r = subprocess.run([sys.executable, str(TOOLS / "alles_parts.py"), "--pruefe-lauf", str(tmp_path), "--erwartet", "hand=6"], capture_output=True, text=True)
    assert r.returncode == 1 and "MISMATCH" in r.stdout


def test_zeiten_aus_reads_junit_and_tap(tmp_path):
    z = tmp_path / "zeiten.txt"
    z.write_text("py-contract 9 tests/test_old.py\nhand 7 tests/hand_x.test.mjs\n")
    (tmp_path / "py-contract-1.junit.xml").write_text(
        '<testsuites><testsuite><testcase classname="tests.test_schemas" name="a" time="1.5"/><testcase classname="tests.test_schemas.TestK" name="b" time="2"/>'
        '<testcase classname="tests.test_osc" name="c" time="0.4"/></testsuite></testsuites>')
    assert at.zeiten_aus(str(tmp_path), REPO, str(z)) == 0
    z2 = at.lies_zeiten(z)
    assert z2["py-contract"] == {"tests/test_schemas.py": 4, "tests/test_osc.py": 0, "tests/test_old.py": 9} and z2["hand"] == {"tests/hand_x.test.mjs": 7}


@pytest.mark.parametrize("basis", ["py-contract", "py-tools"])
def test_pruefe_sammlung_parts_sum_to_the_unsplit_collection(basis):
    ordner = REPO / "djk" / at.TEILE[basis][0]
    z = at.lies_zeiten(TOOLS / "teile_zeiten.txt")
    ganz = at.sammle(ordner, sys.executable, glob_dateien(basis))
    teile = at.verteile(basis, at.einheiten(basis, REPO, z), z, REPO)
    assert ganz and sum(at.sammle(ordner, sys.executable, t) for t in teile) == ganz
