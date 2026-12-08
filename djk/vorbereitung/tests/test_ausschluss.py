"""Exclusions and removable drives at queue time (library plan task 6): paths under a root's `ohne`, `ohne_ordner`, `ohne_endung`, unknown
endings and lengths outside 90 s to 20 min become rows `ausgeschlossen` with a reason, unreachable files `ohne_datei`; never run, but counted."""
import json
import os
import shutil
import sqlite3
import subprocess
import sys
from pathlib import Path

import pytest

from vorbereitung import job as auftrag

DJK = Path(__file__).resolve().parents[2]
HOST = "testhost"
WURZEL = "/musik"
MEDIATHEK = Path(os.environ.get("CYPHERDJ_MEDIATHEK_PROJEKT") or Path.home() / "projects" / "cypher-mediathek")

REGELN = [auftrag.Wurzel(pfad=WURZEL, ohne=(f"{WURZEL}/audiobooks",), ohne_ordner=frozenset({"Lessons"}), ohne_endung=frozenset({".txt"})),
          auftrag.Wurzel(pfad="/platte", ohne=(), ohne_ordner=frozenset(), ohne_endung=frozenset())]


def _sha(n: int) -> str:
    return f"{n:064x}"


def _bib(pfad: Path, zeilen) -> Path:
    """A library file with the columns the check reads: (sha, dauer_s, [(host, pfad, wurzel, erreichbar), ...])."""
    con = sqlite3.connect(pfad)
    con.executescript("""CREATE TABLE objekt(inhalt_sha256 TEXT PRIMARY KEY, dauer_s REAL, format TEXT);
      CREATE TABLE fundort(host TEXT NOT NULL, pfad TEXT NOT NULL, inhalt_sha256 TEXT, wurzel TEXT, erreichbar INTEGER, PRIMARY KEY(host, pfad));""")
    for sha, dauer, orte in zeilen:
        con.execute("INSERT INTO objekt VALUES(?,?,?)", (sha, dauer, "mp3"))
        for host, p, wz, da in orte:
            con.execute("INSERT INTO fundort VALUES(?,?,?,?,?)", (host, p, sha, wz, da))
    con.commit()
    con.close()
    return pfad


def _ort(p, wurzel=WURZEL, da=1, host=HOST):
    return (host, p, wurzel, da)


@pytest.fixture
def q(tmp_path):
    return auftrag.Auftrag(tmp_path / "auftrag.sqlite")


def _urteil(tmp_path, zeilen, **kw):
    db = _bib(tmp_path / "bib.sqlite", zeilen)
    f = auftrag.Filter(db, REGELN, host=HOST)
    return f.urteile([z[0] for z in zeilen]), f


def test_a_normal_track_is_open_and_keeps_its_path(tmp_path):
    u, _ = _urteil(tmp_path, [(_sha(1), 180.0, [_ort(f"{WURZEL}/a/lied.mp3")])])
    assert u[_sha(1)] == auftrag.Urteil("offen", f"{WURZEL}/a/lied.mp3", None)


@pytest.mark.parametrize("dauer,zustand,grund", [(30.0, "ausgeschlossen", "laenge"), (89.9, "ausgeschlossen", "laenge"), (90.0, "offen", None),
                                                  (180.0, "offen", None), (1200.0, "offen", None), (1200.1, "ausgeschlossen", "laenge"),
                                                  (1500.0, "ausgeschlossen", "laenge"), (None, "offen", None)])
def test_length_gate_90_s_to_20_min(tmp_path, dauer, zustand, grund):
    u, _ = _urteil(tmp_path, [(_sha(1), dauer, [_ort(f"{WURZEL}/lied.mp3")])])
    assert (u[_sha(1)].zustand, u[_sha(1)].grund) == (zustand, grund)


def test_the_ohne_subfolder_is_excluded_but_the_root_is_not(tmp_path):
    u, _ = _urteil(tmp_path, [(_sha(1), 180.0, [_ort(f"{WURZEL}/audiobooks/kapitel.mp3")]),
                              (_sha(2), 180.0, [_ort(f"{WURZEL}/audiobooks/tief/kapitel.mp3")]),
                              (_sha(3), 180.0, [_ort(f"{WURZEL}/audiobooks2/lied.mp3")]),
                              (_sha(4), 180.0, [_ort(f"{WURZEL}/lied.mp3")])])
    assert [(u[_sha(i)].zustand, u[_sha(i)].grund) for i in (1, 2, 3, 4)] == [
        ("ausgeschlossen", "ohne"), ("ausgeschlossen", "ohne"), ("offen", None), ("offen", None)]


def test_ohne_ordner_matches_a_folder_name_on_any_depth_but_not_the_file_name_or_the_root(tmp_path):
    u, _ = _urteil(tmp_path, [(_sha(1), 180.0, [_ort(f"{WURZEL}/x/Lessons/y/lied.mp3")]),
                              (_sha(2), 180.0, [_ort(f"{WURZEL}/x/Lessons.mp3")]),
                              (_sha(3), 180.0, [_ort("/platte/Lessons/lied.mp3", wurzel="/platte")]),
                              (_sha(4), 180.0, [_ort("/Lessons/platte/lied.mp3", wurzel="/Lessons/platte")])])
    assert u[_sha(1)].zustand == "ausgeschlossen" and u[_sha(1)].grund == "ohne"
    assert u[_sha(2)].zustand == "offen"
    assert u[_sha(3)].zustand == "offen"     # the second root has no such rule
    assert u[_sha(4)].zustand == "offen"     # an unknown root: no rules apply


def test_ohne_endung_and_unknown_endings(tmp_path):
    u, _ = _urteil(tmp_path, [(_sha(1), 180.0, [_ort(f"{WURZEL}/a.TXT")]), (_sha(2), 180.0, [_ort(f"{WURZEL}/a.mid")]),
                              (_sha(3), 180.0, [_ort(f"{WURZEL}/a.OGG")]), (_sha(4), 180.0, [_ort(f"{WURZEL}/a.wma")]),
                              (_sha(5), 180.0, [_ort(f"{WURZEL}/a")])])
    assert [(u[_sha(i)].zustand, u[_sha(i)].grund) for i in (1, 2, 3, 4, 5)] == [
        ("ausgeschlossen", "ohne"), ("ausgeschlossen", "format"), ("offen", None), ("offen", None), ("ausgeschlossen", "format")]


def test_the_format_list_is_the_analysis_list_plus_ogg_and_wma():
    lauf = (DJK / "workshop" / "werkstatt" / "run_inventory.py").read_text(encoding="utf-8")
    import ast
    alt = next(ast.literal_eval(n.value) for n in ast.parse(lauf).body if isinstance(n, ast.Assign) and n.targets[0].id == "ENDUNGEN")
    assert set(alt) <= set(auftrag.ENDUNGEN) and {".ogg", ".wma"} <= set(auftrag.ENDUNGEN)


def test_unreachable_files_are_ohne_datei_not_failed(tmp_path):
    u, _ = _urteil(tmp_path, [(_sha(1), 180.0, [_ort("/platte/lied.mp3", wurzel="/platte", da=0)]),
                              (_sha(2), 180.0, [_ort("/woanders/lied.mp3", host="anderer")]),
                              (_sha(3), 30.0, [_ort("/platte/kurz.mp3", wurzel="/platte", da=0)])])
    assert (u[_sha(1)].zustand, u[_sha(1)].grund) == ("ohne_datei", "nicht_erreichbar")
    assert (u[_sha(2)].zustand, u[_sha(2)].grund) == ("ohne_datei", "kein_fundort")   # only a copy on another host
    assert (u[_sha(3)].zustand, u[_sha(3)].grund) == ("ausgeschlossen", "laenge")      # an exclusion beats unreachable: it never runs anyway


def test_copies_use_the_reachable_allowed_one(tmp_path):
    u, _ = _urteil(tmp_path, [(_sha(1), 180.0, [_ort(f"{WURZEL}/audiobooks/kopie.mp3"), _ort("/platte/echt.mp3", wurzel="/platte", da=0),
                                                _ort(f"{WURZEL}/gut/kopie.mp3")])])
    assert u[_sha(1)] == auftrag.Urteil("offen", f"{WURZEL}/gut/kopie.mp3", None)


def test_an_excluded_copy_does_not_count_so_the_unreachable_one_decides(tmp_path):
    u, _ = _urteil(tmp_path, [(_sha(1), 180.0, [_ort(f"{WURZEL}/audiobooks/kopie.mp3"), _ort("/platte/echt.mp3", wurzel="/platte", da=0)])])
    assert (u[_sha(1)].zustand, u[_sha(1)].grund) == ("ohne_datei", "nicht_erreichbar")


def test_umlauts_apostrophes_spaces_and_hash_survive(tmp_path):
    p = f"{WURZEL}/Bjärk's Mix #1/Lied (live).mp3"
    u, _ = _urteil(tmp_path, [(_sha(1), 180.0, [_ort(p)])])
    assert u[_sha(1)] == auftrag.Urteil("offen", p, None)


def test_the_library_is_only_read(tmp_path):
    db = _bib(tmp_path / "bib.sqlite", [(_sha(1), 180.0, [_ort(f"{WURZEL}/a.mp3")])])
    f = auftrag.Filter(db, REGELN, host=HOST)
    f.urteile([_sha(1)])
    con = auftrag.oeffne_lesend(db)
    with pytest.raises(sqlite3.OperationalError):
        con.execute("DELETE FROM fundort")


def test_a_missing_library_is_an_error_not_an_empty_answer(tmp_path):
    with pytest.raises(auftrag.BibliothekFehler):
        auftrag.Filter(tmp_path / "gibtsnicht.sqlite", REGELN, host=HOST).urteile([_sha(1)])


def test_queue_rows_carry_state_reason_and_path(tmp_path, q):
    db = _bib(tmp_path / "bib.sqlite", [(_sha(1), 180.0, [_ort(f"{WURZEL}/a.mp3")]), (_sha(2), 30.0, [_ort(f"{WURZEL}/kurz.mp3")]),
                                         (_sha(3), 180.0, [_ort(f"{WURZEL}/audiobooks/b.mp3")]),
                                         (_sha(4), 180.0, [_ort("/platte/c.mp3", wurzel="/platte", da=0)])])
    r = q.fuege_hinzu([_sha(i) for i in (1, 2, 3, 4)], "ordner", pruefung=auftrag.Filter(db, REGELN, host=HOST))
    assert r == {"angefragt": 4, "neu": 4, "offen": 1, "ausgeschlossen": 2, "ohne_datei": 1, "gruende": {"laenge": 1, "ohne": 1, "nicht_erreichbar": 1}}
    assert [(q.zeile(_sha(i)).zustand, q.zeile(_sha(i)).grund) for i in (1, 2, 3, 4)] == [
        ("offen", None), ("ausgeschlossen", "laenge"), ("ausgeschlossen", "ohne"), ("ohne_datei", "nicht_erreichbar")]
    assert q.zeile(_sha(1)).pfad == f"{WURZEL}/a.mp3"
    assert q.zaehle()["ausgeschlossen"] == 2


def test_excluded_and_unreachable_rows_are_never_handed_out(tmp_path, q):
    db = _bib(tmp_path / "bib.sqlite", [(_sha(1), 180.0, [_ort(f"{WURZEL}/a.mp3")]), (_sha(2), 30.0, [_ort(f"{WURZEL}/kurz.mp3")]),
                                         (_sha(3), 180.0, [_ort("/platte/c.mp3", wurzel="/platte", da=0)])])
    q.fuege_hinzu([_sha(i) for i in (1, 2, 3)], "jetzt", pruefung=auftrag.Filter(db, REGELN, host=HOST))
    assert [p.sha for p in q.naechste(10)] == [_sha(1)]


def test_a_drive_that_comes_back_is_queued_when_the_track_is_added_again(tmp_path, q):
    ort = [_ort("/platte/c.mp3", wurzel="/platte", da=0)]
    db = _bib(tmp_path / "bib.sqlite", [(_sha(1), 180.0, ort)])
    q.fuege_hinzu([_sha(1)], "ordner", pruefung=auftrag.Filter(db, REGELN, host=HOST))
    assert q.zeile(_sha(1)).zustand == "ohne_datei"
    con = sqlite3.connect(db)
    con.execute("UPDATE fundort SET erreichbar=1")
    con.commit()
    con.close()
    q.fuege_hinzu([_sha(1)], "bestand", pruefung=auftrag.Filter(db, REGELN, host=HOST))
    z = q.zeile(_sha(1))
    assert (z.zustand, z.grund, z.prioritaet) == ("offen", None, 1)


def test_a_changed_rule_excludes_a_row_that_was_still_open(tmp_path, q):
    db = _bib(tmp_path / "bib.sqlite", [(_sha(1), 180.0, [_ort(f"{WURZEL}/neu/a.mp3")])])
    q.fuege_hinzu([_sha(1)], "ordner")
    assert q.zeile(_sha(1)).zustand == "offen"
    strenger = [auftrag.Wurzel(pfad=WURZEL, ohne=(f"{WURZEL}/neu",), ohne_ordner=frozenset(), ohne_endung=frozenset())]
    q.fuege_hinzu([_sha(1)], "ordner", pruefung=auftrag.Filter(db, strenger, host=HOST))
    assert (q.zeile(_sha(1)).zustand, q.zeile(_sha(1)).grund) == ("ausgeschlossen", "ohne")


def test_running_and_finished_rows_are_not_touched_by_a_new_check(tmp_path, q):
    db = _bib(tmp_path / "bib.sqlite", [(_sha(1), 30.0, [_ort(f"{WURZEL}/kurz.mp3")]), (_sha(2), 30.0, [_ort(f"{WURZEL}/kurz2.mp3")])])
    q.fuege_hinzu([_sha(1), _sha(2)], "ordner")
    q.naechste(1, pid=5)
    q.fertig(_sha(2))
    q.fuege_hinzu([_sha(1), _sha(2)], "ordner", pruefung=auftrag.Filter(db, REGELN, host=HOST))
    assert (q.zeile(_sha(1)).zustand, q.zeile(_sha(2)).zustand) == ("laeuft", "fertig")


def test_rules_come_from_the_mediathek_json_with_absolute_ohne_paths():
    text = json.dumps({"quelle": "q.toml", "wurzeln": [
        {"pfad": "/m", "typ": "track", "ohne": ["/m/hoer"], "ohne_ordner": ["Lessons"], "ohne_endung": [".ogg"]},
        {"pfad": "/n", "typ": "mix"}], "fern": []})
    r = auftrag.regeln_aus_json(text)
    assert r == [auftrag.Wurzel("/m", ("/m/hoer",), frozenset({"Lessons"}), frozenset({".ogg"})), auftrag.Wurzel("/n", (), frozenset(), frozenset())]


# --- with the real media library tools (the cypher-mediathek checkout), generated audio, a generated quellen file -------------------------------

pytestmark_echt = pytest.mark.skipif(not (MEDIATHEK / ".venv" / "bin" / "python").exists() or not shutil.which("ffmpeg"),
                                     reason="needs the cypher-mediathek checkout with its venv and ffmpeg")


def _ton(ziel: Path, sekunden: int):
    ziel.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", f"sine=frequency={300 + sekunden % 500}:duration={sekunden}:sample_rate=8000",
                    "-ac", "1", "-b:a", "8k", str(ziel)], check=True)


@pytestmark_echt
def test_real_scan_then_queue_with_generated_files(tmp_path):
    musik = tmp_path / "Musik ä"
    for rel, s in (("a/drei.mp3", 180), ("a/kurz.mp3", 30), ("a/lang.mp3", 1500), ("audiobooks/buch.mp3", 200), ("Lessons/x/lektion.mp3", 210)):
        _ton(musik / rel, s)
    quellen = tmp_path / "quellen.toml"
    quellen.write_text(f'[[wurzel]]\nname = "musik"\nart = "track"\npfad = "{musik}"\n[wurzel.mediathek]\nohne = ["audiobooks"]\n'
                       'ohne_ordner = ["Lessons"]\n', encoding="utf-8")
    py = str(MEDIATHEK / ".venv" / "bin" / "python")
    bib = tmp_path / "bib.sqlite"
    # the scan itself skips the ohne folders on new scans; the rows of an earlier scan are made by hand: scan without the rules first
    frei = tmp_path / "frei.toml"
    frei.write_text(f'[[wurzel]]\nname = "musik"\nart = "track"\npfad = "{musik}"\n', encoding="utf-8")
    subprocess.run([py, "-m", "mediathek", "--db", str(bib), "scan", "--quellen", str(frei), "--ohne-lesen"], cwd=MEDIATHEK, check=True, capture_output=True)
    shas = [r[0] for r in sqlite3.connect(bib).execute("SELECT inhalt_sha256 FROM fundort ORDER BY pfad")]
    assert len(shas) == 5
    datei = tmp_path / "sha.txt"
    datei.write_text("\n".join(shas) + "\n", encoding="utf-8")
    r = subprocess.run([sys.executable, "-m", "vorbereitung", "auftrag", "--prioritaet", "ordner", "--sha-datei", str(datei), "--db", str(bib),
                        "--quellen", str(quellen)], cwd=DJK, capture_output=True, text=True,
                       env={"HOME": str(tmp_path), "PATH": "/usr/bin:/bin", "CYPHERDJ_VORBEREITUNG": str(tmp_path / "z"),
                            "CYPHERDJ_MEDIATHEK_PROJEKT": str(MEDIATHEK)})
    assert r.returncode == 0, r.stderr
    erg = json.loads(r.stdout.strip().splitlines()[-1])
    assert (erg["angefragt"], erg["offen"], erg["ausgeschlossen"]) == (5, 1, 4), erg
    assert erg["gruende"] == {"laenge": 2, "ohne": 2}
    zeilen = {Path(z.pfad).name: (z.zustand, z.grund) for z in (auftrag.Auftrag(tmp_path / "z" / "auftrag.sqlite").zeile(s) for s in shas)}
    assert zeilen["drei.mp3"] == ("offen", None) and zeilen["kurz.mp3"] == ("ausgeschlossen", "laenge") and zeilen["lang.mp3"] == ("ausgeschlossen", "laenge")
    assert zeilen["buch.mp3"] == ("ausgeschlossen", "ohne") and zeilen["lektion.mp3"] == ("ausgeschlossen", "ohne")
