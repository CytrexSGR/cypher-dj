"""The workshop chain adapter (djk/inhalt/adapter_werkstatt.py): mapping of a synthetic material.json to tempo, beats and bars, the lookup in the
analysis store, and the analysis child (replaced by a stub script; no audio model is loaded)."""
import hashlib
import json
import sys

import pytest

from inhalt import adapter_werkstatt as W
from inhalt import envelope as U
from inhalt import access as Z


def material(sha, karte=None, **raster):
    karte = karte if karte is not None else [[0.5 + i * 0.5, float(i)] for i in range(12)]    # 120 bpm, first beat at 0.5 s
    r = {"werkzeug": "x", "zweitwerkzeug": "y", "abweichung_ms_p90": 1.0, "pulsklarheit": 0.8, "erster_schlag_quelle_s": 0.5, "taktart": 4,
         "tempo_vielfaches": 1, "erste_eins_quell_beat": 0, "erste_eins_zweitverfahren": None}
    r.update(raster)
    return {"schema": 1, "material_id": sha[:16], "quelle": {"datei": "original.wav", "sr": 44100, "kanaele": 2, "dauer_s": 6.0, "sha256": sha},
            "tempo_karte_quelle": karte, "raster": r,
            "lautheit_quelle": {"lufs_integriert": -9.0, "echtspitze_dbtp": -0.5, "crest_db": 6.0},
            "tonart": {"camelot": "8A", "r": 0.5, "vorsprung": 0.1, "stimmung_cent": 3.0, "stimmung_r": 0.3,
                       "stimmung_cent_zweitwerkzeug": None, "aus_stems": False}}


SHA = "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08"


def schreibe_material(analyse, m):
    o = analyse / m["quelle"]["sha256"][:16]
    o.mkdir(parents=True)
    (o / "material.json").write_text(json.dumps(m))


def test_mapping_tempo_beats_bars():
    e = W.aus_material(material(SHA))
    assert e["tempo"][0] == {"s": 0.5, "viertel": 0.0} and e["tempo"][3] == {"s": 2.0, "viertel": 3.0} and len(e["tempo"]) == 12
    assert [b["eins"] for b in e["beats"]] == [i % 4 == 0 for i in range(12)]
    assert e["beats"][0]["konf"] == 0.0 and e["beats"][1]["konf"] == 0.8 and e["beats"][5] == {"s": 3.0, "eins": False, "konf": 0.8}
    assert e["takte"] == [{"zaehler": 4, "nenner": 4, "s": 0.5, "viertel": 0.0}]
    for art, eintraege in e.items():
        assert U.pruefe_umschlag(Z.umschlag(art, SHA, "werkstatt.chain", "1", eintraege)) is None, art


def test_downbeat_offset_moves_the_bars_and_the_ones():
    e = W.aus_material(material(SHA, erste_eins_quell_beat=2))
    assert [i for i, b in enumerate(e["beats"]) if b["eins"]] == [2, 6, 10]
    assert e["takte"] == [{"zaehler": 4, "nenner": 4, "s": 1.5, "viertel": 2}]
    assert U.pruefe_umschlag(Z.umschlag("takte", SHA, "x", "1", e["takte"])) is None


def test_null_pulse_clarity_and_half_time_map():
    e = W.aus_material(material(SHA, pulsklarheit=None))
    assert all(b["konf"] is None for b in e["beats"][1:]) and e["beats"][0]["konf"] == 0.0
    # a map with fractional beats (tempo multiple 0.5) still marks the multiples of the bar
    karte = [[i * 1.0, i * 0.5] for i in range(9)]
    b = W.aus_material(material(SHA, karte=karte))["beats"]
    assert [x["eins"] for x in b] == [True, False, False, False, False, False, False, False, True]


def test_short_map_gives_no_tempo_and_no_bars_but_a_beat():
    e = W.aus_material(material(SHA, karte=[[0.5, 0.0]]))
    assert e["tempo"] == [] and e["takte"] == [] and len(e["beats"]) == 1
    assert W.aus_material(material(SHA, karte=[])) == {"tempo": [], "beats": [], "takte": []}


def test_kette_version_is_the_schema_number():
    assert W.kette_version(material(SHA)) == "1" and W.kette_version({}) == "1" and W.kette_version({"schema": 2}) == "2"


def test_lies_material_absent_found_and_foreign(tmp_path):
    assert W.lies_material(SHA, tmp_path) is None
    schreibe_material(tmp_path, material(SHA))
    assert W.lies_material(SHA, tmp_path)["quelle"]["sha256"] == SHA
    fremd = SHA[:16] + "0" * 48          # same 16 characters, another source
    with pytest.raises(W.WerkstattFehler, match="another source"):
        W.lies_material(fremd, tmp_path)


STUB = '''
import hashlib, json, sys
from pathlib import Path
a = sys.argv[1:]
quelle = Path(a[a.index("--quelle") + 1]); bestand = Path(a[a.index("--bestand") + 1])
Path(__file__).with_name("aufruf.json").write_text(json.dumps({"args": a, "cwd": str(Path.cwd())}))
if "fehler" in quelle.name:
    print("noise"); print(json.dumps({"status": "fehler", "material_id": "", "grund": "format"})); sys.exit(1)
sha = hashlib.sha256(quelle.read_bytes()).hexdigest()
m = {"schema": 1, "quelle": {"sha256": sha}, "tempo_karte_quelle": [[0.0, 0.0], [0.5, 1.0]],
     "raster": {"taktart": 4, "erste_eins_quell_beat": 0, "pulsklarheit": None}}
(bestand / sha[:16]).mkdir(parents=True); (bestand / sha[:16] / "material.json").write_text(json.dumps(m))
print("log noise"); print(json.dumps({"status": "analysiert", "material_id": sha[:16]}))
'''


def test_beschaffe_material_runs_the_child_once_and_reads_the_result(tmp_path):
    stub = tmp_path / "einzeln_stub.py"
    stub.write_text(STUB)
    audio = tmp_path / "a.wav"
    audio.write_bytes(b"synthetic bytes")
    sha = hashlib.sha256(audio.read_bytes()).hexdigest()
    analyse = tmp_path / "analyse"
    m = W.beschaffe_material(sha, audio, analyse, modul=str(stub))
    assert m["quelle"]["sha256"] == sha
    aufruf = json.loads((tmp_path / "aufruf.json").read_text())
    assert aufruf["args"] == ["--quelle", str(audio), "--bestand", str(analyse), "--nur-analyse"]
    assert aufruf["cwd"].endswith("djk/workshop")
    (tmp_path / "aufruf.json").unlink()
    W.beschaffe_material(sha, audio, analyse, modul=str(stub))     # present now: no second child
    assert not (tmp_path / "aufruf.json").exists()


def test_beschaffe_material_child_failure_is_a_reason(tmp_path):
    stub = tmp_path / "einzeln_stub.py"
    stub.write_text(STUB)
    audio = tmp_path / "fehler.wav"
    audio.write_bytes(b"x")
    with pytest.raises(W.WerkstattFehler, match="workshop analysis failed: format"):
        W.beschaffe_material(hashlib.sha256(b"x").hexdigest(), audio, tmp_path / "analyse", modul=str(stub))


def test_child_command_uses_dash_m_for_a_module_name_and_the_same_python():
    assert W._befehl("werkstatt.single", "f.wav", "/a")[:3] == [sys.executable, "-m", "werkstatt.single"]
    assert W._befehl("/x/stub.py", "f.wav", "/a")[:2] == [sys.executable, "/x/stub.py"]
    assert W._befehl("m", "f.wav", "/a")[-3:] == ["--bestand", "/a", "--nur-analyse"]


def test_unsure_bar_one_writes_konf_zero_on_the_first_eins():
    b = W.aus_material(material(SHA, erste_eins_quell_beat=2, erste_eins_unsicher=True))["beats"]
    assert b[2]["eins"] and b[2]["konf"] == 0.0 and b[6]["konf"] == 0.8 and b[0]["konf"] == 0.8


def test_sure_bar_one_writes_konf_one():
    b = W.aus_material(material(SHA, erste_eins_quell_beat=2, erste_eins_unsicher=False))["beats"]
    assert b[2]["konf"] == 1.0 and b[6]["konf"] == 0.8 and b[1]["konf"] == 0.8


def test_missing_field_counts_as_unsure_like_the_workshop_card():
    m = material(SHA)
    assert "erste_eins_unsicher" not in m["raster"]
    assert W.aus_material(m)["beats"][0]["konf"] == 0.0


def test_other_beats_keep_their_konf():
    for flag in (True, False):
        b = W.aus_material(material(SHA, pulsklarheit=0.6, erste_eins_unsicher=flag))["beats"]
        assert all(x["konf"] == 0.6 for x in b[1:])
