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
    erwartet = set("""core ui-seriell-a ui-seriell-b ui-seriell-c ui-seriell-d ui-seriell-e ui-seriell-f ui-seriell-g ui-seriell-h ui-seriell-j ui-seriell-k ui-seriell-l ui-seriell-m instruments ui-seite py-tools
        py-workshop hand core-hand core-dsp link previewer fallback
        py-contract mock_core py-carla generator conductor py-bibliothek py-sound cues py-starter start-sh py-key_energy py-start loops
        py-generator py-structure_suggestion py-testbench player_cli py-ablage py-inhalt py-hand_bruecke py-loops py-quellen py-vorbereitung py-third_party tools-node core-ruhig
        ui-ruhig generator-ruhig cdj sendung typen""".split())
    l = liste()
    assert len(l) == len(set(l))
    assert {re.sub(r"^(mock_core|py-contract|py-tools|hand)-\d$", r"\1", x) for x in l} == erwartet   # the long suites are listed as parts (alles_parts.py)


# measured seconds of CI 254 (all suites beside each other; parts of py-tools, hand and mock_core as the table of teile_zeiten.txt predicts), short suites rounded
SEKUNDEN = {"instruments": 525, "py-workshop": 510, "py-contract-1": 484, "core": 479, "hand-1": 462, "hand-2": 462, "ui-seite": 465, "py-tools-1": 295, "py-tools-2": 295,
            "py-tools-3": 295, "py-key_energy": 122, "py-contract-2": 108, "py-sound": 91, "start-sh": 91, "generator": 82, "conductor": 78, "py-carla": 75, "mock_core-1": 67,
            "mock_core-2": 67, "mock_core-3": 67, "py-starter": 64, "cues": 52, "core-hand": 32,
            "core-dsp": 70, "link": 30, "previewer": 2, "fallback": 2, "py-bibliothek": 31, "py-generator": 31, "tools-node": 29, "py-start": 16}


def _pool(reihenfolge, sekunden, jobs=32):
    """The strict in-order pool of alles.sh (a suite starts when its weight fits; a shard weighs 0): -> (start per suite, end of the pool)."""
    import heapq
    gew = {"core": 8, "instruments": 8, "ui-seite": 8, "core-dsp": 4}
    t, belegt, lauf, start = 0, 0, [], {}
    for s in reihenfolge:
        w = 0 if s.startswith("ui-seriell-") else gew.get(s, 1)
        while belegt > 0 and belegt + w > jobs:
            e, _, x = heapq.heappop(lauf)
            t, belegt = max(t, e), belegt - x
        start[s] = t
        heapq.heappush(lauf, (t + sekunden.get(s, 400 if s.startswith("ui-seriell-") else 5), s, w))
        belegt += w
    return start, max(e for e, _, _ in lauf)


def test_long_suites_start_at_once_and_the_pool_ends_with_the_longest_suite():
    l = [x for x in liste() if x not in ("core-ruhig", "ui-ruhig", "generator-ruhig", "ui-seriell-g")]
    start, ende = _pool(l, SEKUNDEN)
    # CI 254: ui-seite (weight 8) stood behind 13 suites of weight 1, did not fit and started at 115 s, py-workshop behind it at 121 s: the pool ended at 631 s, not at the
    # 525 s of instruments. Every suite of 400 s or more must start at once, so the longest one sets the end.
    for s, sek in SEKUNDEN.items():
        if sek >= 400:
            assert start[s] == 0, (s, start[s])
    assert ende <= 535, ende
    assert [l.index(f"ui-seriell-{c}") for c in "abcdefhjklm"] == sorted(l.index(f"ui-seriell-{c}") for c in "abcdefhjklm")
    assert liste()[-3:] == ["core-ruhig", "ui-ruhig", "generator-ruhig"]   # the quiet stage keeps its order


def test_the_sendung_suite_runs_letterless_beside_cues_and_loops():
    # decision 13 of the streaming plan: its container tests write into mkdtemp folders and bind port 0, so the suite takes no test-instance letter
    zeile = re.search(r"^\s*cues\|loops\|cdj\|sendung\) echo \"node\|(.*)\" ;;$", QUELLE, re.M)
    assert zeile, "the letterless case must list sendung"
    assert "CYPHERDJ_TEST_INSTANZ" not in zeile.group(1)
    assert "sendung" in liste()


def test_weights_follow_the_load():
    m = re.search(r"gewicht\(\) \{(.*?)\n\}", QUELLE, re.S).group(1)
    assert 'core|core-langsam|core-ruhig) echo "$CORE_W"' in m and 'ui-seite) echo "$UI_W"' in m and "instruments) echo 8" in m and "*) echo 1" in m
    assert "CORE_W=${CORE_W:-$CORE_J}" in QUELLE and "UI_W=${UI_W:-$TEST_J}" in QUELLE   # lighter weights slowed the pool (CI 5178)


def _gewichte(jobs_flag="", suiten="core instruments ui-seite ui-seriell-a ui-seriell-m py-tools-1 hand-1"):
    """Run the real gewicht() of alles.sh with the defaults of its variables (and SHARD_W as --jobs would set it); -> {suite: weight}."""
    funktion = re.search(r"^gewicht\(\) \{.*?^\}", QUELLE, re.S | re.M).group(0)
    skript = f"""CORE_W=8; UI_W=8; SHARD_W=${{SHARD_W:-0}}; {jobs_flag}
{funktion}
for s in {suiten}; do echo "$s $(gewicht $s)"; done
"""
    out = subprocess.run(["bash", "-c", skript], capture_output=True, text=True, check=True).stdout.split()
    return {out[i]: int(out[i + 1]) for i in range(0, len(out), 2)}


def test_core_dsp_weighs_its_ctest_slots_and_the_small_programs_one():
    g = _gewichte(suiten="core-dsp link previewer fallback")
    # ctest -j4 of the DSP tests; link, previewer and fallback run a handful of tests one at a time
    assert g == {"core-dsp": 4, "link": 1, "previewer": 1, "fallback": 1}


def test_a_page_shard_weighs_nothing_in_the_pool_unless_a_job_limit_is_given():
    # the shards wait most of the time (3 to 4 of 32 cores for all twelve, measured on the runner); twelve slots of weight 1 kept py-workshop, ui-seite and hand-1 from starting
    # for 500 s (CI 242: pool 800 s, core and instruments 496 s). With --jobs N the caller wants a limit: the shards weigh 1 again, so --jobs 1 still runs one suite at a time.
    assert _gewichte() == {"core": 8, "instruments": 8, "ui-seite": 8, "ui-seriell-a": 0, "ui-seriell-m": 0, "py-tools-1": 1, "hand-1": 1}
    assert _gewichte("SHARD_W=1")["ui-seriell-a"] == 1
    assert re.search(r"--jobs\).*JOBS=\$2; SHARD_W=1;", QUELLE)


def test_a_shard_command_sets_the_receipt_bound_and_the_quiet_page_tests_do_not(tmp_path):
    # the page server waits up to 4 s for a core receipt; a shard has no core. The quiet stage and ui-seite keep the 4 s (timing tests, files side by side).
    node = tmp_path / "bin" / "node"
    node.parent.mkdir()
    node.write_text('#!/bin/bash\necho "KAPPE=${CYPHERDJ_QUITTUNG_KAPPE_MS-unset} INSTANZ=$CYPHERDJ_TEST_INSTANZ"\n')
    node.chmod(0o755)
    env = {**{k: v for k, v in os.environ.items() if k not in ("BETR", "ZIEL", "REPO", "PW_SCHLOSS")}, "PATH": f"{node.parent}:{os.environ['PATH']}"}
    lies = {}
    for suite in ("ui-seriell-a", "ui-ruhig-1"):
        z = tmp_path / suite
        r = subprocess.run(["bash", str(SKRIPT), "--intern", suite, "--ziel", str(z)], capture_output=True, text=True, env=env, timeout=120)
        assert r.returncode == 0, r.stderr
        lies[suite] = (z / f"{suite}.log").read_text().strip()
    assert lies["ui-seriell-a"] == "KAPPE=1000 INSTANZ=a"
    assert lies["ui-ruhig-1"] == "KAPPE=unset INSTANZ=h"
    assert "ui-seite) echo" in QUELLE and "CYPHERDJ_QUITTUNG_KAPPE_MS" not in re.search(r"if \[ \"\$s\" = ui-seite \]; then(.*?)\n      else", QUELLE, re.S).group(1)


def test_hand_shares_instance_g_with_shard_g_and_leaves_i_free():
    # i stays free in the pool: py-carla takes the first free letter, and with shards a..h plus hand on i it found none; i also stays out of the shards j..m (CI 5148, 52 skips)
    hand = re.search(r"^\s*hand\) echo \"node\|(.*)\" ;;$", QUELLE, re.M).group(1)
    assert "CYPHERDJ_TEST_INSTANZ=g " in hand
    assert ".inst-g.lock" in QUELLE
    # no shard uses i: the shards are a..h and j..m (12, each on its own port block; m = 60300 is the last)
    assert re.search(r'UI_SHARDS="(ui-seriell-[a-hj-m] ?){12}"', QUELLE)
    assert re.search(r'UI_SHARDS="[^"]*ui-seriell-i', QUELLE) is None


def test_py_carla_has_its_own_letter_f_which_no_shard_gets():
    # CI 256: py-carla picks a free letter of e d c b a i h g f at import time; with hand on g and a shard on every other letter it found none and skipped 94 tests (ceiling 42)
    carla = re.search(r"^\s*carla\) (.*) ;;$", QUELLE, re.M).group(1)
    assert 'env="CYPHERDJ_TEST_INSTANZ=f "' in carla and "dir=hosts/carla" in carla
    assert "${env}'$py' -m pytest" in QUELLE
    # the shards keep away from f in test_alles_verteilen (VORLAST); the letter list of alles.sh still names ui-seriell-f, which alles.sh skips without a file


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
    assert re.search(r'hand\|hand-1\|ui-seriell-g\) exec 6>"\$ZIEL/\.inst-g\.lock"; flock 6', f)   # the same lock as lauf_eine: g is one test instance


def _lauf_nochmal_befehl(tmp_path, kind, suite, befehl, rerun_dateien):
    """The command line the real lauf_nochmal() hands to bash -c, with a stand-in suite_befehl that prints the files of $BETR/<suite>.txt (as dateien_oder does)."""
    rerun = tmp_path / "rerun"
    rerun.mkdir()
    for name, text in rerun_dateien.items():
        (rerun / name).parent.mkdir(exist_ok=True)
        (rerun / name).write_text(text)
    funktion = re.search(r"^lauf_nochmal\(\) \{.*?^\}", QUELLE, re.S | re.M).group(0)
    skript = f"""set -u
ZIEL='{tmp_path}'; RERUN='{rerun}'; HIER=/x; D=/x
suite_befehl() {{ echo "{kind}|{befehl} $(tr '\n' ' ' < "$BETR/$1.txt")"; }}
nice() {{ shift 2; "$@"; }}
timeout() {{ shift 3; "$@"; }}
{funktion}
lauf_nochmal {suite} {kind}
"""
    subprocess.run(["bash", "-c", skript], check=True, timeout=30, capture_output=True)
    return (rerun / f"{suite}.log").read_text()


def test_rerun_of_a_pytest_suite_runs_the_node_ids_and_without_them_the_files(tmp_path):
    ids = "'t/a.py::t[x y]'\nt/b.py::t2\n"
    out = _lauf_nochmal_befehl(tmp_path, "pytest", "py-tools", "echo ARGS", {"betr/py-tools.txt": "t/a.py\nt/b.py\n", "knoten/py-tools.txt": ids})
    assert out.strip() == "ARGS t/a.py::t[x y] t/b.py::t2"
    out = _lauf_nochmal_befehl(tmp_path / "ohne", "pytest", "py-tools", "echo ARGS", {"betr/py-tools.txt": "t/a.py\nt/b.py\n"}) if (tmp_path / "ohne").mkdir() is None else ""
    assert out.strip() == "ARGS t/a.py t/b.py"


def test_rerun_of_a_node_suite_adds_the_name_pattern_and_without_it_runs_the_files(tmp_path):
    muster = r"^(?:top \(x\) \[y\] a\.b|c&d)$"
    out = _lauf_nochmal_befehl(tmp_path, "node", "hand", "printf '%s\\n'; cd . && printf '%s\\n' node --test --test-force-exit", {"betr/hand.txt": "tests/a.test.mjs\n", "hand.muster": muster})
    assert f"--test-name-pattern={muster}" in out.split("\n")
    (tmp_path / "ohne").mkdir()
    out = _lauf_nochmal_befehl(tmp_path / "ohne", "node", "hand", "printf '%s\\n' node --test --test-force-exit", {"betr/hand.txt": "tests/a.test.mjs\n"})
    assert "--test-name-pattern" not in out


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


def _teile_log(ziel, basis):
    """The logs of all parts of a split suite, together (hand runs as hand-1 and hand-2; a part without a file does not run)."""
    return "".join(p.read_text() for p in sorted(ziel.glob(f"{basis}-[0-9].log")))


def test_auch_with_a_file_list_runs_only_those_files_and_a_suite_without_one_runs_whole(tmp_path):
    r, ziel = _alles_auch(tmp_path, "hand\ttests/audit_warte_langsam.test.mjs\n", "hand,ui-seite")
    assert r.returncode == 0, r.stdout + r.stderr
    # MUST: the suite with a listed file runs that file only; the plan names it
    assert "tests/audit_wait_langsam.test.mjs" in _teile_log(ziel, "hand") and _teile_log(ziel, "hand").count(".test.mjs") == 1   # in whichever part it belongs; the other part does not start
    assert len(list(ziel.glob("hand-[0-9].log"))) == 1
    assert "AUCHDATEIEN hand 1" in (ziel / "betroffen.txt").read_text()
    # must NOT: a suite named in --auch without files stays a whole suite (many files)
    assert (ziel / "ui-seite.log").read_text().count(".test.mjs") > 20 and "AUCHDATEIEN ui-seite" not in (ziel / "betroffen.txt").read_text()


def test_auch_with_a_stale_file_runs_the_whole_suite(tmp_path):
    # must NOT narrow: a listed file that no longer exists makes the suite run whole
    r, ziel = _alles_auch(tmp_path, "hand\ttests/gibt_es_nicht.test.mjs\n", "hand")
    assert r.returncode == 0, r.stdout + r.stderr
    assert _teile_log(ziel, "hand").count(".test.mjs") > 5 and len(list(ziel.glob("hand-[0-9].log"))) == 2 and "AUCHDATEIEN" not in (ziel / "betroffen.txt").read_text()


def _standalone(wo, suite, ninja_rc=0, ctest_rc=0):
    """Run the real command of a standalone CMake suite (alles.sh --intern) with stand-ins for cmake, ninja, ctest and the gate's python; -> (calls, meta)."""
    bin_, pybin, spur = wo / "bin", wo / "pybin", wo / "spur.txt"
    bin_.mkdir(parents=True)
    pybin.mkdir()
    for name, rc in (("cmake", 0), ("ninja", ninja_rc), ("ctest", ctest_rc)):
        extra = f"echo \"python3=$(command -v python3)\" >> '{spur}'\n" if name == "ctest" else ""
        (bin_ / name).write_text(f"#!/bin/bash\necho \"{name} $*\" >> '{spur}'\n{extra}exit {rc}\n")
        (bin_ / name).chmod(0o755)
    for name in ("python", "python3"):
        (pybin / name).write_text("#!/bin/bash\nexit 0\n")
        (pybin / name).chmod(0o755)
    env = {**{k: v for k, v in os.environ.items() if k not in ("BETR", "ZIEL", "REPO", "PW_SCHLOSS")}, "PATH": f"{bin_}:{os.environ['PATH']}",
           "CYPHERDJ_PYTHON": str(pybin / "python")}
    r = subprocess.run(["bash", str(SKRIPT), "--intern", suite, "--ziel", str(wo / "ziel")], capture_output=True, text=True, env=env, timeout=120)
    assert r.returncode == 0, r.stderr
    return spur.read_text().splitlines(), (wo / "ziel" / f"{suite}.meta").read_text()


def _aufruf(spur, programm):
    return next(z for z in spur if z.startswith(programm + " "))


@pytest.mark.parametrize("suite,quelle", [("core-dsp", "core/dsp"), ("link", "link"), ("previewer", "previewer"), ("fallback", "fallback")])
def test_a_standalone_cmake_suite_builds_in_a_temporary_folder_and_runs_ctest_there(tmp_path, suite, quelle):
    spur, meta = _standalone(tmp_path, suite)
    cmake = _aufruf(spur, "cmake")
    assert f"-S {SKRIPT.parents[1]}/{quelle} " in cmake
    ordner = cmake.split("-B ")[1].split()[0]
    assert "-k 0" in _aufruf(spur, "ninja") and f"-C {ordner}" in _aufruf(spur, "ninja")
    assert f"--test-dir {ordner}" in _aufruf(spur, "ctest")
    assert not Path(ordner).exists()                       # removed afterwards
    assert "kind=ctest" in meta and "exit=0" in meta
    assert ("-j4" in _aufruf(spur, "ctest")) == (suite == "core-dsp")


def test_link_runs_its_kanal_test_with_the_gate_interpreter_first_on_path(tmp_path):
    spur, _ = _standalone(tmp_path / "a", "link")
    assert f"python3={tmp_path}/a/pybin/python3" in spur
    spur, _ = _standalone(tmp_path / "b", "previewer")
    assert f"python3={tmp_path}/b/pybin/python3" not in spur     # only link has a python test


def test_a_broken_build_is_red_even_when_the_tests_that_built_pass_and_a_red_test_is_red(tmp_path):
    spur, meta = _standalone(tmp_path / "a", "core-dsp", ninja_rc=1)
    assert any(z.startswith("ctest ") for z in spur)       # the tests that built still ran (ninja -k 0)
    assert "exit=1" in meta
    _, meta = _standalone(tmp_path / "b", "core-dsp", ctest_rc=8)
    assert "exit=8" in meta


def test_rerun_leaves_the_ctest_units_of_the_standalone_suites_alone(tmp_path):
    # their build folder is gone after the run; looking the name up in the core build could hit a core test of the same name and call a red test flaky
    f = re.search(r"^lauf_nochmal\(\) \{.*?^\}", QUELLE, re.S | re.M).group(0)
    (tmp_path / "rerun").mkdir()
    skript = f"set -u\nZIEL='{tmp_path}'; RERUN='{tmp_path}/rerun'; D=/x; PW_SCHLOSS=/x/l\nnice() {{ echo RAN; }}\n{f}\n"
    for n in ("core-dsp", "link", "previewer", "fallback"):
        (tmp_path / "rerun" / f"{n}.einheiten").write_text("einbindung\n")
        skript += f"lauf_nochmal {n} ctest\n"
    r = subprocess.run(["bash", "-c", skript], capture_output=True, text=True, timeout=30)
    assert "RAN" not in r.stdout and not list((tmp_path / "rerun").glob("*.meta"))
