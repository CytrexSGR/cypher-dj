"""Care report: duplicates (same file, same sound), versions, broken files, missing details, unreachable and excluded tracks. Writes nothing."""
import hashlib
import json
import sqlite3
import subprocess
import sys
from pathlib import Path

import pytest

from vorbereitung import job as auftrag, pflege

DJK = Path(__file__).resolve().parents[2]
HOST = "testhost"
WURZEL = "/musik"

SCHEMA = """
CREATE TABLE werk(werk_id INTEGER PRIMARY KEY, schluessel_art TEXT NOT NULL, schluessel TEXT NOT NULL, UNIQUE(schluessel_art, schluessel));
CREATE TABLE objekt(inhalt_sha256 TEXT PRIMARY KEY, klang_sha256 TEXT, werk_id INTEGER, bytes INTEGER, dauer_s REAL, format TEXT, samplerate INTEGER,
  kanaele INTEGER, erstmals_gesehen TEXT);
CREATE TABLE fundort(host TEXT NOT NULL, pfad TEXT NOT NULL, inhalt_sha256 TEXT, wurzel TEXT, laufwerk TEXT, groesse INTEGER, mtime REAL,
  zuletzt_gesehen TEXT, erreichbar INTEGER, PRIMARY KEY(host, pfad));
CREATE TABLE angabe(id INTEGER PRIMARY KEY, inhalt_sha256 TEXT NOT NULL, feld TEXT NOT NULL, wert TEXT NOT NULL, quelle TEXT NOT NULL, quelle_ref TEXT,
  erhoben_am TEXT NOT NULL, ersetzt_durch INTEGER);
CREATE TABLE rang(quelle TEXT PRIMARY KEY, rang INTEGER);
CREATE VIEW aktuell AS
  SELECT a.inhalt_sha256, a.feld, a.wert, a.quelle, a.erhoben_am FROM angabe a JOIN rang r ON r.quelle = a.quelle
  WHERE a.ersetzt_durch IS NULL AND a.id = (
    SELECT a2.id FROM angabe a2 JOIN rang r2 ON r2.quelle = a2.quelle
    WHERE a2.inhalt_sha256 = a.inhalt_sha256 AND a2.feld = a.feld AND a2.ersetzt_durch IS NULL
    ORDER BY r2.rang, a2.erhoben_am DESC LIMIT 1);
"""

GUT = {"titel": "T", "kuenstler": "K", "bpm": "124", "camelot": "8A"}


def _sha(n: int) -> str:
    return f"{n:016x}" + "0" * 48     # the first 16 characters (the material id) differ per track


def _ort(p, erreichbar=1, host=HOST, wurzel=WURZEL):
    return (host, p, wurzel, erreichbar)


def _bib(pfad: Path, spuren) -> Path:
    """A library file with the real schema. Each entry: dict(n, orte, angaben, klang, werk, bytes, dauer, typ)."""
    con = sqlite3.connect(pfad)
    con.executescript(SCHEMA)
    con.execute("INSERT INTO rang VALUES('tag', 7)")
    werke: dict = {}
    for s in spuren:
        sha = _sha(s["n"])
        werk = None
        if s.get("werk"):
            werk = werke.setdefault(s["werk"], len(werke) + 1)
            con.execute("INSERT OR IGNORE INTO werk VALUES(?,?,?)", (werk, "beatport_id", s["werk"]))
        con.execute("INSERT INTO objekt VALUES(?,?,?,?,?,?,?,?,?)", (sha, s.get("klang"), werk, s.get("bytes", 7_200_000), s.get("dauer", 180.0), "mp3",
                                                                    44100, 2, "2026-01-01"))
        for h, p, wz, da in s.get("orte", [_ort(f"{WURZEL}/lied{s['n']}.mp3")]):
            con.execute("INSERT INTO fundort(host, pfad, inhalt_sha256, wurzel, erreichbar) VALUES(?,?,?,?,?)", (h, p, sha, wz, da))
        angaben = {"typ": s.get("typ", "track"), **s.get("angaben", GUT)}
        for feld, wert in angaben.items():
            con.execute("INSERT INTO angabe(inhalt_sha256, feld, wert, quelle, erhoben_am) VALUES(?,?,?,?,?)", (sha, feld, wert, "tag", "2026-01-01"))
    con.commit()
    con.close()
    return pfad


def _bericht(tmp_path, spuren, **kw):
    db = _bib(tmp_path / "bib.sqlite", spuren)
    return pflege.bericht(db, host=HOST, **kw)


# --- same file ------------------------------------------------------------------------------------------------------------------------

def test_same_content_at_two_reachable_paths_is_one_entry(tmp_path):
    b = _bericht(tmp_path, [{"n": 1, "orte": [_ort("/musik/a/x.mp3"), _ort("/musik/b/y.mp3")]}, {"n": 2}])
    g = b["gleiche_datei"]
    assert g["inhalte"] == 1 and g["baumpaare"] == []
    assert g["einzeln"] == [{"sha": _sha(1), "mid": _sha(1)[:16], "pfade": ["/musik/a/x.mp3", "/musik/b/y.mp3"]}]


def test_an_unreachable_second_path_is_not_a_duplicate(tmp_path):
    b = _bericht(tmp_path, [{"n": 1, "orte": [_ort("/musik/a/x.mp3"), _ort("/platte/x.mp3", erreichbar=0, wurzel="/platte")]}])
    assert b["gleiche_datei"]["inhalte"] == 0


def test_a_mirrored_tree_is_reported_once_as_a_pair_not_per_file(tmp_path):
    spuren = [{"n": i, "orte": [_ort(f"/musik/MP3/04 Pop/lied{i}.mp3"), _ort(f"/musik/01 MP3/MP3/04 Pop/lied{i}.mp3")]} for i in range(1, 5)]
    spuren += [{"n": 9, "orte": [_ort("/musik/MP3/05 Jazz/z.mp3"), _ort("/musik/01 MP3/MP3/05 Jazz/z.mp3")]}]
    b = _bericht(tmp_path, spuren)
    g = b["gleiche_datei"]
    assert g["inhalte"] == 5 and g["einzeln"] == []
    assert len(g["baumpaare"]) == 1
    p = g["baumpaare"][0]
    assert p["dateien"] == 5 and sorted([p["a"], p["b"]]) == ["/musik", "/musik/01 MP3"]
    assert p["beispiel"].endswith(".mp3")


def test_two_files_with_one_folder_pair_fold_but_a_single_file_stays_single(tmp_path):
    spuren = [{"n": 1, "orte": [_ort("/musik/A/x.mp3"), _ort("/musik/B/x.mp3")]}, {"n": 2, "orte": [_ort("/musik/A/y.mp3"), _ort("/musik/B/y.mp3")]},
              {"n": 3, "orte": [_ort("/musik/C/z.mp3"), _ort("/musik/D/z.mp3")]}]
    g = _bericht(tmp_path, spuren)["gleiche_datei"]
    assert [p["dateien"] for p in g["baumpaare"]] == [2] and [e["sha"] for e in g["einzeln"]] == [_sha(3)]


def test_copies_with_different_file_names_are_single_entries(tmp_path):
    spuren = [{"n": i, "orte": [_ort(f"/musik/A/l{i}.mp3"), _ort(f"/musik/A/l{i} (1).mp3")]} for i in (1, 2)]
    g = _bericht(tmp_path, spuren)["gleiche_datei"]
    assert g["baumpaare"] == [] and len(g["einzeln"]) == 2


# --- same sound ------------------------------------------------------------------------------------------------------------------------

def _klang(extra=None):
    """Three files of the same audio: different tags, different bitrates."""
    a = {"n": 1, "klang": "K1", "bytes": 4_000_000, "angaben": {"titel": "T"}}                                    # 1 tag, 178 kbit/s
    b = {"n": 2, "klang": "K1", "bytes": 7_200_000, "angaben": {"titel": "T", "kuenstler": "K", "bpm": "124"}}      # 3 tags, 320 kbit/s
    c = {"n": 3, "klang": "K1", "bytes": 7_200_000, "angaben": {"titel": "T", "kuenstler": "K", "bpm": "124"}}      # same as b
    return [a, b, c] + (extra or [])


def test_same_audio_in_different_files_suggests_the_one_with_most_tags(tmp_path):
    b = _bericht(tmp_path, _klang())
    k = b["gleicher_klang"]
    assert k["gruppen"] == 1 and k["dateien"] == 3
    gr = k["liste"][0]
    assert gr["klang"] == "K1" and gr["behalten"] in (_sha(2), _sha(3))
    assert {m["sha"]: m["behalten"] for m in gr["mitglieder"]} == {_sha(1): False, _sha(2): gr["behalten"] == _sha(2), _sha(3): gr["behalten"] == _sha(3)}


def test_the_suggestion_breaks_a_tie_by_bitrate_then_by_sha(tmp_path):
    a = {"n": 1, "klang": "K", "bytes": 4_000_000, "angaben": {"titel": "T", "kuenstler": "K"}}
    b = {"n": 2, "klang": "K", "bytes": 7_200_000, "angaben": {"titel": "T", "kuenstler": "K"}}
    gr = _bericht(tmp_path, [a, b])["gleicher_klang"]["liste"][0]
    assert gr["behalten"] == _sha(2)
    by = {m["sha"]: m for m in gr["mitglieder"]}
    assert by[_sha(2)]["kbit_s"] == 320 and by[_sha(1)]["kbit_s"] == 178 and by[_sha(2)]["angaben"] == 2


def test_the_suggestion_never_names_an_unreachable_file_while_a_reachable_one_exists(tmp_path):
    a = {"n": 1, "klang": "K", "bytes": 9_000_000, "angaben": {"titel": "T", "kuenstler": "K", "bpm": "1"},
         "orte": [_ort("/platte/a.mp3", erreichbar=0, wurzel="/platte")]}
    b = {"n": 2, "klang": "K", "bytes": 4_000_000, "angaben": {"titel": "T"}}
    gr = _bericht(tmp_path, [a, b])["gleicher_klang"]["liste"][0]
    assert gr["behalten"] == _sha(2)
    assert {m["sha"]: m["erreichbar"] for m in gr["mitglieder"]} == {_sha(1): False, _sha(2): True}


def test_one_file_at_two_paths_is_not_the_same_sound_twice(tmp_path):
    b = _bericht(tmp_path, [{"n": 1, "klang": "K", "orte": [_ort("/musik/a.mp3"), _ort("/musik/b.mp3")]}])
    assert b["gleicher_klang"]["gruppen"] == 0 and b["gleiche_datei"]["inhalte"] == 1


def test_a_missing_audio_fingerprint_never_groups(tmp_path):
    b = _bericht(tmp_path, [{"n": 1}, {"n": 2}])
    assert b["gleicher_klang"]["gruppen"] == 0


# --- versions ---------------------------------------------------------------------------------------------------------------------------

def test_one_work_with_different_audio_is_versions_not_duplicates(tmp_path):
    spuren = [{"n": 1, "werk": "W1", "klang": "A", "dauer": 300.0}, {"n": 2, "werk": "W1", "klang": "B", "dauer": 480.0},
              {"n": 3, "werk": "W2", "klang": "C"}, {"n": 4, "werk": "W2", "klang": "C"}]
    b = _bericht(tmp_path, spuren)
    f = b["fassungen"]
    assert f["werke"] == 1 and [sorted(m["sha"] for m in w["fassungen"]) for w in f["liste"]] == [[_sha(1), _sha(2)]]
    assert b["gleicher_klang"]["gruppen"] == 1       # W2: same audio twice is a duplicate, not a version
    assert f["werke_mit_mehreren_objekten"] == 2


# --- broken files -----------------------------------------------------------------------------------------------------------------------

def _journal(pfad: Path, zeilen) -> Path:
    pfad.write_text("".join((z if isinstance(z, str) else json.dumps(z)) + "\n" for z in zeilen), encoding="utf-8")
    return pfad


def test_broken_comes_from_the_journal_reasons_and_the_check_stage(tmp_path):
    j = _journal(tmp_path / "lauf.jsonl", [
        {"ereignis": "fehler", "sha": _sha(1), "stufe": "analyse", "grund": "format"},
        {"ereignis": "fehler", "sha": _sha(2), "stufe": "analyse", "grund": "RuntimeError: zu wenige Schlaege: 0 < 8"},
        {"sha": _sha(3), "stufe": "pruefen", "status": "fehler", "grund": "zero length"},
        {"ereignis": "fehler", "sha": _sha(4), "stufe": "analyse", "grund": "decode error: Invalid data found when processing input"},
        "{not json", {"ereignis": "start"}])
    b = _bericht(tmp_path, [{"n": i} for i in (1, 2, 3, 4)], journal=j)
    assert sorted(e["sha"] for e in b["kaputt"]["liste"]) == [_sha(1), _sha(3), _sha(4)]
    assert b["kaputt"]["anzahl"] == 3
    assert next(e for e in b["kaputt"]["liste"] if e["sha"] == _sha(1)) == {
        "sha": _sha(1), "mid": _sha(1)[:16], "stufe": "analyse", "grund": "format", "titel": "T", "pfad": "/musik/lied1.mp3"}


def test_environment_timeout_and_code_errors_are_not_a_broken_file(tmp_path):
    for grund in ("FileNotFoundError: [Errno 2] No such file or directory: 'ffmpeg'", "timeout: ffmpeg took 300 s", "start: ffprobe not found",
                  "start: ffmpeg: not found or not executable", "ValueError: Unknown format code 'd' for object of type 'str'",
                  "zeitlimit", "RuntimeError: ffmpeg failed", "kaputt"):
        assert not pflege.ist_kaputt("analyse", grund), grund
    for grund in ("format", "zero length", "ffprobe: Invalid data found when processing input", "moov atom not found", "Unknown format",
                  "Could not find codec parameters for stream 0", "decode error", "Decoder error", "truncated file", "corrupt header"):
        assert pflege.ist_kaputt("analyse", grund), grund
    assert pflege.ist_kaputt("pruefen", "start: ffprobe not found")
    j = _journal(tmp_path / "lauf.jsonl", [{"ereignis": "fehler", "sha": _sha(1), "stufe": "analyse", "grund": "timeout: ffmpeg took 300 s"}])
    assert _bericht(tmp_path, [{"n": 1}], journal=j)["kaputt"]["anzahl"] == 0


def test_a_later_success_clears_a_broken_mark(tmp_path):
    j = _journal(tmp_path / "lauf.jsonl", [{"ereignis": "fehler", "sha": _sha(1), "stufe": "analyse", "grund": "format"},
                                           {"ereignis": "fertig", "sha": _sha(1)}])
    assert _bericht(tmp_path, [{"n": 1}], journal=j)["kaputt"]["anzahl"] == 0


def test_failed_queue_rows_with_a_broken_reason_join_the_journal_without_doubles(tmp_path):
    q = auftrag.Auftrag(tmp_path / "auftrag.sqlite")
    q.fuege_hinzu([_sha(1), _sha(2), _sha(3)], "bestand")
    q.nimm(_sha(1)), q.nimm(_sha(2)), q.nimm(_sha(3))
    q.fehler(_sha(1), "format", "analyse")
    q.fehler(_sha(2), "RuntimeError: x", "analyse")
    q.fehler(_sha(3), "format", "analyse")
    j = _journal(tmp_path / "lauf.jsonl", [{"ereignis": "fehler", "sha": _sha(3), "stufe": "analyse", "grund": "format"}])
    b = _bericht(tmp_path, [{"n": i} for i in (1, 2, 3)], journal=j, auftrag_db=q.pfad)
    assert sorted(e["sha"] for e in b["kaputt"]["liste"]) == [_sha(1), _sha(3)]


def test_no_journal_and_no_queue_is_an_empty_class(tmp_path):
    assert _bericht(tmp_path, [{"n": 1}], journal=tmp_path / "gibtsnicht.jsonl")["kaputt"] == {"anzahl": 0, "liste": []}


# --- missing details --------------------------------------------------------------------------------------------------------------------

def _material(analyse: Path, n: int, camelot=None, bpm=None):
    ordner = analyse / _sha(n)[:16]
    ordner.mkdir(parents=True)
    karte = [[0.1 + i * 60.0 / bpm, float(i)] for i in range(0, 33)] if bpm else []
    m = {"schema": 1, "material_id": _sha(n)[:16], "tempo_karte_quelle": karte, "tonart": {"camelot": camelot} if camelot else {}}
    (ordner / "material.json").write_text(json.dumps(m), encoding="utf-8")


def test_missing_details_are_counted_per_field_with_what_the_analysis_can_supply(tmp_path):
    analyse = tmp_path / "analyse"
    _material(analyse, 1, camelot="11A", bpm=125.0)
    _material(analyse, 2, camelot=None, bpm=None)
    spuren = [{"n": 1, "angaben": {"titel": "T", "kuenstler": "K"}},                      # no bpm, no key: analysis has both
              {"n": 2, "angaben": {"kuenstler": "K", "bpm": "120", "camelot": "1A"}},     # no title; analysis exists without bpm and key
              {"n": 3, "angaben": {"titel": "T", "bpm": "0", "camelot": "2B"}},           # no artist, bpm 0 counts as missing, no analysis
              {"n": 4}]                                                                    # complete
    b = _bericht(tmp_path, spuren, analyse=analyse)
    o = b["ohne_angaben"]
    assert o["tracks"] == 3 and (o["titel"], o["kuenstler"], o["bpm"], o["camelot"]) == (1, 1, 2, 1)
    assert (o["bpm_aus_analyse"], o["camelot_aus_analyse"]) == (1, 1)
    e1 = next(e for e in o["liste"] if e["sha"] == _sha(1))
    assert e1["fehlt"] == ["bpm", "camelot"] and e1["analyse"]["camelot"] == "11A" and e1["analyse"]["bpm"] == pytest.approx(125.0, abs=0.1)
    e3 = next(e for e in o["liste"] if e["sha"] == _sha(3))
    assert e3["fehlt"] == ["kuenstler", "bpm"] and e3["analyse"] == {}


def test_blank_values_count_as_missing(tmp_path):
    b = _bericht(tmp_path, [{"n": 1, "angaben": {"titel": "  ", "kuenstler": "K", "bpm": "120", "camelot": "1A"}}])
    assert b["ohne_angaben"]["titel"] == 1


# --- unreachable, excluded --------------------------------------------------------------------------------------------------------------

def test_unreachable_tracks_and_locations_are_counted_apart(tmp_path):
    spuren = [{"n": 1, "orte": [_ort("/platte/a.mp3", erreichbar=0, wurzel="/platte")]},
              {"n": 2, "orte": [_ort("/musik/b.mp3"), _ort("/platte/b.mp3", erreichbar=0, wurzel="/platte")]},
              {"n": 3, "orte": [_ort("/woanders/c.mp3", host="anderer")]}]
    u = _bericht(tmp_path, spuren)["unerreichbar"]
    assert u["tracks"] == 1 and u["orte"] == 2 and u["nur_fremder_host"] == 1
    assert u["liste"] == [{"sha": _sha(1), "mid": _sha(1)[:16], "titel": "T", "pfade": ["/platte/a.mp3"], "wurzel": "/platte"}]


REGELN = [auftrag.Wurzel(pfad=WURZEL, ohne=(f"{WURZEL}/hoerbuch",), ohne_ordner=frozenset(), ohne_endung=frozenset())]


def test_excluded_tracks_come_from_the_root_rules_when_given(tmp_path):
    db = _bib(tmp_path / "bib.sqlite", [{"n": 1, "orte": [_ort("/musik/hoerbuch/k1.mp3")]}, {"n": 2, "dauer": 30.0}, {"n": 3, "dauer": 60 * 25.0},
                                        {"n": 4}, {"n": 5, "orte": [_ort("/musik/x.xyz")]}])
    b = pflege.bericht(db, host=HOST, filter=auftrag.Filter(db, REGELN, host=HOST))
    a = b["ausgeschlossen"]
    assert a["quelle"] == "regeln" and a["anzahl"] == 4 and a["gruende"] == {"ohne": 1, "laenge": 2, "format": 1}
    assert {e["sha"]: e["grund"] for e in a["liste"]}[_sha(2)] == "laenge"


def test_excluded_tracks_fall_back_to_the_queue_rows(tmp_path):
    q = auftrag.Auftrag(tmp_path / "auftrag.sqlite")
    db = _bib(tmp_path / "bib.sqlite", [{"n": 1, "dauer": 30.0}, {"n": 2}])
    q.fuege_hinzu([_sha(1), _sha(2)], "bestand", auftrag.Filter(db, REGELN, host=HOST))
    a = pflege.bericht(db, host=HOST, auftrag_db=q.pfad)["ausgeschlossen"]
    assert a["quelle"] == "auftrag" and a["anzahl"] == 1 and a["gruende"] == {"laenge": 1}


def test_without_rules_and_queue_the_excluded_class_says_so(tmp_path):
    assert _bericht(tmp_path, [{"n": 1}])["ausgeschlossen"] == {"quelle": "keine", "anzahl": 0, "gruende": {}, "liste": []}


# --- scope and read-only ---------------------------------------------------------------------------------------------------------------

def test_only_tracks_are_looked_at(tmp_path):
    spuren = [{"n": 1, "typ": "loop", "klang": "K", "orte": [_ort("/musik/a.mp3"), _ort("/musik/b.mp3")], "angaben": {}},
              {"n": 2, "typ": "loop", "klang": "K", "angaben": {}}]
    b = _bericht(tmp_path, spuren)
    assert b["tracks"] == 0 and b["gleiche_datei"]["inhalte"] == 0 and b["gleicher_klang"]["gruppen"] == 0 and b["ohne_angaben"]["tracks"] == 0


def test_the_report_changes_no_byte_of_the_library_and_the_connection_cannot_write(tmp_path):
    db = _bib(tmp_path / "bib.sqlite", _klang())
    vorher = hashlib.sha256(db.read_bytes()).hexdigest()
    pflege.bericht(db, host=HOST)
    assert hashlib.sha256(db.read_bytes()).hexdigest() == vorher
    assert sorted(p.name for p in tmp_path.iterdir()) == ["bib.sqlite"]      # no -wal, -shm or journal file next to it
    con = pflege.oeffne_bibliothek(db)
    with pytest.raises(sqlite3.OperationalError):
        con.execute("DELETE FROM fundort")
    with pytest.raises(sqlite3.OperationalError):
        con.execute("INSERT INTO rang VALUES('x', 1)")
    con.close()


def test_a_missing_library_is_an_error_not_an_empty_report(tmp_path):
    with pytest.raises(auftrag.BibliothekFehler):
        pflege.bericht(tmp_path / "gibtsnicht.sqlite", host=HOST)


def test_the_summary_lines_name_every_class(tmp_path):
    z = pflege.zeilen(_bericht(tmp_path, _klang()))
    text = "\n".join(z)
    for klasse in ("gleiche_datei", "gleicher_klang", "fassungen", "kaputt", "ohne_angaben", "unerreichbar", "ausgeschlossen"):
        assert klasse in text
    assert all(len(l) < 200 for l in z)


# --- command line ----------------------------------------------------------------------------------------------------------------------

def _cli(tmp_path, *args, db=None):
    db = db or _bib(tmp_path / "bib.sqlite", _klang())
    return subprocess.run([sys.executable, "-m", "vorbereitung", "pflege", "bericht", "--db", str(db), "--host", HOST, "--analyse", str(tmp_path / "analyse"),
                           "--journal", str(tmp_path / "keins.jsonl"), "--ohne-regeln", *args], cwd=DJK, capture_output=True, text=True, check=False,
                          env={"PATH": "/usr/bin:/bin", "HOME": str(tmp_path), "CYPHERDJ_VORBEREITUNG": str(tmp_path / "zustand")})


def test_cli_json_prints_the_whole_report(tmp_path):
    r = _cli(tmp_path, "--json")
    assert r.returncode == 0, r.stderr
    d = json.loads(r.stdout)
    assert d["gleicher_klang"]["gruppen"] == 1 and set(d) >= {"tracks", "gleiche_datei", "gleicher_klang", "fassungen", "kaputt", "ohne_angaben",
                                                              "unerreichbar", "ausgeschlossen"}


def test_cli_text_prints_one_line_per_class_and_limits_the_lists(tmp_path):
    r = _cli(tmp_path, "--max", "1")
    assert r.returncode == 0 and "gleicher_klang" in r.stdout and r.stdout.count("\n") < 40


def test_cli_without_a_library_exits_three(tmp_path):
    r = _cli(tmp_path, db=tmp_path / "gibtsnicht.sqlite")
    assert r.returncode == 3 and "media library" in r.stderr


def test_cli_without_a_subcommand_prints_usage(tmp_path):
    r = subprocess.run([sys.executable, "-m", "vorbereitung", "pflege"], cwd=DJK, capture_output=True, text=True, check=False, env={"PATH": "/usr/bin:/bin"})
    assert r.returncode == 2 and "usage" in r.stderr


# --- the report for the page: short paths -----------------------------------------------------------------------------------------------------

def _alle_texte(x):
    if isinstance(x, str):
        yield x
    elif isinstance(x, dict):
        for k, v in x.items():
            yield k
            yield from _alle_texte(v)
    elif isinstance(x, list):
        for v in x:
            yield from _alle_texte(v)


def test_the_report_names_the_roots_of_this_hosts_files(tmp_path):
    b = _bericht(tmp_path, [{"n": 1, "orte": [_ort("/musik/a/x.mp3"), _ort("/platte/a/x.mp3", wurzel="/platte")]}])
    assert b["wurzeln"] == ["/musik", "/platte"]


def test_a_short_path_is_the_root_name_and_what_lies_below_it():
    assert pflege.kurz_pfad("/mnt/x/Musik/Techno/a.mp3", ["/mnt/x/Musik"]) == "Musik/Techno/a.mp3"
    assert pflege.kurz_pfad("/mnt/x/Musik", ["/mnt/x/Musik"]) == "Musik"
    # the longest root wins: a root inside another one is named by its own name
    assert pflege.kurz_pfad("/mnt/x/Musik/Packs/a.wav", ["/mnt/x/Musik", "/mnt/x/Musik/Packs"]) == "Packs/a.wav"
    # a folder that only starts with the root's text is not below it
    assert pflege.kurz_pfad("/mnt/x/Musik2/a.mp3", ["/mnt/x/Musik"]) == "a.mp3"
    assert pflege.kurz_pfad("/nirgends/b.mp3", []) == "b.mp3"


def test_the_page_report_holds_no_absolute_path_anywhere(tmp_path):
    spuren = _klang() + [
        {"n": 7, "orte": [_ort("/musik/a/x.mp3"), _ort("/musik/b/x.mp3")]},
        {"n": 8, "orte": [_ort("/platte/q/z.mp3", erreichbar=0, wurzel="/platte")]},
        {"n": 9, "orte": [_ort("/musik/kaputt.mp3")]},
    ]
    db = _bib(tmp_path / "bib.sqlite", spuren)
    jou = tmp_path / "j.jsonl"
    jou.write_text(json.dumps({"sha": _sha(9), "ereignis": "fehler", "stufe": "pruefen", "grund": "ffprobe_fehler: /musik/kaputt.mp3: Invalid data"}) + "\n")
    k = pflege.kurz_bericht(pflege.bericht(db, host=HOST, journal=jou), 5)
    assert not [t for t in _alle_texte(k) if "/musik" in t or "/platte" in t or t.startswith("/")]
    assert k["unerreichbar"]["liste"][0]["pfade"] == ["platte/q/z.mp3"]
    assert k["kaputt"]["liste"][0]["pfad"] == "musik/kaputt.mp3" and "kaputt.mp3: Invalid data" in k["kaputt"]["liste"][0]["grund"]
    assert "wurzeln" not in k and k["zahlen"] == pflege.bericht(db, host=HOST, journal=jou)["zahlen"]


def test_the_page_report_cuts_every_list_but_not_the_counts(tmp_path):
    spuren = [{"n": i, "orte": [_ort(f"/musik/{i}.mp3")], "angaben": {"titel": "T"}} for i in range(1, 8)]
    k = pflege.kurz_bericht(_bericht(tmp_path, spuren), 3)
    assert len(k["ohne_angaben"]["liste"]) == 3 and k["ohne_angaben"]["tracks"] == 7 and k["zahlen"]["ohne_angaben"] == 7


def test_cli_kurz_prints_the_page_report(tmp_path):
    r = _cli(tmp_path, "--json", "--kurz", "--max", "2")
    assert r.returncode == 0, r.stderr
    d = json.loads(r.stdout)
    assert "wurzeln" not in d and not [t for t in _alle_texte(d) if t.startswith("/")]
    assert d["gleicher_klang"]["gruppen"] == 1
