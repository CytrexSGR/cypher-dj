"""Priority queue (own SQLite file): order, upgrade-only priorities, concurrent claims, orphan reset, counts, the command line."""
import json
import multiprocessing
import os
import shutil
import sqlite3
import subprocess
import sys
from pathlib import Path

import pytest

from vorbereitung import job as auftrag

DJK = Path(__file__).resolve().parents[2]
MEDIATHEK = Path(os.environ.get("CYPHERDJ_MEDIATHEK_PROJEKT") or Path.home() / "projects" / "cypher-mediathek")


def _sha(n: int) -> str:
    return f"{n:064x}"


@pytest.fixture
def q(tmp_path):
    return auftrag.Auftrag(tmp_path / "ordner" / "auftrag.sqlite")


def test_table_has_the_planned_columns(q):
    spalten = [r[1] for r in sqlite3.connect(q.pfad).execute("PRAGMA table_info(posten)")]
    for s in ("sha", "pfad", "prioritaet", "zustand", "versuche", "grund", "stufe", "geaendert"):
        assert s in spalten


def test_priority_names_and_numbers():
    assert auftrag.PRIORITAETEN == {"jetzt": 0, "ordner": 1, "set": 2, "zuletzt": 3, "bestand": 4}


def test_next_orders_by_priority_then_insert_order(q):
    q.fuege_hinzu([_sha(1), _sha(2)], "bestand")
    q.fuege_hinzu([_sha(3), _sha(4)], "ordner")
    q.fuege_hinzu([_sha(5)], "jetzt")
    q.fuege_hinzu([_sha(6)], "ordner")
    assert [p.sha for p in q.naechste(10)] == [_sha(5), _sha(3), _sha(4), _sha(6), _sha(1), _sha(2)]


def test_next_marks_rows_running_with_the_pid_and_takes_each_row_once(q):
    q.fuege_hinzu([_sha(i) for i in range(5)], "ordner")
    a = q.naechste(2, pid=4242)
    b = q.naechste(10, pid=4242)
    assert len(a) == 2 and len(b) == 3 and not {p.sha for p in a} & {p.sha for p in b}
    assert all(p.zustand == "laeuft" for p in a + b)
    assert q.naechste(1) == []
    con = sqlite3.connect(q.pfad)
    assert {r[0] for r in con.execute("SELECT pid FROM posten")} == {4242}


def test_a_better_priority_upgrades_a_worse_never_the_other_way(q):
    q.fuege_hinzu([_sha(1)], "bestand")
    q.fuege_hinzu([_sha(1)], "jetzt")
    q.fuege_hinzu([_sha(1)], "bestand")
    assert q.zeile(_sha(1)).prioritaet == 0
    assert q.zaehle()["offen"] == 1


def test_adding_twice_does_not_reset_a_finished_or_failed_row(q):
    q.fuege_hinzu([_sha(1), _sha(2)], "ordner")
    q.naechste(2)
    q.fertig(_sha(1))
    q.fehler(_sha(2), "zeitlimit", stufe="analyse")
    q.fuege_hinzu([_sha(1), _sha(2)], "jetzt")
    assert (q.zeile(_sha(1)).zustand, q.zeile(_sha(2)).zustand) == ("fertig", "fehler")
    assert q.zeile(_sha(2)).grund == "zeitlimit" and q.zeile(_sha(2)).stufe == "analyse" and q.zeile(_sha(2)).versuche == 1
    assert q.zeile(_sha(1)).prioritaet == 0


def test_the_result_counts_the_states_of_the_asked_tracks(q):
    q.fuege_hinzu([_sha(1)], "ordner")
    r = q.fuege_hinzu([_sha(1), _sha(2), _sha(2)], "ordner")
    assert r == {"angefragt": 2, "neu": 1, "offen": 2}


def test_unreachable_and_failed_helpers_set_state_and_reason(q):
    q.fuege_hinzu([_sha(1), _sha(2)], "ordner")
    q.ohne_datei(_sha(1), "wechselplatte")
    q.fehler(_sha(2), "format")
    assert (q.zeile(_sha(1)).zustand, q.zeile(_sha(1)).grund) == ("ohne_datei", "wechselplatte")
    assert q.zaehle() == {"offen": 0, "laeuft": 0, "fertig": 0, "fehler": 1, "ohne_datei": 1, "ausgeschlossen": 0, "ohne_takt": 0}


def test_orphans_of_dead_runners_go_back_to_open(q):
    q.fuege_hinzu([_sha(1), _sha(2), _sha(3)], "ordner")
    q.naechste(1, pid=111)
    q.naechste(1, pid=222)
    n = q.zuruecksetzen_verwaiste(lambda pid: pid == 222)
    assert n == 1
    z = {s: q.zeile(s).zustand for s in (_sha(1), _sha(2), _sha(3))}
    assert z == {_sha(1): "offen", _sha(2): "laeuft", _sha(3): "offen"}
    assert q.zeile(_sha(1)).pid is None


def _hole(args):
    pfad, n = args
    q = auftrag.Auftrag(pfad)
    mein = []
    while True:
        z = q.naechste(1, pid=n)
        if not z:
            return mein
        mein.append(z[0].sha)


def test_two_processes_never_get_the_same_row(q, tmp_path):
    q.fuege_hinzu([_sha(i) for i in range(300)], "ordner")
    with multiprocessing.get_context("spawn").Pool(2) as pool:
        a, b = pool.map(_hole, [(str(q.pfad), 1), (str(q.pfad), 2)])
    assert len(a) + len(b) == 300 and not set(a) & set(b)


def test_a_reader_cannot_write(q):
    q.fuege_hinzu([_sha(1)], "ordner")
    con = auftrag.oeffne_lesend(q.pfad)
    with pytest.raises(sqlite3.OperationalError):
        con.execute("DELETE FROM posten")


def test_bad_sha_is_refused(q):
    with pytest.raises(ValueError):
        q.fuege_hinzu(["", "a b"], "ordner")
    with pytest.raises(ValueError):
        q.fuege_hinzu([_sha(1)], "sofort")


def _cli(tmp_path, *args, **extra):
    return subprocess.run([sys.executable, "-m", "vorbereitung", "auftrag", *args], cwd=DJK, capture_output=True, text=True, check=False,
                          env={"HOME": str(tmp_path), "PATH": "/usr/bin:/bin", "CYPHERDJ_VORBEREITUNG": str(tmp_path / "z"), **extra})


def test_cli_takes_a_sha_file_and_prints_counts(tmp_path):
    f = tmp_path / "sha.txt"
    f.write_text(f"{_sha(1)}\n\n{_sha(2)}\n{_sha(1)}\n", encoding="utf-8")
    r = _cli(tmp_path, "--prioritaet", "ordner", "--sha-datei", str(f), "--ohne-pruefung")
    assert r.returncode == 0, r.stderr
    assert json.loads(r.stdout.strip().splitlines()[-1]) == {"angefragt": 2, "neu": 2, "offen": 2}
    assert auftrag.Auftrag(tmp_path / "z" / "auftrag.sqlite").zaehle()["offen"] == 2


def test_cli_takes_shas_on_the_command_line(tmp_path):
    r = _cli(tmp_path, "--prioritaet", "jetzt", "--sha", _sha(7), _sha(8), "--ohne-pruefung")
    assert r.returncode == 0, r.stderr
    assert json.loads(r.stdout)["angefragt"] == 2


def test_cli_without_a_source_or_with_a_bad_priority_is_a_usage_error(tmp_path):
    assert _cli(tmp_path, "--prioritaet", "ordner").returncode == 2
    assert _cli(tmp_path, "--prioritaet", "sofort", "--sha", _sha(1)).returncode == 2


def test_cli_refuses_without_a_check_unless_told_to(tmp_path):
    # the check needs the media library; without it nothing is queued (an unfiltered queue would prepare excluded tracks)
    r = _cli(tmp_path, "--prioritaet", "ordner", "--sha", _sha(1), "--db", str(tmp_path / "gibtsnicht.sqlite"))
    assert r.returncode == 3 and "media library" in r.stderr
    assert not (tmp_path / "z" / "auftrag.sqlite").exists() or auftrag.Auftrag(tmp_path / "z" / "auftrag.sqlite").zaehle()["offen"] == 0


# --- selecting tracks: --ordner, --set, --bestand ------------------------------------------------------------------------------------------

HOST = "testhost"


def _psha(n: int) -> str:
    """A sha whose first 16 characters differ per track (a mid is such a prefix)."""
    return f"{n:016x}" + "0" * 48


def _bib(pfad: Path, orte) -> Path:
    """A library file with the columns the selection reads: orte is a list of (sha, host, path, root, reachable)."""
    con = sqlite3.connect(pfad)
    con.executescript("""CREATE TABLE objekt(inhalt_sha256 TEXT PRIMARY KEY, dauer_s REAL, format TEXT);
      CREATE TABLE fundort(host TEXT NOT NULL, pfad TEXT NOT NULL, inhalt_sha256 TEXT, wurzel TEXT, erreichbar INTEGER, PRIMARY KEY(host, pfad));""")
    for sha in dict.fromkeys(o[0] for o in orte):
        con.execute("INSERT INTO objekt VALUES(?,?,?)", (sha, 180.0, "mp3"))
    for sha, host, p, wz, da in orte:
        con.execute("INSERT INTO fundort VALUES(?,?,?,?,?)", (host, p, sha, wz, da))
    con.commit()
    con.close()
    return pfad


def _quellen(pfad: Path, *wurzeln) -> Path:
    """wurzeln: (name, art, path); an extra table of another host proves that the path of this host is used."""
    text = "schema = 1\n" + "".join(f'[[wurzel]]\nname = "{n}"\nart = "{a}"\npfad = "{p}"\n[wurzel.pfade]\nanderer = "/woanders"\n' for n, a, p in wurzeln)
    pfad.write_text(text, encoding="utf-8")
    return pfad


def _ordner_welt(tmp_path):
    """Two track roots (one with a folder in it and an umlaut), a sample root, a mix root nested in the first, an unreachable file, a foreign host."""
    a, b, s = "/musik/tech ä", "/zweit", "/proben"
    orte = [(_psha(1), HOST, f"{a}/gross/1.mp3", a, 1), (_psha(2), HOST, f"{a}/gross/2.mp3", a, 1), (_psha(3), HOST, f"{a}/gross/3.mp3", a, 1),
            (_psha(4), HOST, f"{a}/klein/4.mp3", a, 1), (_psha(5), HOST, f"{a}/gross/5.mp3", a, 0), (_psha(6), "fremd", f"{a}/gross/6.mp3", a, 1),
            (_psha(7), HOST, f"{a}/mix/7.mp3", f"{a}/mix", 1), (_psha(8), HOST, f"{b}/8.mp3", b, 1), (_psha(9), HOST, f"{s}/9.wav", s, 1)]
    return _bib(tmp_path / "bib.sqlite", orte), _quellen(tmp_path / "quellen.toml", ("tech", "track", a), ("mix", "mix", f"{a}/mix"), ("zweit", "track", b),
                                                         ("proben", "sample", s))


def _qcli(tmp_path, *args, **extra):
    return _cli(tmp_path, "--host", HOST, "--ohne-pruefung", *args, **extra)


def _offen(tmp_path) -> list[str]:
    return [p.sha for p in auftrag.Auftrag(tmp_path / "z" / "auftrag.sqlite").naechste(100)]


def test_folder_queues_the_reachable_tracks_of_that_root_of_this_host_only(tmp_path):
    db, qf = _ordner_welt(tmp_path)
    r = _qcli(tmp_path, "--prioritaet", "ordner", "--ordner", "tech", "--db", str(db), "--quellen", str(qf))
    assert r.returncode == 0, r.stderr
    assert json.loads(r.stdout.strip().splitlines()[-1]) == {"angefragt": 4, "neu": 4, "offen": 4}
    assert _offen(tmp_path) == [_psha(1), _psha(2), _psha(3), _psha(4)]   # not the unreachable 5, the foreign host's 6, the nested mix root's 7


def test_folder_with_an_unknown_name_or_not_a_track_root_queues_nothing(tmp_path):
    db, qf = _ordner_welt(tmp_path)
    for name in ("gibtsnicht", "proben", "mix"):
        r = _qcli(tmp_path, "--prioritaet", "ordner", "--ordner", name, "--db", str(db), "--quellen", str(qf))
        assert r.returncode == 4 and "track root" in r.stderr, (name, r.stderr)
    assert not (tmp_path / "z" / "auftrag.sqlite").exists()


def _sets(tmp_path, **sets):
    """sets: slug -> (name, postenliste); posten entries are (art, material_id)."""
    for slug, (name, posten) in sets.items():
        d = tmp_path / "sets" / slug
        d.mkdir(parents=True)
        (d / "set.json").write_text(json.dumps({"schema": 1, "name": name, "angelegt": "x", "notiz": "", "ablauf": None, "posten": [
            {"id": f"p{i}", "art": art, "material_id": mid} for i, (art, mid) in enumerate(posten)]}), encoding="utf-8")
    return tmp_path / "sets"


def test_set_queues_its_tracks_by_slug_or_by_name_and_counts_the_unknown(tmp_path):
    db, _ = _ordner_welt(tmp_path)
    ordner = _sets(tmp_path, **{"freitag-nacht": ("Freitag Nacht", [("track", _psha(3)[:16]), ("loop", _psha(1)[:16]), ("track", _psha(1)[:16]),
                                                                     ("track", "f" * 16), ("muster", None), ("track", _psha(3)[:16])])})
    for wer in ("freitag-nacht", "Freitag Nacht"):
        r = _qcli(tmp_path, "--prioritaet", "set", "--set", wer, "--db", str(db), CYPHERDJ_SAMMLUNGEN=str(ordner))
        assert r.returncode == 0, r.stderr
        assert json.loads(r.stdout.strip().splitlines()[-1]) == {"angefragt": 2, "neu": 2 if wer == "freitag-nacht" else 0, "offen": 2, "unbekannt": 1}
    assert _offen(tmp_path) == [_psha(3), _psha(1)]   # the order of the set


def test_set_with_an_unknown_name_is_refused(tmp_path):
    db, _ = _ordner_welt(tmp_path)
    ordner = _sets(tmp_path, eins=("Eins", [("track", _psha(1)[:16])]))
    r = _qcli(tmp_path, "--prioritaet", "set", "--set", "zwei", "--db", str(db), CYPHERDJ_SAMMLUNGEN=str(ordner))
    assert r.returncode == 4 and "set" in r.stderr


def _bestand_welt(tmp_path):
    """Track root `m` with folders big (3 tracks), small (1), mid (2) and a loose file; a mix root and a sample root that must stay out."""
    m = "/m"
    n = iter(range(1, 100))
    orte = [(_psha(next(n)), HOST, f"{m}/{ordner}/t.mp3" if i == 0 else f"{m}/{ordner}/t{i}.mp3", m, 1)
            for ordner, anzahl in (("small", 1), ("big", 3), ("mid", 2)) for i in range(anzahl)]
    orte.append((_psha(next(n)), HOST, f"{m}/lose.mp3", m, 1))
    orte.append((_psha(50), HOST, "/mixe/x.mp3", "/mixe", 1))
    orte.append((_psha(51), HOST, "/proben/y.wav", "/proben", 1))
    orte.append((_psha(52), HOST, f"{m}/big/weg.mp3", m, 0))
    qf = _quellen(tmp_path / "quellen.toml", ("m", "track", m), ("mixe", "mix", "/mixe"), ("proben", "sample", "/proben"))
    return _bib(tmp_path / "bib.sqlite", orte), qf


def test_stock_queues_every_reachable_track_of_the_track_roots_largest_folder_first(tmp_path):
    db, qf = _bestand_welt(tmp_path)
    r = _qcli(tmp_path, "--prioritaet", "bestand", "--bestand", "--db", str(db), "--quellen", str(qf))
    assert r.returncode == 0, r.stderr
    assert json.loads(r.stdout.strip().splitlines()[-1]) == {"angefragt": 7, "neu": 7, "offen": 7}
    # by default the folder with the most tracks first (big 2..4, mid 5..6, then the one-track folder and the loose file), inside a folder by path
    assert _offen(tmp_path) == [_psha(i) for i in (2, 3, 4, 5, 6, 1, 7)]


def test_stock_order_follows_a_configured_list_of_names(tmp_path):
    db, qf = _bestand_welt(tmp_path)
    r = _qcli(tmp_path, "--prioritaet", "bestand", "--bestand", "--db", str(db), "--quellen", str(qf), "--reihenfolge", "small,mid")
    assert r.returncode == 0, r.stderr
    assert _offen(tmp_path) == [_psha(i) for i in (1, 5, 6, 2, 3, 4, 7)]   # listed names first, the rest in the default order


def test_stock_order_reads_the_list_from_the_state_folder(tmp_path):
    db, qf = _bestand_welt(tmp_path)
    (tmp_path / "z").mkdir()
    (tmp_path / "z" / "reihenfolge.json").write_text(json.dumps({"reihenfolge": ["mid"]}), encoding="utf-8")
    r = _qcli(tmp_path, "--prioritaet", "bestand", "--bestand", "--db", str(db), "--quellen", str(qf))
    assert r.returncode == 0, r.stderr
    assert _offen(tmp_path)[:2] == [_psha(5), _psha(6)]


def test_stock_a_root_name_in_the_list_puts_that_whole_root_first(tmp_path):
    db, _ = _bestand_welt(tmp_path)
    qf = _quellen(tmp_path / "q2.toml", ("m", "track", "/m"), ("neu", "track", "/neu"))
    con = sqlite3.connect(db)
    con.execute("INSERT INTO objekt VALUES(?,?,?)", (_psha(60), 180.0, "mp3"))
    con.execute("INSERT INTO fundort VALUES(?,?,?,?,?)", (HOST, "/neu/z.mp3", _psha(60), "/neu", 1))
    con.commit()
    con.close()
    r = _qcli(tmp_path, "--prioritaet", "bestand", "--bestand", "--db", str(db), "--quellen", str(qf), "--reihenfolge", "neu")
    assert r.returncode == 0, r.stderr
    assert _offen(tmp_path)[0] == _psha(60)


def test_stock_selection_leaves_the_media_library_untouched(tmp_path):
    db, qf = _bestand_welt(tmp_path)
    vorher = db.read_bytes()
    assert _qcli(tmp_path, "--prioritaet", "bestand", "--bestand", "--db", str(db), "--quellen", str(qf)).returncode == 0
    assert db.read_bytes() == vorher and not list(tmp_path.glob("bib.sqlite-*"))


def test_stock_without_a_media_library_queues_nothing(tmp_path):
    _, qf = _bestand_welt(tmp_path)
    r = _qcli(tmp_path, "--prioritaet", "bestand", "--bestand", "--db", str(tmp_path / "gibtsnicht.sqlite"), "--quellen", str(qf))
    assert r.returncode == 3 and "media library" in r.stderr
    assert not (tmp_path / "z" / "auftrag.sqlite").exists()


def test_selecting_functions_work_without_the_command_line(tmp_path):
    db, qf = _bestand_welt(tmp_path)
    from quellen.file import lies
    wurzeln = [(w.name, w.pfad) for w in lies(qf).wurzeln if w.art == "track"]
    assert auftrag.waehle_bestand(db, wurzeln, HOST) == [_psha(i) for i in (2, 3, 4, 5, 6, 1, 7)]
    assert auftrag.waehle_ordner(db, "/m", HOST) == [_psha(i) for i in (2, 3, 4, 7, 5, 6, 1)]   # by path


@pytest.mark.skipif(not (MEDIATHEK / ".venv" / "bin" / "python").exists() or not shutil.which("ffmpeg"),
                    reason="needs the cypher-mediathek checkout with its venv and ffmpeg")
def test_real_scan_then_folder_and_stock_selection_with_the_check(tmp_path):
    musik = tmp_path / "Musik ä"
    for rel, s in (("a/drei.mp3", 180), ("a/kurz.mp3", 30), ("b/vier.mp3", 200)):
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", f"sine=frequency={300 + s}:duration={s}:sample_rate=8000", "-ac", "1", "-b:a",
                        "8k", "-f", "mp3", str(_mkdir(musik / rel))], check=True)
    quellen = tmp_path / "quellen.toml"
    quellen.write_text(f'schema = 1\n[[wurzel]]\nname = "musik"\nart = "track"\npfad = "{musik}"\n', encoding="utf-8")
    py = str(MEDIATHEK / ".venv" / "bin" / "python")
    bib = tmp_path / "bib.sqlite"
    subprocess.run([py, "-m", "mediathek", "--db", str(bib), "scan", "--quellen", str(quellen), "--ohne-lesen"], cwd=MEDIATHEK, check=True, capture_output=True)
    env = {"HOME": str(tmp_path), "PATH": "/usr/bin:/bin", "CYPHERDJ_MEDIATHEK_PROJEKT": str(MEDIATHEK)}
    for n, wahl in enumerate((["--ordner", "musik"], ["--bestand"])):
        r = subprocess.run([sys.executable, "-m", "vorbereitung", "auftrag", "--prioritaet", "bestand", *wahl, "--db", str(bib), "--quellen", str(quellen)],
                           cwd=DJK, capture_output=True, text=True, env={**env, "CYPHERDJ_VORBEREITUNG": str(tmp_path / f"z{n}")})
        assert r.returncode == 0, r.stderr
        erg = json.loads(r.stdout.strip().splitlines()[-1])
        assert (erg["angefragt"], erg["offen"], erg["ausgeschlossen"], erg["gruende"]) == (3, 2, 1, {"laenge": 1}), (wahl, erg)
        assert [Path(p.pfad).name for p in auftrag.Auftrag(tmp_path / f"z{n}" / "auftrag.sqlite").naechste(10)] == ["drei.mp3", "vier.mp3"]


def _mkdir(datei: Path) -> Path:
    datei.parent.mkdir(parents=True, exist_ok=True)
    return datei


# --- what the runner needs (library plan task 10): give a row back, take one named row, bring back rows whose file is there again ---------------

def _setze_pfad(q, sha, pfad):
    con = sqlite3.connect(q.pfad)
    con.execute("UPDATE posten SET pfad = ? WHERE sha = ?", (pfad, sha))
    con.commit()
    con.close()


def test_giving_a_row_back_makes_it_open_again_without_a_failure_mark(q):
    q.fuege_hinzu([_sha(1)], "ordner")
    q.naechste(1, pid=7)
    q.zurueck(_sha(1))
    z = q.zeile(_sha(1))
    assert (z.zustand, z.pid, z.versuche, z.grund) == ("offen", None, 0, None)
    assert [p.sha for p in q.naechste(1)] == [_sha(1)]


def test_taking_one_named_row_marks_it_running_and_keeps_its_priority_or_better(q):
    q.fuege_hinzu([_sha(1), _sha(2)], "bestand")
    p = q.nimm(_sha(2), pid=11, prioritaet="jetzt")
    assert (p.sha, p.zustand, p.pid, p.prioritaet) == (_sha(2), "laeuft", 11, 0)
    assert q.zeile(_sha(1)).zustand == "offen"


@pytest.mark.parametrize("zustand", ["offen", "fehler", "fertig", "ohne_datei"])
def test_a_named_row_can_be_taken_from_these_states(q, zustand):
    q.fuege_hinzu([_sha(1)], "bestand")
    {"fehler": lambda: q.fehler(_sha(1), "x"), "fertig": lambda: q.fertig(_sha(1)), "ohne_datei": lambda: q.ohne_datei(_sha(1)),
     "offen": lambda: None}[zustand]()
    assert q.nimm(_sha(1), pid=5).zustand == "laeuft"


@pytest.mark.parametrize("zustand", ["laeuft", "ausgeschlossen"])
def test_a_named_row_that_runs_or_is_excluded_is_not_taken(q, zustand):
    q.fuege_hinzu([_sha(1)], "bestand")
    con = sqlite3.connect(q.pfad)
    con.execute("UPDATE posten SET zustand = ? WHERE sha = ?", (zustand, _sha(1)))
    con.commit()
    con.close()
    assert q.nimm(_sha(1), pid=5) is None
    assert q.zeile(_sha(1)).zustand == zustand


def test_a_row_that_does_not_exist_is_not_taken(q):
    assert q.nimm(_sha(9), pid=5) is None


def test_rows_without_a_file_come_back_when_the_file_is_there_again(q, tmp_path):
    da = tmp_path / "da.mp3"
    da.write_bytes(b"x")
    q.fuege_hinzu([_sha(1), _sha(2), _sha(3), _sha(4)], "bestand")
    for i, pfad in ((1, str(da)), (2, str(tmp_path / "weg.mp3")), (3, "")):
        _setze_pfad(q, _sha(i), pfad)
        q.ohne_datei(_sha(i))
    q.fertig(_sha(4))
    assert q.wiederbeleben(lambda p: Path(p).exists()) == 1
    assert [q.zeile(_sha(i)).zustand for i in (1, 2, 3, 4)] == ["offen", "ohne_datei", "ohne_datei", "fertig"]
    assert q.zeile(_sha(1)).grund is None


# --- --mid: the page hands over the 16 character id of a track it just prepared (library plan task 11) ---------------------------------------

def test_mid_resolves_to_the_full_sha_through_the_library_and_queues_it_as_now(tmp_path):
    db, _ = _ordner_welt(tmp_path)
    r = _cli(tmp_path, "--host", HOST, "--ohne-pruefung", "--prioritaet", "jetzt", "--mid", _psha(2)[:16], "--db", str(db))
    assert r.returncode == 0, r.stderr
    assert json.loads(r.stdout.strip().splitlines()[-1]) == {"angefragt": 1, "neu": 1, "offen": 1}
    z = auftrag.Auftrag(tmp_path / "z" / "auftrag.sqlite").zeile(_psha(2))
    assert z is not None and z.prioritaet == 0 and z.zustand == "offen"


def test_mid_asked_again_with_a_better_priority_upgrades_and_never_queues_twice(tmp_path):
    db, _ = _ordner_welt(tmp_path)
    mid = _psha(3)[:16]
    assert _cli(tmp_path, "--host", HOST, "--ohne-pruefung", "--prioritaet", "bestand", "--mid", mid, "--db", str(db)).returncode == 0
    assert _cli(tmp_path, "--host", HOST, "--ohne-pruefung", "--prioritaet", "jetzt", "--mid", mid, "--db", str(db)).returncode == 0
    assert _cli(tmp_path, "--host", HOST, "--ohne-pruefung", "--prioritaet", "bestand", "--mid", mid, "--db", str(db)).returncode == 0
    q = auftrag.Auftrag(tmp_path / "z" / "auftrag.sqlite")
    assert q.zaehle()["offen"] == 1 and q.zeile(_psha(3)).prioritaet == 0


@pytest.mark.parametrize("mid", ["f" * 16, "00", "zzzzzzzzzzzzzzzz", "-" + "0" * 15])
def test_mid_the_library_does_not_know_or_that_is_not_16_hex_characters_queues_nothing(tmp_path, mid):
    db, _ = _ordner_welt(tmp_path)
    r = _cli(tmp_path, "--host", HOST, "--ohne-pruefung", "--prioritaet", "jetzt", "--db", str(db), f"--mid={mid}")
    assert r.returncode == 4 and "unknown track" in r.stderr
    assert not (tmp_path / "z" / "auftrag.sqlite").exists() or auftrag.Auftrag(tmp_path / "z" / "auftrag.sqlite").zaehle()["offen"] == 0


def test_mid_leaves_the_library_file_untouched(tmp_path):
    db, _ = _ordner_welt(tmp_path)
    vorher = db.read_bytes()
    assert _cli(tmp_path, "--host", HOST, "--ohne-pruefung", "--prioritaet", "jetzt", "--mid", _psha(1)[:16], "--db", str(db)).returncode == 0
    assert db.read_bytes() == vorher
    assert not list(tmp_path.glob("bib.sqlite-*")), "no journal or wal file next to the library"


# --- requeue of failed rows (library plan task 16): `neu` ------------------------------------------------------------------------------------

def _gescheitert(q, n=1, grund="zeitlimit"):
    shas = [_sha(i + 1) for i in range(n)]
    q.fuege_hinzu(shas, "bestand")
    q.naechste(n)
    for s in shas:
        q.fehler(s, grund, stufe="analyse")
        q.fehler(s, grund, stufe="analyse")
    return shas


def test_without_the_flag_a_failed_row_stays_failed_with_its_attempts(q):
    (s,) = _gescheitert(q)
    q.fuege_hinzu([s], "jetzt")
    z = q.zeile(s)
    assert (z.zustand, z.versuche, z.grund, z.stufe) == ("fehler", 2, "zeitlimit", "analyse")


def test_the_flag_sets_a_failed_row_open_again_with_no_attempts_and_no_reason(q):
    (s,) = _gescheitert(q)
    r = q.fuege_hinzu([s], "jetzt", neu=True)
    z = q.zeile(s)
    assert (z.zustand, z.versuche, z.grund, z.prioritaet) == ("offen", 0, None, 0)
    assert r["neu"] == 0 and r["erneut"] == 1 and r["offen"] == 1
    assert [p.sha for p in q.naechste(1)] == [s]


def test_the_flag_touches_neither_finished_nor_running_rows_and_never_worsens_a_priority(q):
    q.fuege_hinzu([_sha(1), _sha(2), _sha(3)], "set")
    q.naechste(2)
    q.fertig(_sha(1))
    r = q.fuege_hinzu([_sha(1), _sha(2), _sha(3)], "bestand", neu=True)
    assert [q.zeile(_sha(i)).zustand for i in (1, 2, 3)] == ["fertig", "laeuft", "offen"]
    assert q.zeile(_sha(3)).prioritaet == 2 and "erneut" not in r


def test_the_flag_judges_a_failed_row_again_when_a_check_is_given(q, tmp_path):
    (s,) = _gescheitert(q)

    class Pruefung:
        def urteile(self, shas):
            return {x: auftrag.Urteil("ohne_datei", "/x/y.mp3", "nicht_erreichbar") for x in shas}

    q.fuege_hinzu([s], "jetzt", Pruefung(), neu=True)
    z = q.zeile(s)
    assert (z.zustand, z.grund, z.versuche) == ("ohne_datei", "nicht_erreichbar", 0)


def test_cli_neu_requeues_the_failed_row_and_says_how_many(tmp_path):
    q = auftrag.Auftrag(tmp_path / "z" / "auftrag.sqlite")
    (s,) = _gescheitert(q)
    r = _cli(tmp_path, "--prioritaet", "jetzt", "--sha", s, "--ohne-pruefung", "--neu")
    assert r.returncode == 0, r.stderr
    assert json.loads(r.stdout.strip().splitlines()[-1]) == {"angefragt": 1, "neu": 0, "erneut": 1, "offen": 1}
    assert q.zeile(s).zustand == "offen"


@pytest.mark.skipif(not (MEDIATHEK / "mediathek").is_dir(), reason="the media library tools are not installed here")
def test_real_scan_a_failed_track_comes_back_by_its_mid_with_the_check_on(tmp_path):
    musik = tmp_path / "Musik ä"
    datei = _mkdir(musik / "a" / "drei's #1.mp3")
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=300:duration=180:sample_rate=8000", "-ac", "1", "-b:a", "8k",
                    "-f", "mp3", str(datei)], check=True)
    quellen = tmp_path / "quellen.toml"
    quellen.write_text(f'schema = 1\n[[wurzel]]\nname = "musik"\nart = "track"\npfad = "{musik}"\n', encoding="utf-8")
    py = str(MEDIATHEK / ".venv" / "bin" / "python")
    bib = tmp_path / "bib.sqlite"
    subprocess.run([py, "-m", "mediathek", "--db", str(bib), "scan", "--quellen", str(quellen), "--ohne-lesen"], cwd=MEDIATHEK, check=True, capture_output=True)
    env = {"HOME": str(tmp_path), "PATH": "/usr/bin:/bin", "CYPHERDJ_MEDIATHEK_PROJEKT": str(MEDIATHEK), "CYPHERDJ_VORBEREITUNG": str(tmp_path / "z")}

    def ruf(*args):
        return subprocess.run([sys.executable, "-m", "vorbereitung", "auftrag", "--db", str(bib), "--quellen", str(quellen), *args],
                              cwd=DJK, capture_output=True, text=True, env=env)
    assert ruf("--prioritaet", "bestand", "--ordner", "musik").returncode == 0
    q = auftrag.Auftrag(tmp_path / "z" / "auftrag.sqlite")
    (p,) = q.naechste(5)
    q.fehler(p.sha, "zeitlimit", stufe="analyse")
    assert ruf("--prioritaet", "jetzt", "--mid", p.sha[:16]).returncode == 0
    assert q.zeile(p.sha).zustand == "fehler", "without the flag the failed row stays failed"
    r = ruf("--prioritaet", "jetzt", "--neu", "--mid", p.sha[:16])
    assert r.returncode == 0, r.stderr
    assert json.loads(r.stdout.strip().splitlines()[-1]) == {"angefragt": 1, "neu": 0, "erneut": 1, "offen": 1}
    z = q.zeile(p.sha)
    assert (z.zustand, z.prioritaet, z.versuche, z.grund) == ("offen", 0, 0, None) and z.pfad == str(datei)


# ---- state `ohne_takt`: a track without a detectable beat is neither an error nor open --------------------------------------------------

def test_a_track_without_a_beat_is_its_own_state_counted_apart_from_the_errors(q):
    q.fuege_hinzu([_sha(1), _sha(2)], "ordner")
    q.ohne_takt(_sha(1), "zu wenige Schlaege: 0 < 8", "analyse")
    q.fehler(_sha(2), "decode_fehler: 3", "pruefen")
    z = q.zeile(_sha(1))
    assert (z.zustand, z.grund, z.stufe, z.versuche) == ("ohne_takt", "zu wenige Schlaege: 0 < 8", "analyse", 1)
    assert q.zaehle()["ohne_takt"] == 1 and q.zaehle()["fehler"] == 1
    assert "ohne_takt" in auftrag.ZUSTAENDE
    assert q.naechste(5) == []                                  # not open: the run does not take it again


def test_the_flag_neu_also_puts_a_row_without_a_beat_back_and_a_plain_add_does_not(q):
    q.fuege_hinzu([_sha(1)], "bestand")
    q.ohne_takt(_sha(1), "zu wenige Schlaege: 0 < 8", "analyse")
    q.fuege_hinzu([_sha(1)], "jetzt")
    assert q.zeile(_sha(1)).zustand == "ohne_takt"
    r = q.fuege_hinzu([_sha(1)], "jetzt", neu=True)
    z = q.zeile(_sha(1))
    assert (z.zustand, z.versuche, z.grund) == ("offen", 0, None) and r["erneut"] == 1


def _alte_fehler(q) -> dict[str, tuple[str, str]]:
    """The failed rows of the live queue as they were booked before the state existed: reason and stage."""
    zeilen = {1: ("einzeln: ValueError: zu wenige Schlaege: 0 < 8", "analyse"), 2: ("einzeln: ValueError: laengste Kette zu kurz: 6 < 8", "analyse"),
              3: ("einzeln: ValueError: keine Kette aus mindestens zwei Schlaegen", "analyse"), 4: ("decode_fehler: 21", "pruefen"),
              5: ("zeitlimit", "analyse"), 6: ("einzeln: FileNotFoundError: Gewichte fehlen", "analyse"),
              7: ("abgeschnitten: zu wenige Schlaege", "pruefen")}
    q.fuege_hinzu([_sha(i) for i in zeilen], "bestand")
    for i, (g, st) in zeilen.items():
        q.fehler(_sha(i), g, st)
    q.fuege_hinzu([_sha(8)], "bestand")
    return zeilen


def test_the_rebooking_turns_only_the_no_beat_errors_of_the_analysis_into_no_beat(q):
    _alte_fehler(q)
    assert q.ohne_takt_umbuchen(nur_zaehlen=True) == {"gefunden": 3, "umgebucht": 0}
    assert q.zaehle()["fehler"] == 7                                       # the dry run changes nothing
    assert q.ohne_takt_umbuchen() == {"gefunden": 3, "umgebucht": 3}
    z = {i: q.zeile(_sha(i)).zustand for i in range(1, 9)}
    assert z == {1: "ohne_takt", 2: "ohne_takt", 3: "ohne_takt", 4: "fehler", 5: "fehler", 6: "fehler", 7: "fehler", 8: "offen"}
    assert q.zeile(_sha(1)).grund == "einzeln: ValueError: zu wenige Schlaege: 0 < 8" and q.zeile(_sha(1)).stufe == "analyse"   # reason kept


def test_the_rebooking_is_idempotent(q):
    _alte_fehler(q)
    q.ohne_takt_umbuchen()
    vorher = [(q.zeile(_sha(i)).zustand, q.zeile(_sha(i)).geaendert) for i in range(1, 9)]
    assert q.ohne_takt_umbuchen() == {"gefunden": 0, "umgebucht": 0}
    assert [(q.zeile(_sha(i)).zustand, q.zeile(_sha(i)).geaendert) for i in range(1, 9)] == vorher
    assert q.zaehle()["ohne_takt"] == 3 and q.zaehle()["fehler"] == 4


def test_the_rebooking_command_works_on_a_named_file_and_probes_without_writing(q, tmp_path):
    _alte_fehler(q)
    def lauf(*extra):
        r = subprocess.run([sys.executable, "-m", "vorbereitung", "umbuchen-ohne-takt", "--auftrag", str(q.pfad), *extra], cwd=DJK, capture_output=True, text=True)
        assert r.returncode == 0, r.stderr
        return json.loads(r.stdout.strip().splitlines()[-1])
    assert lauf("--probe") == {"gefunden": 3, "umgebucht": 0} and q.zaehle()["ohne_takt"] == 0
    assert lauf() == {"gefunden": 3, "umgebucht": 3} and q.zaehle()["ohne_takt"] == 3
    assert lauf() == {"gefunden": 0, "umgebucht": 0}
    r = subprocess.run([sys.executable, "-m", "vorbereitung", "umbuchen-ohne-takt", "--auftrag", str(tmp_path / "gibtsnicht.sqlite")], cwd=DJK, capture_output=True, text=True)
    assert r.returncode == 2 and not (tmp_path / "gibtsnicht.sqlite").exists()       # a wrong path must not create an empty queue
