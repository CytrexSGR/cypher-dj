"""Stage `pruefen` of the preparation run (library plan task 19): ffprobe plus a full decode, a verdict per file, the verdict store.
Generated audio only (ffmpeg `sine`), in temp folders; the child runs as a plain process, no systemd."""
import dataclasses
import json
import sqlite3
import subprocess
import sys
from functools import partial
from pathlib import Path

import pytest

from vorbereitung import job as auftrag, kind, run as lauf, paths as pfade, pruefen, quiet as ruhe, stages as stufen

DJK = Path(__file__).resolve().parents[2]
SHA = "0123456789abcdef" + "e" * 48
PFAD = "/musik/Müller & Söhne/Tänzer's #1 (Ünderground).mp3"


def _ffmpeg(*args: str) -> None:
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-nostdin", *args], check=True, timeout=60)


@pytest.fixture(scope="module")
def klaenge(tmp_path_factory):
    d = tmp_path_factory.mktemp("klaenge")
    gut = d / "gut.mp3"
    _ffmpeg("-f", "lavfi", "-i", "sine=frequency=440:duration=30", "-c:a", "libmp3lame", "-b:a", "64k", str(gut))
    halb = d / "abgeschnitten.mp3"
    subprocess.run(f"head -c {gut.stat().st_size // 2} '{gut}' > '{halb}'", shell=True, check=True)
    leer = d / "leer.mp3"
    leer.write_bytes(b"")
    text = d / "text.mp3"
    text.write_text("This is not audio, it is a text file named like a song.\n" * 20)
    flac = d / "gut.flac"
    _ffmpeg("-f", "lavfi", "-i", "sine=frequency=330:duration=3", str(flac))
    return {"gut": gut, "halb": halb, "leer": leer, "text": text, "flac": flac}


@pytest.fixture
def ctx(tmp_path):
    return stufen.Kontext(analyse=tmp_path / "analyse", inhalt=tmp_path / "inhalt", cdj_welle=tmp_path / "cdj" / "welle",
                          seite_welle=tmp_path / "seite", sicherung=tmp_path / "sicherung", python=sys.executable, node="/n/node",
                          djk=DJK, pruefung=tmp_path / "pruefung")


def _stufe():
    return next(s for s in stufen.STUFEN if s.name == "pruefen")


def _cli(datei: Path, ziel: Path, sha: str = SHA, env=None) -> subprocess.CompletedProcess:
    """The command of the stage, as the runner starts it (working folder djk)."""
    return subprocess.run([sys.executable, "-m", "vorbereitung.pruefen", "--datei", str(datei), "--sha", sha, "--ziel", str(ziel)], cwd=DJK,
                          capture_output=True, text=True, timeout=60, env=env)


# --- the verdict rules, pure --------------------------------------------------------------------------------------------------------

def test_ten_decode_errors_are_still_fine_eleven_are_broken():
    assert pruefen.urteil(10, 100.0, 100.0) is None
    assert pruefen.urteil(11, 100.0, 100.0).startswith("decode_fehler")


def test_the_error_limit_grows_with_the_length():
    # an old 8 minute rip with a dozen "Header missing" lines plays fine; the limit is 6 error lines per minute, at least 10
    assert pruefen.grenze(None) == 10 and pruefen.grenze(60.0) == 10 and pruefen.grenze(476.6) == 47
    assert pruefen.urteil(15, 476.6, 476.6) is None
    assert pruefen.urteil(47, 476.6, 476.6) is None
    assert pruefen.urteil(48, 476.6, 476.6).startswith("decode_fehler")
    assert pruefen.urteil(11, None, None).startswith("decode_fehler")


def test_a_decoded_length_more_than_five_percent_short_is_broken():
    assert pruefen.urteil(0, 100.0, 95.0) is None
    assert pruefen.urteil(0, 100.0, 94.9).startswith("abgeschnitten")
    assert pruefen.urteil(0, 100.0, 120.0) is None          # longer than declared is not a truncation


def test_unknown_lengths_are_not_a_verdict():
    assert pruefen.urteil(0, None, 50.0) is None
    assert pruefen.urteil(0, 0.0, 50.0) is None
    assert pruefen.urteil(0, 100.0, None) is None


# --- the two false verdicts of the first nightly runs (2026-12-15) ---------------------------------------------------------------------

PAAR = ["[mp3float @ 0x1] Header missing", "[aist#0:0/mp3 @ 0x2] Error submitting packet to decoder: Invalid data found when processing input"]


def test_a_damaged_frame_with_its_follow_up_line_is_one_event():
    assert pruefen.zaehle(PAAR) == 1
    assert pruefen.zaehle(PAAR * 16) == 16                      # Southside: 32 lines, 16 damaged frames
    assert pruefen.zaehle(["", "  "]) == 0


def test_a_follow_up_line_on_its_own_counts_and_two_messages_are_two():
    assert pruefen.zaehle([PAAR[1]]) == 1
    assert pruefen.zaehle([PAAR[1], PAAR[1]]) == 2
    assert pruefen.zaehle(["[mp3float] invalid block type", PAAR[0]]) == 2
    assert pruefen.zaehle([PAAR[0], PAAR[1], PAAR[1]]) == 2     # the second follow-up is a new event


def test_the_files_of_the_first_night_are_judged_by_events():
    # 273.9 s declared: limit 27. Before: 32 lines, broken. Now: 16 events, fine. A 246.8 s file with 25 events stays broken (limit 24).
    assert pruefen.urteil(pruefen.zaehle(PAAR * 16), 273.9, 273.9) is None
    assert pruefen.urteil(pruefen.zaehle(PAAR * 25), 246.8, 246.8).startswith("decode_fehler")


def test_an_estimated_length_proves_no_truncation():
    assert pruefen.urteil(0, 246.3, 222.8).startswith("abgeschnitten")
    assert pruefen.urteil(0, 246.3, 222.8, laenge_genau=False) is None
    assert pruefen.urteil(11, 100.0, 100.0, laenge_genau=False).startswith("decode_fehler")     # errors still count


def test_which_lengths_are_measured():
    assert pruefen.laenge_genau("flac", None, "/nicht/da") is True
    assert pruefen.laenge_genau("mp3", 128000.0, "/nicht/da") is True            # constant rate: size divided by rate is exact
    assert pruefen.laenge_genau("mp3", 162514.0, "/nicht/da") is True            # unreadable file: no guess that weakens the test


def _vbr_ohne_kopf(tmp_path, kopf: bool) -> Path:
    d = tmp_path / ("mit.mp3" if kopf else "ohne.mp3")
    _ffmpeg("-f", "lavfi", "-i", "anoisesrc=d=20:c=pink:a=0.3", "-c:a", "libmp3lame", "-q:a", "4", "-write_xing", "1" if kopf else "0",
            "-id3v2_version", "3", str(d))
    return d


def test_an_mp3_without_a_length_header_has_an_estimated_length(tmp_path):
    ohne, mit = _vbr_ohne_kopf(tmp_path, False), _vbr_ohne_kopf(tmp_path, True)
    assert pruefen._mp3_kopf(str(mit)) is True
    assert pruefen._mp3_kopf(str(ohne)) is False
    assert pruefen._sonde(str(mit))["laenge_genau"] is True
    s = pruefen._sonde(str(ohne))
    assert s["codec"] == "mp3" and s["laenge_genau"] is False                     # variable rate without a header: estimated


def test_a_whole_vbr_file_without_header_whose_estimate_is_off_is_fine(tmp_path):
    ohne = _vbr_ohne_kopf(tmp_path, False)
    assert pruefen.pruefe(str(ohne))["ok"] is True


def test_a_constant_rate_file_without_header_keeps_its_exact_length(tmp_path):
    cbr = tmp_path / "cbr.mp3"
    _ffmpeg("-f", "lavfi", "-i", "sine=frequency=440:duration=30", "-c:a", "libmp3lame", "-b:a", "128k", "-write_xing", "0", str(cbr))
    assert pruefen._sonde(str(cbr))["laenge_genau"] is True


# --- files --------------------------------------------------------------------------------------------------------------------------

def test_a_good_mp3_is_fine(klaenge):
    e = pruefen.pruefe(str(klaenge["gut"]))
    assert e["ok"] is True and e["grund"] == "" and e["fehler"] == 0
    assert 29.0 < e["dauer_s"] < 31.0 and 29.0 < e["gedecodet_s"] < 31.0 and e["codec"] == "mp3"


def test_a_good_flac_is_fine(klaenge):
    assert pruefen.pruefe(str(klaenge["flac"]))["ok"] is True


def test_a_truncated_mp3_is_broken(klaenge):
    e = pruefen.pruefe(str(klaenge["halb"]))
    assert e["ok"] is False and e["grund"].startswith(("abgeschnitten", "decode_fehler", "ffprobe_fehler")), e


def test_a_zero_byte_file_is_broken(klaenge):
    e = pruefen.pruefe(str(klaenge["leer"]))
    assert e["ok"] is False and e["grund"] == "leer"


def test_a_text_file_named_mp3_is_broken(klaenge):
    e = pruefen.pruefe(str(klaenge["text"]))
    assert e["ok"] is False and e["grund"].startswith("ffprobe_fehler")


def test_a_missing_file_is_named_as_such(tmp_path):
    e = pruefen.pruefe(str(tmp_path / "nicht-da.mp3"))
    assert e["ok"] is False and e["grund"] == "datei_fehlt"


def test_a_file_without_audio_is_broken(tmp_path):
    bild = tmp_path / "bild.mp3.png"
    _ffmpeg("-f", "lavfi", "-i", "color=c=red:s=16x16:d=1", "-frames:v", "1", str(bild))
    e = pruefen.pruefe(str(bild))
    assert e["ok"] is False and e["grund"].startswith(("kein_audio", "ffprobe_fehler"))


def test_a_path_with_umlauts_quote_and_hash_is_one_argument(klaenge, tmp_path):
    ziel = tmp_path / "Müller & Söhne" / "Tänzer's #1 (Ünderground).mp3"
    ziel.parent.mkdir()
    ziel.write_bytes(klaenge["gut"].read_bytes())
    assert pruefen.pruefe(str(ziel))["ok"] is True


# --- the command line, the child of the stage ---------------------------------------------------------------------------------------

def test_a_good_file_exits_0_and_leaves_one_record(klaenge, tmp_path):
    ziel = tmp_path / "pruefung"
    r = _cli(klaenge["gut"], ziel)
    assert r.returncode == 0, r.stderr
    assert json.loads(r.stdout.strip().splitlines()[-1])["ok"] is True
    assert [p.name for p in ziel.rglob("*") if p.is_file()] == [f"{SHA}.json"]
    assert (ziel / SHA[:2] / f"{SHA}.json").is_file()


def test_a_broken_file_exits_1_with_one_reason_line_and_no_record(klaenge, tmp_path):
    ziel = tmp_path / "pruefung"
    r = _cli(klaenge["text"], ziel)
    assert r.returncode == 1
    zeilen = r.stderr.strip().splitlines()
    assert len(zeilen) == 1 and zeilen[0].startswith("ffprobe_fehler") and len(zeilen[0]) <= 160
    assert not ziel.exists() or not [p for p in ziel.rglob("*") if p.is_file()]


def test_a_bad_call_exits_2(tmp_path):
    r = subprocess.run([sys.executable, "-m", "vorbereitung.pruefen", "--datei", "x"], cwd=DJK, capture_output=True, text=True, timeout=30)
    assert r.returncode == 2
    r = _cli(tmp_path / "x.mp3", tmp_path / "pruefung", sha="nicht-hex")
    assert r.returncode == 2


def test_a_missing_tool_is_not_a_verdict_on_the_file(klaenge, tmp_path):
    leer = tmp_path / "keinbin"
    leer.mkdir()
    r = _cli(klaenge["gut"], tmp_path / "pruefung", env={"PATH": str(leer), "LANG": "C"})
    assert r.returncode == 2 and r.stderr.strip().startswith("werkzeug_fehlt")
    assert not (tmp_path / "pruefung").exists()


# --- the stage ----------------------------------------------------------------------------------------------------------------------

def test_the_stage_comes_first_and_is_nightly():
    assert stufen.STUFEN[0].name == "pruefen" and _stufe().nacht is True and _stufe().braucht == ()
    assert "pruefen" in [s.name for s in stufen.nacht_stufen()]
    for s in stufen.STUFEN:
        if s.name in ("analyse", "welle_cue", "welle_seite"):
            assert "pruefen" in s.braucht, s.name


def test_without_a_record_folder_the_stage_is_off(ctx):
    aus = dataclasses.replace(ctx, pruefung=None)
    assert _stufe().fertig(SHA, PFAD, aus) is True and _stufe().befehl(SHA, PFAD, aus) == []


def test_done_means_a_record_of_the_current_version_that_says_fine(ctx):
    s = _stufe()
    assert s.fertig(SHA, PFAD, ctx) is False
    ablage = ctx.pruefung / SHA[:2] / f"{SHA}.json"
    ablage.parent.mkdir(parents=True)
    ablage.write_text(json.dumps({"version": pruefen.VERSION, "ok": True}), encoding="utf-8")
    assert s.fertig(SHA, PFAD, ctx) is True
    ablage.write_text(json.dumps({"version": "0", "ok": True}), encoding="utf-8")        # an older check
    assert s.fertig(SHA, PFAD, ctx) is False
    ablage.write_text(json.dumps({"version": pruefen.VERSION, "ok": False}), encoding="utf-8")
    assert s.fertig(SHA, PFAD, ctx) is False
    ablage.write_text("{not json", encoding="utf-8")
    assert s.fertig(SHA, PFAD, ctx) is False
    assert s.version == pruefen.VERSION


def test_a_record_of_another_sha_does_not_count(ctx):
    pruefen.ablegen(ctx.pruefung, "ab" + SHA[2:], {"ok": True})
    assert _stufe().fertig(SHA, PFAD, ctx) is False


def test_fertig_reads_only(ctx):
    _stufe().fertig(SHA, PFAD, ctx)
    assert not ctx.pruefung.exists()


def test_the_command_is_an_argument_list_run_from_the_djk_folder(ctx):
    s = _stufe()
    b = s.befehl(SHA, PFAD, ctx)
    assert b[:3] == [sys.executable, "-m", "vorbereitung.pruefen"] and PFAD in b and SHA in b and str(ctx.pruefung) in b
    assert not any(x in ("sh", "bash", "-c") for x in b)
    assert ctx.ordner(s) == DJK


def test_until_the_check_is_done_nothing_else_is_offered(ctx):
    assert [s.name for s in stufen.bereit(SHA, PFAD, ctx, nacht=True)] == ["pruefen"]
    pruefen.ablegen(ctx.pruefung, SHA, {"ok": True})
    assert [s.name for s in stufen.bereit(SHA, PFAD, ctx, nacht=True)] == ["analyse", "welle_cue", "welle_seite"]


def test_the_default_context_keeps_the_records_in_the_state_folder(tmp_path):
    k = stufen.Kontext.vorgabe("j", {"HOME": str(tmp_path), "CYPHERDJ_VORBEREITUNG": str(tmp_path / "zustand")})
    assert k.pruefung == tmp_path / "zustand" / "pruefung"


# --- in the runner: a broken file never reaches the analysis ----------------------------------------------------------------------------

def test_a_broken_file_fails_at_pruefen_and_the_analysis_never_starts(klaenge, ctx, tmp_path):
    marke = tmp_path / "analyse-gestartet"
    analyse = dataclasses.replace(next(s for s in stufen.STUFEN if s.name == "analyse"),
                                  befehl=lambda sha, pfad, c: [sys.executable, "-c", f"open({str(marke)!r}, 'w').close()"],
                                  fertig=lambda sha, pfad, c: marke.exists())
    zustand = tmp_path / "zustand"
    q = auftrag.Auftrag(zustand / pfade.AUFTRAG)
    sha_gut, sha_kaputt = "1" * 64, "2" * 64
    q.fuege_hinzu([sha_gut, sha_kaputt], "bestand")
    con = sqlite3.connect(q.pfad)
    con.execute("UPDATE posten SET pfad = ? WHERE sha = ?", (str(klaenge["gut"]), sha_gut))
    con.execute("UPDATE posten SET pfad = ? WHERE sha = ?", (str(klaenge["text"]), sha_kaputt))
    con.commit()
    con.close()
    l = lauf.Lauf(zustand, ctx, liste=(_stufe(), analyse), jobs=1, ruhe=lambda: ruhe.Urteil(True, ""),
                  starte=partial(kind.starte, modus="einfach", takt_s=0.2), takt_s=0.2, scheibe=lambda: None, streuner=lambda: 0, laeufer=None)
    assert l.laufe() == 0
    con = sqlite3.connect(q.pfad)
    zust = dict(con.execute("SELECT sha, zustand FROM posten"))
    grund = dict(con.execute("SELECT sha, grund FROM posten"))
    con.close()
    assert zust == {sha_gut: "fertig", sha_kaputt: "fehler"}
    assert grund[sha_kaputt].startswith("ffprobe_fehler")
    z = [json.loads(x) for x in (zustand / pfade.JOURNAL).read_text().splitlines()]
    assert [x["stufe"] for x in z if x.get("sha") == sha_kaputt and "stufe" in x and x.get("status")] == ["pruefen", "pruefen"]   # two attempts, no analysis
    assert (ctx.pruefung / sha_gut[:2] / f"{sha_gut}.json").is_file() and not (ctx.pruefung / sha_kaputt[:2]).exists()
    assert marke.exists()                     # the good track did reach the analysis stub (once)
