"""familien_probelauf.py: dry run of a family vocabulary extension over the untagged one-shots of the catalogue (read only)."""
import json
import sqlite3
import subprocess
import sys
from pathlib import Path

import pytest

HERE = Path(__file__).resolve().parent
CLI = HERE.parent / "familien_probelauf.py"
sys.path.insert(0, str(HERE.parent))
import familien_probelauf as fp  # noqa: E402

ROOT = "/lib"


def katalog(pfad: Path, zeilen: list) -> Path:
    """zeilen: (pack, rel under the pack incl. file name, instrument, typ)."""
    db = sqlite3.connect(pfad)
    db.execute("CREATE TABLE katalog(id INTEGER PRIMARY KEY, typ TEXT NOT NULL, pack TEXT, instrument TEXT, pfad TEXT, name TEXT)")
    for pack, rel, ins, typ in zeilen:
        name = rel.rsplit("/", 1)[-1].rsplit(".", 1)[0]
        db.execute("INSERT INTO katalog(typ, pack, instrument, pfad, name) VALUES (?,?,?,?,?)", (typ, pack, ins, f"{ROOT}/{pack}/{rel}", name))
    db.commit()
    db.close()
    return pfad


# ---- scope and matching --------------------------------------------------------------------------

def test_scope_is_the_path_below_the_pack_folder():
    assert fp.unter_pack("/a/b/Pack X/Samples/Hit.wav", "Pack X") == "Samples/Hit.wav"
    assert fp.unter_pack("/a/b/Pack X/Hit.wav", "Pack X") == "Hit.wav"


def test_scope_without_a_findable_pack_is_the_last_two_parts():
    assert fp.unter_pack("/a/b/c/d/Hit.wav", "nicht da") == "d/Hit.wav"
    assert fp.unter_pack("/Hit.wav", None) == "Hit.wav"


def test_file_name_token_wins_over_folder_and_innermost_folder_wins():
    assert fp.familie_aus("Drums/Guitar/Shaker Loud 1.wav")[:2] == ("shaker", "shaker")
    assert fp.familie_aus("Guitar/Noise/X 1.wav")[:2] == ("noise", "noise")


def test_repo_vocabulary_comes_first_and_is_named_as_such():
    assert fp.familie_aus("Drums/Kick Shaker.wav") == ("kick", None, "repo", "repo")


def test_study_tokens_and_their_families():
    erwartet = {"Shaker Soft.wav": "shaker", "Triangle 1.wav": "triangle", "Noise Sweep.wav": "noise", "Vocoder M 050.aif": "vocoder",
                "Acoustic Guitar C3.wav": "guitar", "Voice Aah 3.wav": "vocal", "Choir Hi.wav": "vocal"}
    for rel, fam in erwartet.items():
        assert fp.familie_aus(rel)[0] == fam, rel


def test_coarse_folder_family_ranks_below_every_fine_token_and_is_folder_only():
    f = fp.familie_aus("Idiophones/Struck Idiophones/Shaker - Legacy/take1.wav")
    assert f[0] == "shaker" and f[3] == "folder" and f[2] == 1
    g = fp.familie_aus("Membranophones/Struck Membranophones/Hit 12.wav")
    assert g == ("perc", "membranophones", 3, "folder")
    assert fp.familie_aus("Membranophones.wav") is None


def test_waves_can_be_switched_off():
    assert fp.familie_aus("Cello C3.wav", waves={1}) is None
    assert fp.familie_aus("Cello C3.wav", waves={1, 2})[0] == "strings"


def test_no_vocabulary_match_is_none():
    assert fp.familie_aus("Pack/Waveframe/pwm 17.aif") is None


# ---- the dry run --------------------------------------------------------------------------------------

ZEILEN = [
    ("P", "Drums/Shaker/Shaker A 1.wav", None, "oneshot"),
    ("P", "Drums/Shaker/Shaker A 2.wav", None, "oneshot"),
    ("P", "Texture/Noise 1.wav", None, "oneshot"),
    ("P", "Voice Box/Maike Aah 3.wav", None, "oneshot"),
    ("P", "Synth/Pwm 17.wav", None, "oneshot"),           # repo vocabulary: synth
    ("P", "Misc/Zork 9 Blip.wav", None, "oneshot"),       # nothing
    ("P", "Misc/Zork 9 Blop.wav", None, "oneshot"),       # nothing
    ("P", "Drums/Shaker/Tagged.wav", "perc", "oneshot"),  # already tagged: not counted
    ("P", "Loops/Shaker.wav", None, "loop"),              # not a one-shot: not counted
]


def lauf(tmp_path, **kw):
    db = katalog(tmp_path / "katalog.sqlite", ZEILEN)
    return fp.probelauf(db, **kw)


def test_counts_of_the_dry_run(tmp_path):
    r = lauf(tmp_path)
    assert r["einzelsounds"] == 8 and r["ohne_instrument"] == 7
    assert r["repo_vokabular"]["gedeckt"] == 1
    assert r["erweiterung"]["gedeckt"] == 4 and r["erweiterung"]["anteil_prozent"] == pytest.approx(4 / 7 * 100, abs=0.1)
    assert r["unabgedeckt"] == 2
    je = {t["token"]: t for t in r["tokens"]}
    assert je["shaker"]["neu"] == 2 and je["shaker"]["irgendwo"] == 2 and je["shaker"]["familie"] == "shaker"
    assert je["noise"]["neu"] == 1 and je["aah"]["neu"] == 1 and je["aah"]["familie"] == "vocal"
    assert "triangle" not in je or je["triangle"]["neu"] == 0
    assert r["familien"] == {"shaker": 2, "noise": 1, "vocal": 1}


def test_cumulative_coverage_by_wave(tmp_path):
    w = lauf(tmp_path)["erweiterung"]["je_welle"]
    assert w["1"] == 4 and w["1+2"] == 4 and w["1+2+3"] == 4


def test_top_unmatched_tokens_skip_digits_and_single_letters(tmp_path):
    r = lauf(tmp_path)
    top = {t["token"]: t for t in r["unabgedeckte_tokens"]}
    assert top["zork"]["zeilen"] == 2 and top["blip"]["zeilen"] == 1
    assert "9" not in top and all(len(t) > 1 for t in top)
    assert top["zork"]["im_namen"] == 2 and top["zork"]["im_ordner"] == 0
    assert top["misc"]["im_ordner"] == 2 and top["misc"]["im_namen"] == 0
    assert list(top)[0] in ("zork", "misc")   # most frequent first
    assert len(r["unabgedeckte_tokens"]) <= 40


def test_top_unmatched_limit_is_forty(tmp_path):
    zeilen = [("P", f"M/T{i:02d}x{j}.wav", None, "oneshot") for i in range(60) for j in range(2)]
    r = fp.probelauf(katalog(tmp_path / "k.sqlite", zeilen))
    assert len(r["unabgedeckte_tokens"]) == 40


def test_sample_is_fifty_proposals_stratified_and_deterministic(tmp_path):
    zeilen = [("P", f"Shaker/S{i}.wav", None, "oneshot") for i in range(80)] + [("P", f"Noise/N{i}.wav", None, "oneshot") for i in range(5)]
    db = katalog(tmp_path / "k.sqlite", zeilen)
    a = fp.probelauf(db, probe=50)["probe"]
    b = fp.probelauf(db, probe=50)["probe"]
    assert a == b and len(a) == 50
    assert {p["familie"] for p in a} == {"shaker", "noise"}
    assert sum(p["familie"] == "noise" for p in a) == 5          # a small family appears in full, the big one fills up
    assert all(set(p) == {"datei", "familie", "token", "welle", "wo"} for p in a)
    assert all(p["datei"].startswith(f"{ROOT}/P/") for p in a)


def test_sample_is_smaller_when_there_are_fewer_proposals(tmp_path):
    assert len(lauf(tmp_path, probe=50)["probe"]) == 4


def test_agreement_with_the_tagged_rows(tmp_path):
    zeilen = [("P", "Drums/Kick 1.wav", "kick", "oneshot"), ("P", "Drums/Snare 1.wav", "snare", "oneshot"),
              ("P", "Drums/Kick 2.wav", "perc", "oneshot"), ("P", "Misc/Zork.wav", "synth", "oneshot")]
    r = fp.probelauf(katalog(tmp_path / "k.sqlite", zeilen), abgleich_jeder=1)
    a = r["abgleich_repo_regel"]
    assert a["geprueft"] == 4 and a["gleich"] == 2 and a["repo_kennt_nichts"] == 1 and a["anderer_wert"] == 1


# ---- read only, command line ---------------------------------------------------------------------------

def test_the_catalogue_is_opened_read_only(tmp_path):
    db = katalog(tmp_path / "k.sqlite", ZEILEN)
    con = fp.oeffne(db)
    with pytest.raises(sqlite3.OperationalError):
        con.execute("CREATE TABLE x(a)")
    con.close()


def run(args):
    return subprocess.run([sys.executable, str(CLI), *map(str, args)], capture_output=True, text=True)


def test_cli_prints_json_writes_the_sample_and_leaves_the_catalogue_alone(tmp_path):
    db = katalog(tmp_path / "katalog.sqlite", ZEILEN)
    vorher = (db.stat().st_mtime_ns, db.stat().st_size)
    probe = tmp_path / "out" / "probe.tsv"
    r = run(["--katalog", db, "--probe-datei", probe, "--json"])
    assert r.returncode == 0, r.stderr
    j = json.loads(r.stdout)
    assert j["erweiterung"]["gedeckt"] == 4
    zeilen = probe.read_text().splitlines()
    assert zeilen[0] == "file\tfamily\ttoken\twave\twhere" and len(zeilen) == 5
    assert (db.stat().st_mtime_ns, db.stat().st_size) == vorher
    assert sorted(p.name for p in tmp_path.iterdir()) == ["katalog.sqlite", "out"]   # no journal, no copy next to the catalogue


def test_cli_text_report_names_the_numbers(tmp_path):
    db = katalog(tmp_path / "katalog.sqlite", ZEILEN)
    r = run(["--katalog", db])
    assert r.returncode == 0, r.stderr
    assert "one-shots without instrument: 7" in r.stdout and "covered by the extension: 4 (57.1 percent)" in r.stdout
    assert "shaker" in r.stdout and "zork" in r.stdout


def test_cli_refuses_to_write_the_sample_over_a_sqlite_file(tmp_path):
    db = katalog(tmp_path / "katalog.sqlite", ZEILEN)
    r = run(["--katalog", db, "--probe-datei", tmp_path / "tags.sqlite"])
    assert r.returncode == 2 and "sqlite" in r.stderr
    assert not (tmp_path / "tags.sqlite").exists()


def test_cli_missing_catalogue(tmp_path):
    r = run(["--katalog", tmp_path / "nichts.sqlite"])
    assert r.returncode == 2 and "no catalogue" in r.stderr
    assert not (tmp_path / "nichts.sqlite").exists()
