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
        ui-ruhig generator-ruhig cdj sendung typen net py-modular_dsp py-loose""".split())
    l = liste()
    assert len(l) == len(set(l))
    assert {re.sub(r"^(mock_core|py-contract|py-tools|hand)-\d$", r"\1", x) for x in l} == erwartet   # the long suites are listed as parts (alles_parts.py)


# measured seconds of CI 734 (whole gate, 2026-12-20, 16 slots, strict pool); a shard without a value takes 400 s, any other suite 5 s
SEKUNDEN = {"instruments": 818, "py-workshop": 778, "ui-seite": 608, "ui-seriell-l": 596, "ui-seriell-d": 594, "ui-seriell-c": 578, "ui-seriell-e": 568,
            "ui-seriell-m": 542, "ui-seriell-j": 527, "ui-seriell-a": 517, "ui-seriell-b": 512, "ui-seriell-k": 503, "ui-seriell-h": 452, "core": 413,
            "hand-2": 400, "py-tools-1": 365, "hand-1": 359, "py-tools-3": 273, "py-tools-2": 271, "cdj": 220, "sendung": 213, "py-contract-1": 199,
            "py-starter": 185, "generator": 112, "start-sh": 92, "core-dsp": 73, "py-carla": 63, "py-sound": 61, "cues": 57, "conductor": 52,
            "py-vorbereitung": 50, "mock_core-2": 39, "py-contract-2": 39, "tools-node": 39, "mock_core-3": 34, "py-key_energy": 34, "mock_core-1": 25,
            "link": 23, "py-generator": 19, "typen": 19, "py-inhalt": 18, "py-bibliothek": 17, "py-hand_bruecke": 16, "core-hand": 12, "py-start": 12,
            "loops": 9, "player_cli": 6, "py-testbench": 6, "previewer": 2, "py-loops": 2, "py-quellen": 2, "fallback": 1, "py-ablage": 1,
            "py-structure_suggestion": 1, "py-third_party": 1}


def _pool(reihenfolge, sekunden, jobs=16):
    """The first-fit pool of alles.sh run_pool (a shard weighs 0): -> (start per suite, end of the pool)."""
    import heapq
    gew = {"core": 8, "instruments": 8, "ui-seite": 8, "core-dsp": 4}
    t, belegt, lauf, start, waiting = 0, 0, [], {}, list(reihenfolge)
    while waiting or lauf:
        for s in list(waiting):
            w = min(jobs, 0 if s.startswith("ui-seriell-") else gew.get(s, 1))
            if belegt == 0 or belegt + w <= jobs:
                start[s] = t
                heapq.heappush(lauf, (t + sekunden.get(s, 400 if s.startswith("ui-seriell-") else 5), s, w))
                belegt += w
                waiting.remove(s)
        if lauf:
            e, _, x = heapq.heappop(lauf)
            t, belegt = max(t, e), belegt - x
    return start, t


def test_heavy_suites_start_at_once_and_the_pool_fits_16_slots():
    l = [x for x in liste() if x not in ("core-ruhig", "ui-ruhig", "generator-ruhig", "ui-seriell-f", "ui-seriell-g")]   # f and g had no files in CI 734
    start, ende = _pool(l, SEKUNDEN)
    assert start["instruments"] == 0 and start["ui-seite"] == 0
    for s in l:
        if s.startswith("ui-seriell-"):
            assert start[s] == 0, (s, start[s])
    # CI 734: strict order on 16 slots, ui-seite and the shards started at 1191 s, pool 1799 s; the model is a lower bound (no locks)
    assert ende <= 1400, ende
    letters = [c for c in "abcdehjklm" if f"ui-seriell-{c}" in l]
    assert [l.index(f"ui-seriell-{c}") for c in letters] == sorted(l.index(f"ui-seriell-{c}") for c in letters)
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
    env["CYPHERDJ_GATE_RUNNING"] = "1"   # an untracked file no suite covers escalates to every suite: refused here instead of starting the whole gate from one test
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


def test_a_run_inside_a_run_never_starts_the_tool_tests_again(tmp_path):
    # full run 818, 2026-12-22: the untracked folder .ci-stages/ made --betroffen HEAD of the two tests above escalate to the whole gate, which holds these
    # tests: every level started the next one until the runner was out of memory (load 640)
    ziel = tmp_path / "ziel"
    env = {**{k: v for k, v in os.environ.items() if k not in ("BETR", "ZIEL", "REPO", "PW_SCHLOSS")}, "CYPHERDJ_GATE_RUNNING": "1"}
    # an empty pytest stand-in: without the guard this call would only start and end the suite
    r = subprocess.run(["bash", str(SKRIPT), "--nur", "py-tools-1", "--ziel", str(ziel)], capture_output=True, text=True, timeout=20,
                       env={**env, "CYPHERDJ_PYTHON": "/bin/true"})
    assert r.returncode == 2 and "inside a run" in r.stderr, r.stdout + r.stderr
    assert not list(ziel.glob("*.log")), "no suite started"


def test_the_working_folders_of_the_ci_jobs_are_ignored():
    repo = SKRIPT.parents[2]
    for name in (".ci-ergebnis/x", ".ci-ergebnis-slow/x", ".ci-stages/x"):
        assert subprocess.run(["git", "check-ignore", "-q", name], cwd=repo).returncode == 0, f"{name} would count as a changed file (--betroffen escalates)"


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


def _run_pool(order, weights, seconds, jobs, tmp_path):
    """Run the real run_pool() of alles.sh with stand-ins for gewicht, ist_nach and lauf_eine; -> rows (start, end, suite, weight)."""
    func_src = re.search(r"^run_pool\(\) \{.*?^\}", QUELLE, re.S | re.M).group(0)
    log = tmp_path / "pool.txt"
    weight_cases = " ".join(f"{s}) echo {w} ;;" for s, w in weights.items())
    sleep_cases = " ".join(f"{s}) sleep {d} ;;" for s, d in seconds.items())
    script = f"""set -u
JOBS={jobs}
gewicht() {{ case "$1" in {weight_cases} *) echo 1 ;; esac; }}
ist_nach() {{ case "$1" in *-ruhig) return 0 ;; esac; return 1; }}
lauf_eine() {{ local a; a=$(date +%s.%N); case "$1" in {sleep_cases} *) sleep 0.2 ;; esac; echo "$a $(date +%s.%N) $1" >> '{log}'; }}
{func_src}
run_pool {" ".join(order)}
"""
    subprocess.run(["bash", "-c", script], check=True, timeout=60)
    if not log.exists():
        return []
    return [(float(a), float(e), s, weights.get(s, 1)) for a, e, s in (z.split() for z in log.read_text().splitlines())]


def _by_suite(rows):
    return {s: (a, e) for a, e, s, _ in rows}


def test_pool_starts_a_fitting_suite_behind_one_that_does_not_fit(tmp_path):
    rows = _run_pool(["A", "B", "C"], {"A": 4, "B": 4, "C": 1}, {"A": 1.2, "B": 0.3, "C": 0.3}, 5, tmp_path)
    t = _by_suite(rows)
    assert t["C"][0] < t["A"][1]      # strict order would start C only after B
    assert t["B"][0] >= t["A"][1]


def test_pool_never_exceeds_jobs(tmp_path):
    weights = dict(zip((f"s{i}" for i in range(1, 9)), (3, 1, 2, 1, 1, 2, 1, 3)))
    seconds = dict(zip(weights, (0.2, 0.5, 0.3, 0.4, 0.2, 0.5, 0.3, 0.2)))
    rows = _run_pool(list(weights), weights, seconds, 4, tmp_path)
    assert sorted(s for _, _, s, _ in rows) == sorted(weights)
    events = []
    for a, e, _, w in rows:
        events += [(a, 1, w), (e, 0, -w)]       # at the same time an end is processed before a start
    used = 0
    for _, _, delta in sorted(events):
        used += delta
        assert used <= 4


def test_a_suite_heavier_than_the_pool_runs_alone(tmp_path):
    rows = _run_pool(["S", "H", "T"], {"S": 1, "H": 8, "T": 1}, {"S": 0.3, "H": 0.3, "T": 0.3}, 4, tmp_path)
    t = _by_suite(rows)
    assert set(t) == {"S", "H", "T"}
    for other in ("S", "T"):
        assert t["H"][1] <= t[other][0] or t[other][1] <= t["H"][0]


def test_jobs_1_runs_one_suite_at_a_time_in_list_order(tmp_path):
    order = ["a", "b", "c", "d"]
    rows = _run_pool(order, {}, {s: 0.1 for s in order}, 1, tmp_path)
    rows.sort()
    assert [s for _, _, s, _ in rows] == order
    for (_, e1, _, _), (a2, _, _, _) in zip(rows, rows[1:]):
        assert e1 <= a2


def test_weight_zero_suites_neither_block_nor_count(tmp_path):
    rows = _run_pool(["z1", "z2", "H"], {"z1": 0, "z2": 0, "H": 2}, {"z1": 0.6, "z2": 0.6, "H": 0.2}, 2, tmp_path)
    t = _by_suite(rows)
    assert t["H"][0] < t["z1"][1]


def test_quiet_suites_are_not_started_by_the_pool(tmp_path):
    rows = _run_pool(["A", "core-ruhig", "B"], {}, {}, 4, tmp_path)
    assert sorted(s for _, _, s, _ in rows) == ["A", "B"]


def test_an_empty_or_quiet_only_selection_returns(tmp_path):
    (tmp_path / "x").mkdir()
    (tmp_path / "y").mkdir()
    assert _run_pool([], {}, {}, 4, tmp_path / "x") == []
    assert _run_pool(["ui-ruhig"], {}, {}, 4, tmp_path / "y") == []


def test_the_pool_is_called_once_before_the_quiet_stage():
    lines = [z for z in QUELLE.splitlines() if z.strip()]
    idx = [i for i, z in enumerate(lines) if z == "run_pool $WAHL"]
    assert len(idx) == 1
    assert lines[idx[0] + 1] == 'for s in $WAHL; do ist_nach "$s" && ( lauf_eine "$s" ); done'
    assert "benutzt=" not in QUELLE and 'while [ "$benutzt"' not in QUELLE


def test_usage_text_names_the_real_weights_and_stays_in_the_printed_lines():
    usage_head = "".join(QUELLE.splitlines(keepends=True)[1:36])   # lines 2-36: what usage() prints
    assert "first-fit" in usage_head
    assert "CORE_W 6" not in usage_head
    assert "UI_W 4" not in usage_head
    assert "--jobs 1 runs one suite at a time" in usage_head
    assert "Failures listed in djk/tools/quarantaene.txt" in usage_head


def test_core_ruhig_runs_with_its_own_concurrency():
    # the quiet core package runs beside the page packages (ruhig_pakete.sh); 8 at once made it the loaded pool again (F4, 2026-12-20)
    zeile = re.search(r"^\s*core-ruhig\)\n\s*(echo .*)$", QUELLE, re.M).group(1)
    assert "-j${CORE_RUHIG_J:-2}" in zeile and "-j$CORE_J" not in zeile
