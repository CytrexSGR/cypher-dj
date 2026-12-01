"""Pool planning of alles.sh: start order (long suites first), the suite set, hand shares instance g with shard g."""
import os
import re
import subprocess
from pathlib import Path

import pytest

SKRIPT = Path(__file__).resolve().parents[1] / "alles.sh"
QUELLE = SKRIPT.read_text()


def liste():
    return subprocess.run(["bash", str(SKRIPT), "--liste"], capture_output=True, text=True, check=True).stdout.split()


def test_suite_set_is_unchanged():
    # the order moved; no suite may get lost or appear twice
    erwartet = set("""core ui-seriell-a ui-seriell-b ui-seriell-c ui-seriell-d ui-seriell-e ui-seriell-f ui-seriell-g ui-seriell-h instruments ui-seite py-tools
        py-workshop hand core-hand py-contract mock_core py-carla generator conductor py-bibliothek py-sound cues py-starter start-sh py-key_energy py-start loops
        py-generator py-structure_suggestion py-testbench player_cli py-ablage py-hand_bruecke py-loops py-quellen py-third_party tools-node core-ruhig
        ui-ruhig generator-ruhig""".split())
    l = liste()
    assert len(l) == len(set(l)) and set(l) == erwartet


def test_long_suites_start_before_the_page_suite_and_the_small_ones():
    l = liste()
    for lang in ("instruments", "core", "py-tools", "mock_core", "py-key_energy", "py-contract", "hand"):
        assert l.index(lang) < l.index("ui-seite") < l.index("py-workshop"), lang
    assert [l.index(f"ui-seriell-{c}") for c in "abcdefgh"] == sorted(l.index(f"ui-seriell-{c}") for c in "abcdefgh")
    assert l[-3:] == ["core-ruhig", "ui-ruhig", "generator-ruhig"]   # the quiet stage keeps its order


def test_weights_follow_the_load():
    m = re.search(r"gewicht\(\) \{(.*?)\n\}", QUELLE, re.S).group(1)
    assert 'core|core-langsam|core-ruhig) echo "$CORE_W"' in m and 'ui-seite) echo "$UI_W"' in m and "instruments) echo 8" in m and "*) echo 1" in m
    assert "CORE_W=${CORE_W:-$CORE_J}" in QUELLE and "UI_W=${UI_W:-$TEST_J}" in QUELLE   # lighter weights slowed the pool (CI 5178)


def test_hand_shares_instance_g_with_shard_g_and_leaves_i_free():
    # i stays free in the pool: py-carla takes the first free letter, and with shards a..h plus hand on i it found none (CI 5148, 52 skips)
    hand = re.search(r"^\s*hand\) echo \"node\|(.*)\" ;;$", QUELLE, re.M).group(1)
    assert "CYPHERDJ_TEST_INSTANZ=g " in hand
    assert ".inst-g.lock" in QUELLE
    # no shard uses i: the shards are a..h
    assert re.search(r'UI_SHARDS="(ui-seriell-[a-h] ?){8}"', QUELLE)


def _nochmal_alle(plan, rerun_j, tmp_path):
    """Run the real nochmal_alle() of alles.sh with a stand-in for lauf_nochmal that sleeps 0.4 s and logs "<start> <end> <suite>"; -> (rows, order of starts)."""
    funktion = re.search(r"^nochmal_alle\(\) \{.*?^\}", QUELLE, re.S | re.M).group(0)
    log = tmp_path / "zeiten.txt"
    skript = f"""set -u
RERUN_J={rerun_j}
lauf_nochmal() {{ local a; a=$(date +%s.%N); sleep 0.4; echo "$a $(date +%s.%N) $1" >> '{log}'; }}
{funktion}
nochmal_alle
"""
    subprocess.run(["bash", "-c", skript], input=plan, text=True, check=True, timeout=60)
    zeilen = [z.split() for z in log.read_text().splitlines()]
    return [(float(a), float(e), s) for a, e, s in zeilen]


def _gleichzeitig(zeilen):
    """Largest number of units that were running at one moment."""
    ereignisse = sorted([(a, 1) for a, _, _ in zeilen] + [(e, -1) for _, e, _ in zeilen])
    n = hoechst = 0
    for _, d in ereignisse:
        n += d
        hoechst = max(hoechst, n)
    return hoechst


def test_rerun_runs_node_and_pytest_units_side_by_side_up_to_rerun_j(tmp_path):
    plan = "".join(f"ui-seriell-{c} node\n" for c in "cdefgh") + "py-tools pytest\nui-seite node\n"
    zeilen = _nochmal_alle(plan, 3, tmp_path)
    assert sorted(s for _, _, s in zeilen) == sorted(["ui-seriell-" + c for c in "cdefgh"] + ["py-tools", "ui-seite"])   # every unit ran, once
    assert _gleichzeitig(zeilen) == 3                      # side by side, never more than RERUN_J
    # no wall-time bound: the overlap count above proves the side-by-side run, a time bound only measures the load of the runner (CI 5357: 2.43 s)


def test_rerun_keeps_ctest_cargo_and_py_carla_one_at_a_time_and_before_the_rest(tmp_path):
    plan = "ui-seriell-c node\ncore ctest\nui-seriell-d node\ninstruments cargo\npy-carla pytest\npy-tools pytest\n"
    zeilen = _nochmal_alle(plan, 6, tmp_path)
    einzeln = [z for z in zeilen if z[2] in ("core", "instruments", "py-carla")]
    rest = [z for z in zeilen if z[2] not in ("core", "instruments", "py-carla")]
    assert _gleichzeitig(einzeln) == 1                     # one after the other (core: real-time deadlines; py-carla: the first free instance letter)
    assert max(e for _, e, _ in einzeln) <= min(a for a, _, _ in rest) + 0.05   # and all before the side-by-side group starts
    assert _gleichzeitig(rest) == 3


def test_rerun_with_an_empty_plan_runs_nothing(tmp_path):
    log = tmp_path / "zeiten.txt"
    funktion = re.search(r"^nochmal_alle\(\) \{.*?^\}", QUELLE, re.S | re.M).group(0)
    skript = f"set -u\nRERUN_J=6\nlauf_nochmal() {{ echo $1 >> '{log}'; }}\n{funktion}\nnochmal_alle\n"
    subprocess.run(["bash", "-c", skript], input="", text=True, check=True, timeout=30)
    assert not log.exists()


def test_rerun_of_hand_and_shard_g_takes_the_instance_g_lock():
    f = re.search(r"^lauf_nochmal\(\) \{.*?^\}", QUELLE, re.S | re.M).group(0)
    assert re.search(r'hand\|ui-seriell-g\) exec 6>"\$ZIEL/\.inst-g\.lock"; flock 6', f)   # the same lock as lauf_eine: g is one test instance


def _alles_auch(tmp_path, dateien_text, auch):
    """alles.sh --betroffen HEAD --auch <auch> --auch-dateien <file> with a stub node that prints its arguments; the tree must hold no tracked change."""
    repo = SKRIPT.parents[2]
    if subprocess.run(["git", "diff", "--quiet", "HEAD"], cwd=repo).returncode != 0:
        pytest.skip("tracked changes in the tree: --betroffen HEAD would select them")
    node = tmp_path / "bin" / "node"
    node.parent.mkdir()
    node.write_text('#!/bin/bash\necho "ARGS $*"\necho "# pass 1"; echo "# fail 0"; echo "# skipped 0"\n')
    node.chmod(0o755)
    f = tmp_path / "auch-dateien"
    f.write_text(dateien_text)
    ziel = tmp_path / "ziel"
    env = {k: v for k, v in os.environ.items() if k not in ("BETR", "ZIEL", "REPO", "PW_SCHLOSS")}
    env["PATH"] = f"{node.parent}:{env['PATH']}"
    r = subprocess.run(["bash", str(SKRIPT), "--betroffen", "HEAD", "--auch", auch, "--auch-dateien", str(f), "--ohne-ruhig", "--ziel", str(ziel)],
                       capture_output=True, text=True, env=env, timeout=100)
    return r, ziel


def test_auch_with_a_file_list_runs_only_those_files_and_a_suite_without_one_runs_whole(tmp_path):
    r, ziel = _alles_auch(tmp_path, "hand\ttests/audit_warte_langsam.test.mjs\n", "hand,ui-seite")
    assert r.returncode == 0, r.stdout + r.stderr
    # MUST: the suite with a listed file runs that file only; the plan names it
    assert "tests/audit_wait_langsam.test.mjs" in (ziel / "hand.log").read_text() and (ziel / "hand.log").read_text().count(".test.mjs") == 1
    assert "AUCHDATEIEN hand 1" in (ziel / "betroffen.txt").read_text()
    # must NOT: a suite named in --auch without files stays a whole suite (many files)
    assert (ziel / "ui-seite.log").read_text().count(".test.mjs") > 20 and "AUCHDATEIEN ui-seite" not in (ziel / "betroffen.txt").read_text()


def test_auch_with_a_stale_file_runs_the_whole_suite(tmp_path):
    # must NOT narrow: a listed file that no longer exists makes the suite run whole
    r, ziel = _alles_auch(tmp_path, "hand\ttests/gibt_es_nicht.test.mjs\n", "hand")
    assert r.returncode == 0, r.stdout + r.stderr
    assert (ziel / "hand.log").read_text().count(".test.mjs") > 5 and "AUCHDATEIEN" not in (ziel / "betroffen.txt").read_text()
