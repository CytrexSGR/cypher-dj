"""alles_verteilen.py: the shards of the serial page tests."""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import alles_verteilen as av  # noqa: E402

SHARDS = av.SHARD_BUCHSTABEN
TESTS = os.path.join(os.path.dirname(__file__), "..", "..", "ui", "tests")


def echte_verteilung():
    return av.verteile(av.ohne_ruhig(av.lies_serial(f"{TESTS}/serial.txt"), f"{TESTS}/ruhig.txt"), av.lies_zeiten(f"{TESTS}/serial_zeiten.txt"), SHARDS,
                       av.lies_fest(f"{TESTS}/serial_instanz.txt"), av.VORLAST)


def test_every_serial_file_runs_in_exactly_one_shard():
    v = echte_verteilung()
    alle = [f for fs in v.values() for f in fs]
    assert sorted(alle) == sorted(set(av.ohne_ruhig(av.lies_serial(f"{TESTS}/serial.txt"), f"{TESTS}/ruhig.txt")))
    assert len(alle) == len(set(alle))


def test_every_file_of_the_serial_list_exists_and_the_pins_name_listed_files():
    serial = av.lies_serial(f"{TESTS}/serial.txt")
    assert all(os.path.exists(f"{TESTS}/{f}") for f in serial)
    for f, s in av.lies_fest(f"{TESTS}/serial_instanz.txt").items():
        assert f in serial and s in SHARDS


def test_pinned_file_goes_to_its_letter():
    v = echte_verteilung()
    assert "paths_instance2.test.mjs" in v["e"]


def test_shards_are_balanced_by_the_measured_seconds():
    z = av.lies_zeiten(f"{TESTS}/serial_zeiten.txt")
    v = echte_verteilung()
    summen = [sum(z.get(f, av.UNBEKANNT_S) for f in fs) + av.VORLAST.get(s, 0.0) for s, fs in v.items() if fs]   # a shard without a file (g since hand-1 holds its letter the whole run) is not planned
    # the biggest single file bounds the longest shard; the others are within one small file of the mean
    assert max(summen) <= max(max(z.values()), sum(summen) / len(summen) + 15)


def test_distribution_is_deterministic_and_unknown_files_count_five_seconds():
    a = av.verteile(["x.mjs", "y.mjs", "z.mjs"], {"x.mjs": 100.0}, ["a", "b"])
    b = av.verteile(["z.mjs", "y.mjs", "x.mjs"], {"x.mjs": 100.0}, ["a", "b"])
    assert a == b == {"a": ["x.mjs"], "b": ["y.mjs", "z.mjs"]}


def test_quiet_files_exist_and_are_in_no_shard():
    ruhig = [z.split("#")[0].strip() for z in open(f"{TESTS}/ruhig.txt").read().splitlines() if z.split("#")[0].strip()]
    assert ruhig and all(os.path.exists(f"{TESTS}/{f}") for f in ruhig)
    im_shard = {f for fs in echte_verteilung().values() for f in fs}
    assert not (set(ruhig) & im_shard)
    gen = os.path.join(TESTS, "..", "..", "generator", "tests")
    zeilen = [z.split("#")[0].strip() for z in open(f"{gen}/ruhig.txt").read().splitlines() if z.split("#")[0].strip()]
    assert zeilen and all(os.path.exists(f"{gen}/{f}") for f in zeilen)


# ---- the quiet stage in parallel packages (alles.sh --paket) ----------------------------------------------------------------------------

def ruhig_zeiten():
    return {**av.lies_zeiten(f"{TESTS}/serial_zeiten.txt"), **av.lies_zeiten(f"{TESTS}/ruhig_zeiten.txt")}


def ruhig_pakete(m, aus=None):
    """Packages 1..m and the core package m + 1, which takes a share of the page files too."""
    return [av.ruhig_paket(n, m, f"{TESTS}/ruhig.txt", ruhig_zeiten(), aus) for n in range(1, m + 2)]


def test_every_quiet_file_is_in_exactly_one_package_for_every_package_count():
    ruhig = {f"tests/{f}" for f in av.lies_ruhig(f"{TESTS}/ruhig.txt")}
    assert ruhig
    for m in (1, 2, 3, 4, 6):
        alle = [f for p in ruhig_pakete(m) for f in p]
        assert sorted(alle) == sorted(ruhig) and len(alle) == len(set(alle)), m


def test_quiet_packages_are_balanced_by_the_measured_seconds():
    z = ruhig_zeiten()
    for m in (2, 3, 4, 5):
        summen = [sum(z.get(f.removeprefix("tests/"), av.UNBEKANNT_S) for f in p) for p in ruhig_pakete(m)]
        summen[m] += av.KERN_RUHIG_S   # the core package carries core-ruhig and generator-ruhig first
        # one file (server_track_run.test.mjs, about 150 s) is longer than the rest together: it bounds the longest package, the others share the rest evenly;
        # the core package cannot be shorter than its own load (KERN_RUHIG_S: core-ruhig at CORE_RUHIG_J and generator-ruhig), so that load bounds it too (F4, 2026-12-20)
        assert max(summen) <= max(max(z[f] for f in av.lies_ruhig(f"{TESTS}/ruhig.txt")), av.KERN_RUHIG_S, sum(summen) / (m + 1) + 30), (m, summen)
        rest = sorted(summen)[:-1]
        assert max(rest) - min(rest) <= 30, (m, summen)


def test_quiet_packages_are_deterministic_and_pure_in_their_input_order():
    f = ["a.mjs", "b.mjs", "c.mjs", "d.mjs", "e.mjs"]
    z = {"a.mjs": 50.0, "b.mjs": 20.0, "c.mjs": 20.0, "d.mjs": 10.0}
    x = av.ruhig_pakete(f, z, 2)
    assert x == av.ruhig_pakete(list(reversed(f)), z, 2) == [["a.mjs", "e.mjs"], ["b.mjs", "c.mjs", "d.mjs"]]   # e.mjs: 5 s unknown, tie 50/50 goes to package 1
    assert av.ruhig_pakete([], {}, 3) == [[], [], []]
    assert av.ruhig_pakete(["a.mjs"], {}, 3) == [["a.mjs"], [], []]   # fewer files than packages: the rest stay empty


def test_the_core_package_starts_loaded_and_takes_files_only_when_the_others_are_as_long():
    # kern_vorlast: one more list, the core package, which carries its own seconds first (core-ruhig and generator-ruhig)
    z = {"a.mjs": 50.0, "b.mjs": 50.0, "c.mjs": 50.0, "d.mjs": 50.0, "e.mjs": 20.0}
    x = av.ruhig_pakete(list(z), z, 2, 60.0)
    assert x == [["a.mjs", "c.mjs"], ["b.mjs", "d.mjs"], ["e.mjs"]]   # 100 and 100 seconds are more than the core package's 60: only the shortest file goes there
    assert x == av.ruhig_pakete(list(reversed(list(z))), z, 2, 60.0)
    assert av.ruhig_pakete(["a.mjs"], z, 2, 10.0) == [["a.mjs"], [], []]   # a package without load comes before the loaded core package
    assert av.ruhig_pakete(["a.mjs"], z, 2) == [["a.mjs"], []]             # without kern_vorlast: m lists as before


def test_shard_g_starts_with_the_seconds_of_hand_1_and_ends_with_the_other_shards():
    # alles.sh: hand-1 and shard g take turns on instance g, so g's own files are shorter by what hand-1 needs (VORLAST)
    assert av.VORLAST == {"f": 1000.0, "g": 1000.0}   # f is py-carla's letter (alles.sh CYPHERDJ_TEST_INSTANZ=f), g is hand-1's
    v = av.verteile(["a", "b", "c", "d"], {"a": 100.0, "b": 100.0, "c": 100.0, "d": 100.0}, ["f", "g"], vorlast={"g": 150.0})
    assert v == {"f": ["a", "b", "d"], "g": ["c"]}   # g already carries 150 s: it gets one file of 100 s, f three


def test_the_real_table_leaves_shards_f_and_g_empty_because_py_carla_and_hand_1_hold_those_letters():
    # CI 252 to 254: hand-1 ran 469 to 477 s under the lock of instance g; a shard g in front of it would add its own share to that chain
    tests = av.lies_serial(f"{TESTS}/serial.txt")
    v = av.verteile(av.ohne_ruhig(tests, f"{TESTS}/ruhig.txt"), av.lies_zeiten(f"{TESTS}/serial_zeiten.txt"), av.SHARD_BUCHSTABEN, av.lies_fest(f"{TESTS}/serial_instanz.txt"), av.VORLAST)
    assert v["g"] == [], v["g"]
    assert v["f"] == [], v["f"]   # CI 256: py-carla found no free letter (94 skipped, ceiling 42) because every letter was a shard
    assert all(v[s] for s in av.SHARD_BUCHSTABEN if s not in ("f", "g"))


def test_the_quiet_times_file_names_only_quiet_files_and_no_file_bounds_the_packages():
    ruhig = av.lies_ruhig(f"{TESTS}/ruhig.txt")
    zeiten = av.lies_zeiten(f"{TESTS}/ruhig_zeiten.txt")
    assert zeiten and set(zeiten) <= ruhig
    assert max(zeiten.values()) <= 170, max(zeiten, key=zeiten.get)   # a longer file would bound the longest package again (server.test.mjs did, 560 s)


def test_a_betroffen_selection_restricts_the_packages(tmp_path):
    aus = tmp_path / "ui-ruhig.txt"
    aus.write_text("tests/server_track_run.test.mjs\ntests/sperre.test.mjs\n")
    p = ruhig_pakete(4, str(aus))
    assert sorted(f for x in p for f in x) == ["tests/server_track_run.test.mjs", "tests/lock.test.mjs"]
    assert sum(1 for x in p if x) == 2


def test_command_line_prints_a_package_and_refuses_a_bad_one(capsys):
    assert av.main(["--ruhig-paket", "1/4"]) == 0
    assert capsys.readouterr().out.split() == ruhig_pakete(4)[0]
    assert av.main(["--ruhig-paket", "5/4"]) == 0   # package M+1 is the core package: it takes a share of the page files too
    assert capsys.readouterr().out.split() == ruhig_pakete(4)[4]
    assert av.main(["--ruhig-paket", "6/4"]) == 2


def test_leerer_shard_druckt_nichts(tmp_path):
    """A shard the split leaves empty prints no line at all (CI 252: a blank line became `node --test tests/` in shard g)."""
    import subprocess, sys
    from pathlib import Path
    serial = tmp_path / "serial.txt"; serial.write_text("eins.test.mjs\n")
    zeiten = tmp_path / "zeiten.txt"; zeiten.write_text("eins.test.mjs 10\n")
    leer = tmp_path / "leer.txt"; leer.write_text("")
    skript = Path(__file__).resolve().parent.parent / "alles_verteilen.py"
    def lauf(shard):
        return subprocess.run([sys.executable, str(skript), "--serial", str(serial), "--zeiten", str(zeiten), "--fest", str(leer),
                               "--shards", "a,g", shard], capture_output=True, text=True, check=True).stdout
    assert lauf("a") == "eins.test.mjs\n"
    assert lauf("g") == ""
