"""The analysis CLI (djk/inhalt/run.py): lines and exit codes, the store after a run, an overlay that survives (C5), the key child and its
fallback, loudness per bar. The heavy parts are stubs: the workshop analysis is a stub script (`--werkstatt-modul`), the key child a stub
script (`--tonart-skript`), the decoding for loudness a function replaced in the test. Temp folders only; env points the stores there too."""
import hashlib
import io
import json
import math
import os
import struct
import subprocess
import sys
import wave
from pathlib import Path

import pytest

from inhalt import adapter_loudness as L
from inhalt import adapter_key as T
from inhalt import run as K
from inhalt import access as Z

DJK = Path(__file__).resolve().parents[2]

WERKSTATT_STUB = '''
import hashlib, json, sys
from pathlib import Path
a = sys.argv[1:]
quelle = Path(a[a.index("--quelle") + 1]); bestand = Path(a[a.index("--bestand") + 1])
sha = hashlib.sha256(quelle.read_bytes()).hexdigest()
karte = [[0.5 + i * 0.5, float(i)] for i in range(12)]
m = {"schema": 1, "material_id": sha[:16], "quelle": {"datei": "original.wav", "sr": 8000, "kanaele": 1, "dauer_s": 3.0, "sha256": sha},
     "tempo_karte_quelle": karte,
     "raster": {"werkzeug": "x", "zweitwerkzeug": "y", "abweichung_ms_p90": 1.0, "pulsklarheit": 0.7, "erster_schlag_quelle_s": 0.5, "taktart": 4,
                "tempo_vielfaches": 1, "erste_eins_quell_beat": 1, "erste_eins_zweitverfahren": None},
     "lautheit_quelle": {"lufs_integriert": -11.5, "echtspitze_dbtp": -1.0, "crest_db": 5.0},
     "tonart": {"camelot": "8A", "r": 0.5, "vorsprung": 0.1, "stimmung_cent": -4.0, "stimmung_r": 0.3, "stimmung_cent_zweitwerkzeug": None, "aus_stems": False}}
(bestand / sha[:16]).mkdir(parents=True); (bestand / sha[:16] / "material.json").write_text(json.dumps(m))
print(json.dumps({"status": "analysiert", "material_id": sha[:16]}))
'''

TONART_STUB = '''
import json, sys
print("library noise on stdout")
print(json.dumps({"camelot": "7B", "grundton": 5, "moll": False, "konfidenz": 0.9, "staerke_edma": 0.8, "modus": "offen", "stimmen": {},
                  "cent": %s, "r": %s}))
'''

# the chord child: records its arguments next to itself and answers three segments (a chord, a gap, a chord with a slash bass)
AKKORDE_STUB = '''
import json, sys
a = sys.argv[1:]
beats = json.load(open(a[a.index("--beats-json") + 1]))
cent = a[a.index("--cent") + 1] if "--cent" in a else None
open(__file__ + ".args", "w").write(json.dumps({"beats": beats, "cent": cent, "pfad": a[a.index("--pfad") + 1]}))
print("library noise on stdout")
print(json.dumps({"segmente": [{"s": 0.0, "e": 1.0, "label": "A:min", "bass": "A", "konf": 0.3}, {"s": 1.0, "e": 2.0, "label": "N", "bass": None, "konf": 0.0},
                               {"s": 2.0, "e": 3.0, "label": "C:maj", "bass": "E", "konf": -0.1}]}))
'''


class Welt:
    def __init__(self, tmp_path, monkeypatch, cent="2.5", r="0.4"):
        self.wurzel, self.analyse = tmp_path / "inhalt", tmp_path / "analyse"
        monkeypatch.setenv("CYPHERDJ_INHALT", str(self.wurzel))
        monkeypatch.setenv("CYPHERDJ_ANALYSE", str(self.analyse))
        monkeypatch.setenv("CYPHERDJ_MIK_PYTHON", sys.executable)
        self.audio = tmp_path / "lied.wav"
        with wave.open(str(self.audio), "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(8000)
            w.writeframes(struct.pack("<h", 100) * 24000)
        self.sha = hashlib.sha256(self.audio.read_bytes()).hexdigest()
        self.werkstatt = tmp_path / "einzeln_stub.py"
        self.werkstatt.write_text(WERKSTATT_STUB)
        self.tonart = tmp_path / "tonart_stub.py"
        self.tonart.write_text(TONART_STUB % (cent, r))
        self.akkorde = tmp_path / "akkorde_stub.py"
        self.akkorde.write_text(AKKORDE_STUB)

    def argv(self, *mehr, sha=None, arten=None):
        a = ["--sha", sha or self.sha, "--pfad", str(self.audio), "--analyse", str(self.analyse), "--wurzel", str(self.wurzel),
             "--werkstatt-modul", str(self.werkstatt), "--tonart-skript", str(self.tonart),
             "--akkorde-skript", str(self.akkorde)]
        if arten is not None:
            a += ["--arten", arten]
        return a + list(mehr)

    def lauf(self, *mehr, **o):
        ausgabe = io.StringIO()
        code = K.main(self.argv(*mehr, **o), ausgabe)
        return code, [json.loads(z) for z in ausgabe.getvalue().splitlines()]

    def lies(self, art, **o):
        return Z.lies(self.sha, art, wurzel=self.wurzel, **o)


@pytest.fixture()
def welt(tmp_path, monkeypatch):
    # stereo "audio" for the loudness step: no ffmpeg, no scipy; a K-filter that leaves the signal alone, 8 kHz
    import numpy as np
    monkeypatch.setattr(L, "SR", 8000)
    monkeypatch.setattr(L, "lade_stereo48", lambda p: np.ones((24000, 2)) * 0.1)
    monkeypatch.setattr(L, "k_filter", lambda x: x)
    return Welt(tmp_path, monkeypatch)


def test_full_run_lines_and_store(welt):
    code, z = welt.lauf()
    assert code == 0
    assert [x["art"] for x in z[:-1]] == ["tempo", "beats", "takte", "tonarten", "stimmung", "lautheit", "akkorde"]
    assert all(x["status"] == "ok" for x in z[:-1]) and z[-1] == {"ende": True, "ok": True}
    assert len(welt.lies("tempo")["eintraege"]) == 12
    assert welt.lies("tempo")["erzeuger"] == {"name": "werkstatt.chain", "version": "1"}
    assert welt.lies("takte")["eintraege"][0]["viertel"] == 1.0           # first downbeat on beat 1
    t = welt.lies("tonarten")
    assert t["erzeuger"]["name"] == "key_energy.key" and t["eintraege"][0]["name"] == "F major" and t["grad"] == "erkannt"
    s = welt.lies("stimmung")
    assert s["erzeuger"]["name"] == "werkstatt.tuning.eigen" and s["eintraege"][0]["a4_hz"] == pytest.approx(440 * 2 ** (2.5 / 1200))
    q = json.loads((welt.wurzel / welt.sha[:2] / welt.sha / "quelle.json").read_text())
    assert q["sha"] == welt.sha and q["sr"] == 8000 and q["kanaele"] == 1 and q["frames"] == 24000 and q["erster_pfad"] == str(welt.audio)
    assert welt.lies("beats")["grad"] == "erkannt"


def test_loudness_integrated_from_material_and_per_bar_from_the_beats(welt):
    welt.lauf()
    e = welt.lies("lautheit")["eintraege"][0]
    assert e["lufs_integriert"] == -11.5 and e["true_peak_db"] == -1.0
    # downbeats at beats 1, 5, 9 -> s 1.0, 3.0, 5.0 -> two complete bars; the signal is 3 s long, so the second bar reaches past it
    assert len(e["lufs_je_takt"]) == 2 and e["lufs_je_takt"][1] is None
    assert e["lufs_je_takt"][0] == pytest.approx(round(-0.691 + 10 * math.log10(2 * 0.01), 2))   # two channels of 0.1


def test_loudness_measured_on_the_file_without_material(welt, monkeypatch):
    class Fa:
        pass
    fake = type("M", (), {"lautheit": staticmethod(lambda x: {"lufs_integriert": -14.0, "echtspitze_dbtp": -2.0, "crest_db": 1.0})})
    monkeypatch.setattr(L, "_werkstatt", lambda: (Fa, fake))
    code, z = welt.lauf(arten="lautheit")
    assert code == 0 and z[0] == {"art": "lautheit", "status": "ok"}
    e = welt.lies("lautheit")["eintraege"][0]
    assert e["lufs_integriert"] == -14.0 and e["true_peak_db"] == -2.0 and e["lufs_je_takt"] == []      # no beats layer: no per-bar list


def test_existing_overlay_survives_a_run_and_a_rerun(welt):
    welt.lauf(arten="beats,tonarten")
    korr = [{"s": 1.0, "eins": True, "konf": 1.0}]
    Z.schreibe_korrektur(welt.sha, "beats", [0.9, 1.1], korr, "justiert", "andreas", wurzel=welt.wurzel)
    Z.schreibe_korrektur(welt.sha, "tonarten", [0.0, 1000.0],
                         [{**T.eintrag_aus_camelot("8B"), "s": 0.0, "viertel": 0.0}], "bestaetigt", "andreas", wurzel=welt.wurzel)
    pfade = [welt.wurzel / welt.sha[:2] / welt.sha / f"{a}.korrektur.json" for a in ("beats", "tonarten")]
    vorher = [p.read_bytes() for p in pfade]
    for _ in range(2):
        code, z = welt.lauf()
        assert code == 0 and z[-1]["ok"] is True
    assert [p.read_bytes() for p in pfade] == vorher
    m = welt.lies("beats")
    assert m["korrigiert"] == 1 and [e["grad"] for e in m["eintraege"] if e["s"] == 1.0] == ["justiert"]
    assert welt.lies("tonarten")["eintraege"][0]["name"] == "C major"       # the detected F major is covered by the approved piece


def test_nothing_found_is_initial_and_leer(welt):
    welt.tonart.write_text(TONART_STUB % ("None", "None"))
    code, z = welt.lauf(arten="stimmung")
    assert z[0] == {"art": "stimmung", "status": "leer"}
    assert welt.lies("stimmung", schicht="erkannt")["grad"] == "initial"


def test_low_r_is_written_and_flagged_in_the_line(welt):
    welt.tonart.write_text(TONART_STUB % ("-23.0", "0.07"))
    code, z = welt.lauf(arten="tonarten,stimmung")
    assert z[0] == {"art": "tonarten", "status": "ok"} and z[1] == {"art": "stimmung", "status": "ok", "grund": "r_klein"}
    e = welt.lies("stimmung", schicht="erkannt")
    assert e["grad"] == "erkannt" and e["eintraege"][0]["a4_hz"] == pytest.approx(440 * 2 ** (-23 / 1200))


def test_key_child_failure_falls_back_to_the_material_with_the_reason(welt, monkeypatch):
    monkeypatch.setenv("CYPHERDJ_MIK_PYTHON", str(welt.analyse / "no-such-python"))
    code, z = welt.lauf(arten="tempo,tonarten,stimmung")
    assert code == 0 and z[-1] == {"ende": True, "ok": True}
    assert z[1]["art"] == "tonarten" and z[1]["status"] == "ok" and z[1]["grund"].startswith("fallback werkstatt.stimmung: RuntimeError: key interpreter missing")
    t = welt.lies("tonarten")
    assert t["erzeuger"]["name"] == "werkstatt.tuning" and t["eintraege"][0]["name"] == "A minor"
    assert welt.lies("stimmung")["eintraege"][0]["a4_hz"] == pytest.approx(440 * 2 ** (-4 / 1200))


def test_key_child_failure_without_material_is_a_failed_line_exit_0(welt, monkeypatch):
    monkeypatch.setenv("CYPHERDJ_MIK_PYTHON", str(welt.analyse / "no-such-python"))
    code, z = welt.lauf(arten="tonarten,stimmung")
    assert code == 0
    assert [x["status"] for x in z[:2]] == ["fehler", "fehler"] and "interpreter missing" in z[0]["grund"] and z[-1] == {"ende": True, "ok": False}
    assert welt.lies("tonarten") is None


def test_chain_failure_is_a_line_per_kind_and_later_steps_still_run(welt):
    welt.werkstatt.write_text("import sys\nprint('{\"status\": \"fehler\", \"grund\": \"format\"}')\nsys.exit(1)\n")
    code, z = welt.lauf(arten="tempo,beats,tonarten")
    assert code == 0
    assert [(x["art"], x["status"]) for x in z[:-1]] == [("tempo", "fehler"), ("beats", "fehler"), ("tonarten", "ok")]
    assert "workshop analysis failed: format" in z[0]["grund"] and z[-1]["ok"] is False


def test_kinds_without_a_python_producer_are_skipped_and_unknown_kinds_are_usage(welt):
    code, z = welt.lauf(arten="takte,onsets,noten")
    assert code == 0
    assert [(x["art"], x["status"]) for x in z[:-1]] == [("takte", "ok"), ("onsets", "uebersprungen"), ("noten", "uebersprungen")]
    assert welt.lies("onsets") is None
    assert K.main(welt.argv(arten="takte,nope"), io.StringIO()) == 2


def test_usage_errors_exit_2_and_touch_nothing(welt, capsys):
    assert welt.lauf(sha="xyz")[0] == 2
    assert welt.lauf(sha="0" * 64)[0] == 2                                   # not the sha of the file
    assert K.main(["--sha", welt.sha], io.StringIO()) == 2                   # --pfad missing
    assert K.main(["--sha", welt.sha, "--pfad", str(welt.audio.with_name("gone.wav"))], io.StringIO()) == 2
    assert welt.lauf(arten=",")[0] == 2
    assert not welt.wurzel.exists() and not welt.analyse.exists()


def test_a_sha_prefix_is_resolved_by_the_store(welt):
    assert welt.lauf(arten="takte")[0] == 0
    code, z = welt.lauf(sha=welt.sha[:20], arten="takte")
    assert code == 0 and z[0]["status"] == "ok"
    assert welt.lauf(sha="ab" * 8, arten="takte")[0] == 2                    # unknown prefix


def test_cli_process_prints_json_lines_and_exit_codes(welt, monkeypatch):
    env = {**os.environ, "CYPHERDJ_INHALT": str(welt.wurzel), "CYPHERDJ_ANALYSE": str(welt.analyse)}
    r = subprocess.run([sys.executable, "-m", "inhalt.run", *welt.argv(arten="tempo,beats,takte,tonarten")], cwd=DJK, capture_output=True,
                       text=True, env=env)
    assert r.returncode == 0, r.stderr
    z = [json.loads(x) for x in r.stdout.splitlines()]
    assert [x["art"] for x in z[:-1]] == ["tempo", "beats", "takte", "tonarten"] and z[-1] == {"ende": True, "ok": True}
    r2 = subprocess.run([sys.executable, "-m", "inhalt.run", "--sha", "nope", "--pfad", str(welt.audio)], cwd=DJK, capture_output=True, text=True, env=env)
    assert r2.returncode == 2 and r2.stdout == ""


def test_per_bar_loudness_is_null_for_silence_and_counts_complete_bars():
    import numpy as np
    z = np.zeros((8000 * 6, 2))
    z[8000:16000] = 0.5
    r = L.lufs_je_takt(z, [0.0, 1.0, 2.0, 3.0, 9.0], sr=8000)
    assert r[0] is None and r[1] is not None and r[2] is None and r[3] is None      # last bar reaches past the end
    assert r[1] == pytest.approx(round(-0.691 + 10 * np.log10(2 * 0.25), 2))


# ---- T9: the one-time import from what exists (--aus-bestand, D7) ----

def _karte(sha, eins_unsicher=False, camelot="8A"):
    return {"schema": 1, "material_id": sha[:16], "quelle": {"datei": "original.wav", "sr": 8000, "kanaele": 1, "dauer_s": 3.0, "sha256": sha},
            "tempo_karte_quelle": [[0.5 + i * 0.5, float(i)] for i in range(12)],
            "raster": {"taktart": 4, "pulsklarheit": 0.7, "erste_eins_quell_beat": 1, "erste_eins_unsicher": eins_unsicher},
            "tonart": {"camelot": camelot}}


class Import:
    """A temp analysis folder with materials, a library index, a tag store; every analysis entry point fails the test when called."""

    def __init__(self, tmp_path, monkeypatch):
        import sqlite3
        self.t = tmp_path
        self.wurzel, self.analyse, self.bestand = tmp_path / "inhalt", tmp_path / "analyse", tmp_path / "bestand"
        self.tags = tmp_path / "tags.sqlite"
        self.analyse.mkdir()
        self.bestand.mkdir()
        self.shas = [hashlib.sha256(f"quelle {i}".encode()).hexdigest() for i in range(3)]
        for sha in self.shas:
            self.material(sha)
        con = sqlite3.connect(self.bestand / "index.sqlite")
        con.execute("CREATE TABLE material(material_id TEXT PRIMARY KEY, camelot TEXT)")
        con.executemany("INSERT INTO material VALUES (?, ?)", [(self.shas[0][:16], "7B"), (self.shas[1][:16], "7A"), (self.shas[2][:16], None)])
        con.commit()
        con.close()
        con = sqlite3.connect(self.tags)
        con.execute("CREATE TABLE relation(von TEXT NOT NULL, art TEXT NOT NULL, nach TEXT NOT NULL, herkunft TEXT NOT NULL DEFAULT '', "
                    "wert REAL, zeit REAL NOT NULL DEFAULT 0, PRIMARY KEY (von, art, nach))")
        con.commit()
        con.close()

        def verboten(*a, **k):
            raise AssertionError("an analysis was started")
        monkeypatch.setattr(K.adapter_werkstatt, "beschaffe_material", verboten)
        monkeypatch.setattr(K.adapter_tonart, "im_kind", verboten)
        monkeypatch.setattr(K.subprocess, "run", verboten)
        monkeypatch.setattr(L, "lade_stereo48", verboten)

    def material(self, sha, **o):
        d = self.analyse / sha[:16]
        d.mkdir(exist_ok=True)
        (d / "material.json").write_text(json.dumps(_karte(sha, **o)))

    def relation(self, stem, mix):
        import sqlite3
        con = sqlite3.connect(self.tags)
        con.execute("INSERT INTO relation(von, art, nach, herkunft) VALUES (?, 'made_from', ?, 'melde')", (f"datei:{stem}", f"datei:{mix}"))
        con.commit()
        con.close()

    def lauf(self, *mehr):
        ausgabe = io.StringIO()
        code = K.main(["--aus-bestand", "--analyse", str(self.analyse), "--bestand", str(self.bestand), "--tags", str(self.tags),
                       "--wurzel", str(self.wurzel), *mehr], ausgabe)
        return code, [json.loads(z) for z in ausgabe.getvalue().splitlines()]

    def lies(self, sha, art, **o):
        return Z.lies(sha, art, wurzel=self.wurzel, **o)

    def dateien(self):
        return {str(p): p.stat().st_mtime_ns for p in self.wurzel.rglob("*") if p.is_file()}


@pytest.fixture()
def imp(tmp_path, monkeypatch):
    return Import(tmp_path, monkeypatch)


def test_aus_bestand_imports_every_material_without_an_analysis(imp):
    code, z = imp.lauf()
    assert code == 0 and z[-1]["ende"] is True and z[-1]["ok"] is True
    assert z[-1]["quellen"] == 3 and z[-1]["geschrieben"] == 3
    a, b, c = imp.shas
    assert len(imp.lies(a, "tempo")["eintraege"]) == 12 and imp.lies(a, "takte")["eintraege"][0]["viertel"] == 1.0
    assert [e["eins"] for e in imp.lies(a, "beats")["eintraege"]][:5] == [False, True, False, False, False]
    assert imp.lies(a, "beats")["eintraege"][1]["konf"] == 1.0           # bar one is sure: erste_eins_unsicher is false (D3)
    t = imp.lies(a, "tonarten")
    assert t["erzeuger"] == {"name": "bestand.camelot", "version": "1"} and t["grad"] == "erkannt"
    assert t["eintraege"][0]["name"] == "F major" and t["eintraege"][0]["s"] == 0.0 and t["eintraege"][0]["viertel"] == pytest.approx(-1.0)
    assert imp.lies(b, "tonarten")["eintraege"][0]["name"] == "D minor"
    assert imp.lies(c, "tonarten") is None                                # the index holds no key for it
    assert imp.lies(a, "stimmung") is None and imp.lies(a, "lautheit") is None
    q = json.loads((imp.wurzel / a[:2] / a / "quelle.json").read_text())
    assert q["frames"] == 24000 and q["sr"] == 8000 and q["abgeleitet_von"] is None


def test_unsure_bar_one_of_the_material_is_written_as_konf_zero(imp):
    imp.material(imp.shas[0], eins_unsicher=True)
    imp.lauf()
    assert imp.lies(imp.shas[0], "beats")["eintraege"][1]["konf"] == 0.0


def test_a_second_run_changes_no_file(imp):
    imp.lauf()
    vorher = imp.dateien()
    code, z = imp.lauf()
    assert code == 0 and z[-1]["geschrieben"] == 0 and z[-1]["uebersprungen"] == 3
    assert imp.dateien() == vorher


def test_existing_kinds_are_not_overwritten(imp):
    a = imp.shas[0]
    Z.schreibe_erkannt(Z.umschlag("tonarten", a, "key_energy.key", "offen.1", [{**T.eintrag_aus_camelot("2A"), "s": 0.0, "viertel": 0.0}]),
                       imp.wurzel)
    imp.lauf()
    assert imp.lies(a, "tonarten")["erzeuger"]["name"] == "key_energy.key"      # the real analysis stays
    assert imp.lies(a, "tempo") is not None                                        # the missing kinds are filled


def test_stems_placed_before_t8_get_their_link_from_the_tag_store(imp):
    mix, stem, fremd = imp.shas[0], imp.shas[1], "f" * 64
    imp.relation(stem, mix)
    imp.relation(fremd, mix)                    # a stem the content store knows nothing about: no record to link, counted, no crash
    code, z = imp.lauf()
    assert code == 0 and z[-1]["verknuepft"] == 1 and z[-1]["ok"] is True
    q = json.loads((imp.wurzel / stem[:2] / stem / "quelle.json").read_text())
    assert q["abgeleitet_von"] == {"sha": mix, "art": "stem"}
    assert imp.lies(stem, "tempo")["erzeuger"]["name"] == "werkstatt.chain"        # its own material wins over the inheritance
    assert not (imp.wurzel / fremd[:2]).exists()


def test_an_existing_stem_link_stays_and_a_stem_without_material_inherits(imp):
    mix, stem = imp.shas[0], "e" * 64
    imp.lauf()
    from inhalt import storage as A
    A.quelle_merken(stem, 100, 8000, 1, "stem.wav", imp.wurzel)
    imp.relation(stem, mix)
    imp.relation(imp.shas[1], mix)
    vorher = (imp.wurzel / imp.shas[1][:2] / imp.shas[1] / "quelle.json").read_bytes()
    code, z = imp.lauf()
    assert z[-1]["verknuepft"] == 2
    assert imp.lies(stem, "beats")["geerbt"] == mix
    A.quelle_merken(imp.shas[1], 1, 1, 1, "x", imp.wurzel)
    assert json.loads((imp.wurzel / imp.shas[1][:2] / imp.shas[1] / "quelle.json").read_text())["abgeleitet_von"]["sha"] == mix
    assert vorher != b""
    code, z = imp.lauf()
    assert z[-1]["verknuepft"] == 0


def test_aus_bestand_needs_no_sha_or_pfad_and_a_missing_folder_is_usage(imp, tmp_path):
    assert K.main(["--aus-bestand", "--analyse", str(tmp_path / "gone"), "--wurzel", str(imp.wurzel)], io.StringIO()) == 2
    assert K.main(["--aus-bestand", "--sha", imp.shas[0]], io.StringIO()) == 2          # the modes exclude each other


# ---- slice 3, B1: the chord step and the batch --nachtragen ----

def _args(welt):
    return json.loads(Path(str(welt.akkorde) + ".args").read_text())


def test_akkorde_step_writes_entries_and_the_child_gets_the_merged_beats_and_the_stored_tuning(welt):
    code, z = welt.lauf()
    assert code == 0 and z[-2] == {"art": "akkorde", "status": "ok"} and z[-1] == {"ende": True, "ok": True}
    m = welt.lies("akkorde", schicht="erkannt")
    assert m["erzeuger"] == {"name": "inhalt.akkorde", "version": "nnls7.2"} and m["grad"] == "erkannt"
    assert [e["name"] for e in m["eintraege"]] == ["Am", "N.C.", "C/E"]
    assert [e["konf"] for e in m["eintraege"]] == [0.3, None, -0.1]
    assert [e["viertel"] for e in m["eintraege"]] == [-1.0, 1.0, 3.0]      # through the tempo map written just before (s 0 is before the first beat)
    a = _args(welt)
    assert a["beats"] == [0.5 + i * 0.5 for i in range(12)] and a["pfad"] == str(welt.audio)
    assert float(a["cent"]) == pytest.approx(2.5, abs=1e-6)                  # a4_hz of the stored tuning, back in cents


def test_akkorde_child_receives_corrected_beats_not_the_detected_ones(welt):
    welt.lauf(arten="tempo,beats,stimmung")
    Z.schreibe_korrektur(welt.sha, "beats", [0.9, 1.6], [{"s": 1.1, "eins": True, "konf": 1.0}, {"s": 1.4, "eins": False, "konf": 1.0}], "justiert", "andreas",
                         wurzel=welt.wurzel)
    code, z = welt.lauf(arten="akkorde")
    assert z[0]["status"] == "ok"
    assert _args(welt)["beats"] == [0.5, 1.1, 1.4] + [2.0 + 0.5 * i for i in range(9)]     # detected 1.0 and 1.5 are replaced by the overlay


def test_akkorde_without_beats_is_a_fehler_line_no_beats(welt):
    code, z = welt.lauf(arten="akkorde")
    assert code == 0 and z[0] == {"art": "akkorde", "status": "fehler", "grund": "no beats"} and z[-1]["ok"] is False
    assert welt.lies("akkorde") is None and not Path(str(welt.akkorde) + ".args").exists()


def test_akkorde_without_stimmung_passes_no_cent(welt):
    welt.lauf(arten="tempo,beats")
    welt.lauf(arten="akkorde")
    assert _args(welt)["cent"] is None


def test_akkorde_child_failure_is_a_fehler_line_without_fallback(welt):
    welt.lauf(arten="tempo,beats")
    welt.akkorde.write_text("import sys\nsys.exit(4)\n")
    code, z = welt.lauf(arten="akkorde")
    assert z[0]["status"] == "fehler" and "chord child exit 4" in z[0]["grund"] and welt.lies("akkorde") is None


def test_akkorde_runs_after_lautheit_in_the_default_order():
    assert K.PYTHON_ARTEN[-2:] == ("lautheit", "akkorde") and K.HARMONIE == ("akkorde",)
    assert K.TONART == ("tonarten", "stimmung")


class Nachtrag:
    """A temp store with N sources (quelle.json, beats, optionally akkorde), a fake media library and a stub chord child."""

    def __init__(self, tmp_path, monkeypatch, n=4):
        import sqlite3
        import socket
        monkeypatch.setenv("CYPHERDJ_MIK_PYTHON", sys.executable)
        self.wurzel, self.t = tmp_path / "inhalt", tmp_path
        self.akkorde = tmp_path / "akkorde_stub.py"
        self.akkorde.write_text(AKKORDE_STUB.replace("open(__file__ + \".args\", \"w\")", "open(a[a.index(\"--pfad\") + 1] + \".args\", \"w\")"))
        self.dateien, self.shas = [], []
        for i in range(n):
            p = tmp_path / f"lied{i}.wav"
            with wave.open(str(p), "wb") as w:
                w.setnchannels(1)
                w.setsampwidth(2)
                w.setframerate(8000)
                w.writeframes(struct.pack("<h", 100 + i) * 8000)
            sha = hashlib.sha256(p.read_bytes()).hexdigest()
            self.dateien.append(p)
            self.shas.append(sha)
            from inhalt import storage as store
            store.quelle_merken(sha, 8000, 8000, 1, str(p), self.wurzel)
            Z.schreibe_erkannt(Z.umschlag("beats", sha, "t", "1", [{"s": 0.5 * j, "eins": j % 4 == 0, "konf": 0.9} for j in range(8)]), self.wurzel)
        self.db = tmp_path / "mediathek.sqlite"
        con = sqlite3.connect(self.db)
        con.execute("CREATE TABLE fundort(inhalt_sha256 TEXT, pfad TEXT, host TEXT, erreichbar INTEGER)")
        host = socket.gethostname()
        con.executemany("INSERT INTO fundort VALUES (?, ?, ?, ?)", [
            (self.shas[0], str(self.dateien[0]), host, 1),
            *([(self.shas[1], str(tmp_path / "gone.wav"), host, 1)] if n > 1 else []),          # listed but not on disk
            *([(self.shas[2], str(self.dateien[2]), "anderer-rechner", 1)] if n > 2 else []),   # another host: falls back to quelle.json
        ])
        con.commit()
        con.close()

    def lauf(self, *mehr):
        ausgabe = io.StringIO()
        code = K.main(["--nachtragen", "akkorde", "--mediathek", str(self.db), "--wurzel", str(self.wurzel), "--analyse", str(self.t / "analyse"),
                       "--akkorde-skript", str(self.akkorde), *mehr], ausgabe)
        return code, [json.loads(z) for z in ausgabe.getvalue().splitlines()]


def test_nachtragen_fills_the_missing_layers_from_the_media_db_then_quelle_json_and_is_resumable(tmp_path, monkeypatch):
    n = Nachtrag(tmp_path, monkeypatch)
    n.dateien[1].rename(tmp_path / "x.wav")                  # source 1: not in the library on disk and gone for quelle.json too
    code, z = n.lauf()
    assert code == 0
    zeilen = {x["sha"]: x for x in z if "sha" in x}
    assert zeilen[n.shas[0]]["status"] == "ok" and zeilen[n.shas[0]]["arten"] == [{"art": "akkorde", "status": "ok"}]
    assert zeilen[n.shas[1]] == {"sha": n.shas[1], "status": "ohne_datei"}
    assert zeilen[n.shas[2]]["status"] == "ok" and zeilen[n.shas[3]]["status"] == "ok"
    assert z[-1]["quellen"] == 4 and z[-1]["fehlend"] == 4 and z[-1]["geschrieben"] == 3 and z[-1]["ohne_datei"] == 1 and z[-1]["fehler"] == 0
    for i in (0, 2, 3):
        assert Z.lies(n.shas[i], "akkorde", schicht="erkannt", wurzel=n.wurzel)["eintraege"][0]["name"] == "Am"
    assert Z.lies(n.shas[1], "akkorde", wurzel=n.wurzel) is None
    # second run: only the unreachable one is still missing, nothing is computed again
    for i in (0, 2, 3):
        Path(str(n.dateien[i]) + ".args").unlink()
    code, z2 = n.lauf()
    assert [x["status"] for x in z2 if "sha" in x] == ["ohne_datei"] and z2[-1]["fehlend"] == 1
    assert not any(Path(str(p) + ".args").exists() for p in n.dateien)


def test_nachtragen_max_and_prozesse_and_usage(tmp_path, monkeypatch):
    n = Nachtrag(tmp_path, monkeypatch)
    code, z = n.lauf("--max", "2", "--prozesse", "2")
    assert code == 0 and sum(1 for x in z if x.get("status") == "ok") == 2 and z[-1]["fehlend"] == 4
    assert K.main(["--nachtragen", "tempo", "--wurzel", str(n.wurzel)], io.StringIO()) == 2          # only akkorde in this slice
    assert K.main(["--nachtragen", "akkorde", "--sha", n.shas[0], "--wurzel", str(n.wurzel)], io.StringIO()) == 2
    assert K.main(["--nachtragen", "akkorde", "--mediathek", str(tmp_path / "no.sqlite"), "--wurzel", str(n.wurzel)], io.StringIO()) == 2
    assert K.main(["--nachtragen", "akkorde", "--prozesse", "0", "--wurzel", str(n.wurzel)], io.StringIO()) == 2


def test_nachtragen_a_failing_child_is_a_line_and_the_batch_goes_on(tmp_path, monkeypatch):
    n = Nachtrag(tmp_path, monkeypatch, n=2)
    n.akkorde.write_text("import sys\nsys.exit(5)\n")
    code, z = n.lauf()
    assert code == 0 and [x["status"] for x in z if "sha" in x] == ["fehler", "fehler"] and z[-1]["ok"] is False and z[-1]["fehler"] == 2
    assert all(Z.lies(s, "akkorde", wurzel=n.wurzel) is None for s in n.shas)


def test_nachtragen_refuses_a_file_that_is_not_the_source(tmp_path, monkeypatch):
    n = Nachtrag(tmp_path, monkeypatch, n=1)
    n.dateien[0].write_bytes(n.dateien[0].read_bytes() + b"\0\0")
    code, z = n.lauf()
    assert z[0]["status"] == "fehler" and "sha256 differs" in z[0]["grund"]


def test_nachtragen_with_sources_that_have_no_beats_reports_fehler_per_source(tmp_path, monkeypatch):
    n = Nachtrag(tmp_path, monkeypatch, n=1)
    (n.wurzel / n.shas[0][:2] / n.shas[0] / "beats.json").unlink()
    code, z = n.lauf()
    assert z[0]["status"] == "fehler" and z[0]["arten"][0]["grund"] == "no beats"


def test_akkorde_harmony_gate_uses_the_merged_key_and_writes_no_chords_below_the_threshold(welt):
    welt.lauf()                                            # stub key 7B (F major): Am and C are diatonic, the chords are written
    assert [e["name"] for e in welt.lies("akkorde", schicht="erkannt")["eintraege"]] == ["Am", "N.C.", "C/E"]
    Z.schreibe_korrektur(welt.sha, "tonarten", [0.0, 1000.0],
                         [{**T.eintrag_aus_camelot("2B"), "s": 0.0, "viertel": 0.0}], "justiert", "andreas", wurzel=welt.wurzel)
    code, z = welt.lauf(arten="akkorde")                   # corrected key F# major: neither Am nor C belongs to it
    assert code == 0 and z[0]["status"] == "leer" and z[0]["grund"].startswith("keine_harmonie: 0.00") and "2B" in z[0]["grund"]
    m = welt.lies("akkorde", schicht="erkannt")
    assert m["eintraege"] == [] and m["grad"] == "initial" and m["erzeuger"]["version"] == "nnls7.2"


def test_akkorde_without_a_stored_key_asks_the_child_for_its_key_and_gates_on_it(welt):
    welt.lauf(arten="tempo,beats")                       # no tonarten in the store
    welt.akkorde.write_text(AKKORDE_STUB.replace('print(json.dumps({"segmente"', 'print(json.dumps({"camelot": "2B" if "--mit-tonart" in a else None, "segmente"'))
    code, z = welt.lauf(arten="akkorde")
    assert z[0]["status"] == "leer" and "2B" in z[0]["grund"]
    assert welt.lies("tonarten") is None                  # the gate's key is not written
    welt.akkorde.write_text(AKKORDE_STUB.replace('print(json.dumps({"segmente"', 'print(json.dumps({"camelot": "8A" if "--mit-tonart" in a else None, "segmente"'))
    Z.schreibe_erkannt(Z.umschlag("akkorde", welt.sha, "t", "0", []), welt.wurzel)   # replace the empty layer by running again below
    code, z = welt.lauf(arten="akkorde")
    assert z[0]["status"] == "ok" and [e["name"] for e in welt.lies("akkorde", schicht="erkannt")["eintraege"]] == ["Am", "N.C.", "C/E"]
