"""A package install has no media library: the queue command then reads the catalogue djk-bibliothek built (same file the page lists).
The real builder over generated files; the command line as the page and the agent call it."""
import json
import os
import socket
import sqlite3
import subprocess
import sys
import wave
from pathlib import Path

from bibliothek.catalog_build import baue
from bibliothek.config import Konfig, Wurzel
from bibliothek.features import MerkmalCache
from vorbereitung import job as auftrag

DJK = Path(__file__).resolve().parents[2]


def _wav(datei: Path, sekunden: int, n: int) -> Path:
    datei.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(datei), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(1000)
        w.writeframes(n.to_bytes(2, "little") + b"\0\0" * (1000 * sekunden - 1))
    return datei


def _welt(tmp_path: Path):
    musik = tmp_path / "Music"
    _wav(musik / "eins.wav", 100, 1)
    _wav(musik / "Album" / "zwei.wav", 120, 2)
    _wav(musik / "kurz.wav", 20, 3)
    _wav(tmp_path / "Loops" / "loop_126.wav", 8, 4)
    db = tmp_path / "library" / "mediathek.sqlite"          # never made: no media library on this machine
    ziel = tmp_path / "library" / "katalog.sqlite"
    baue(ziel, Konfig(1, [Wurzel(musik, "track"), Wurzel(tmp_path / "Loops", "loop")]), MerkmalCache(tmp_path / "cache.sqlite"), False, lambda n: None)
    con = sqlite3.connect(ziel)
    shas = {Path(p).name: s for s, p in con.execute("SELECT sha, pfad FROM katalog")}
    con.close()
    quellen = tmp_path / "quellen.toml"
    quellen.write_text(f'schema = 1\n[[wurzel]]\nname = "musik"\nart = "track"\npfad = "{musik}"\n', encoding="utf-8")
    return db, ziel, shas, quellen, musik


def _lauf(tmp_path, *args, **env):
    e = {"HOME": str(tmp_path), "PATH": "/usr/bin:/bin", "CYPHERDJ_VORBEREITUNG": str(tmp_path / "z"),
         "CYPHERDJ_MEDIATHEK_PROJEKT": str(tmp_path / "no-checkout"), **env}
    return subprocess.run([sys.executable, "-m", "vorbereitung", "auftrag", *args], cwd=DJK, capture_output=True, text=True, env=e)


def _zeilen(tmp_path):
    con = sqlite3.connect(tmp_path / "z" / "auftrag.sqlite")
    try:
        return {s: (z, g, Path(p).name) for s, z, g, p in con.execute("SELECT sha, zustand, grund, pfad FROM posten")}
    finally:
        con.close()


def test_a_track_named_by_its_mid_is_queued_from_the_catalogue(tmp_path):
    db, _ziel, shas, quellen, _m = _welt(tmp_path)
    r = _lauf(tmp_path, "--prioritaet", "jetzt", "--db", str(db), "--quellen", str(quellen), "--mid", shas["zwei.wav"][:16])
    assert r.returncode == 0, r.stderr
    assert json.loads(r.stdout)["offen"] == 1
    assert _zeilen(tmp_path) == {shas["zwei.wav"]: ("offen", None, "zwei.wav")}
    assert not db.exists(), "the queue never makes a media library"


def test_the_length_rule_holds_without_a_media_library_and_only_tracks_are_known(tmp_path):
    db, _ziel, shas, _q, _m = _welt(tmp_path)
    liste = tmp_path / "shas"
    liste.write_text(f"{shas['eins.wav']}\n{shas['kurz.wav']}\n{shas['loop_126.wav']}\n")
    r = _lauf(tmp_path, "--prioritaet", "ordner", "--db", str(db), "--sha-datei", str(liste))
    assert r.returncode == 0, r.stderr
    erg = json.loads(r.stdout)
    assert (erg["offen"], erg["ausgeschlossen"], erg["ohne_datei"], erg["gruende"]) == (1, 1, 1, {"laenge": 1, "kein_fundort": 1})
    assert _lauf(tmp_path, "--prioritaet", "jetzt", "--db", str(db), "--mid", shas["loop_126.wav"][:16]).returncode == 4


def test_folder_stock_and_set_selection_from_the_catalogue(tmp_path):
    db, _ziel, shas, quellen, _m = _welt(tmp_path)
    for wahl in (["--ordner", "musik"], ["--bestand"]):
        r = _lauf(tmp_path, "--prioritaet", "bestand", "--db", str(db), "--quellen", str(quellen), *wahl)
        assert r.returncode == 0, r.stderr
        assert json.loads(r.stdout)["angefragt"] == 3, (wahl, r.stdout)
    sets = tmp_path / "sets" / "evening"
    sets.mkdir(parents=True)
    (sets / "set.json").write_text(json.dumps({"name": "Evening", "posten": [{"art": "track", "material_id": shas["eins.wav"][:16]},
                                                                            {"art": "track", "material_id": "0" * 16}]}))
    r = _lauf(tmp_path, "--prioritaet", "set", "--db", str(db), "--set", "evening", CYPHERDJ_SAMMLUNGEN=str(tmp_path / "sets"))
    assert r.returncode == 0, r.stderr
    assert (json.loads(r.stdout)["angefragt"], json.loads(r.stdout)["unbekannt"]) == (1, 1)


def test_a_file_that_is_gone_or_leads_outside_the_folders_is_not_opened(tmp_path):
    db, _ziel, shas, _q, musik = _welt(tmp_path)
    (musik / "eins.wav").unlink()
    fremd = _wav(tmp_path / "elsewhere" / "x.wav", 100, 9)
    (musik / "Album" / "zwei.wav").unlink()
    (musik / "Album" / "zwei.wav").symlink_to(fremd)
    r = _lauf(tmp_path, "--prioritaet", "jetzt", "--db", str(db), "--mid", shas["eins.wav"][:16], shas["zwei.wav"][:16])
    assert r.returncode == 0, r.stderr
    assert {z for z, _g, _n in _zeilen(tmp_path).values()} == {"ohne_datei"}


def test_the_catalogue_variable_wins_and_a_foreign_catalogue_is_not_a_library(tmp_path):
    db, ziel, shas, _q, _m = _welt(tmp_path)
    anders = tmp_path / "other" / "k.sqlite"
    anders.parent.mkdir()
    ziel.rename(anders)
    args = ["--prioritaet", "jetzt", "--db", str(db), "--mid", shas["eins.wav"][:16]]
    assert _lauf(tmp_path, *args).returncode == 3
    r = _lauf(tmp_path, *args, CYPHERDJ_KATALOG=str(anders))
    assert r.returncode == 0, r.stderr
    con = sqlite3.connect(anders)
    con.execute("UPDATE stand SET wert = 'somebody-else' WHERE schluessel = 'erbauer'")
    con.commit()
    con.close()
    r = _lauf(tmp_path, *args, CYPHERDJ_KATALOG=str(anders))
    assert r.returncode == 3 and "media library" in r.stderr


def test_the_catalogue_path_of_a_test_instance_is_its_own(tmp_path):
    assert auftrag.katalog_datei(tmp_path / "m.sqlite", {"CYPHERDJ_INSTANZ": "c"}) == Path("/dev/shm/cypherdj-c/bibliothek/katalog.sqlite")
    assert auftrag.katalog_datei(tmp_path / "m.sqlite", {}) == tmp_path.resolve() / "katalog.sqlite"
