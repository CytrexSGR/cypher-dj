"""The key and tuning adapter (djk/inhalt/adapter_key.py): the Camelot table for all 24 keys, the mode `offen` call, the child with a stub
script, the mapping of an answer to entries, and (skipped without the key_energy environment) the real child on a synthetic signal and on a
real major-key file."""
import json
import math
import os
import struct
import subprocess
import sys
import wave
from pathlib import Path

import pytest

from inhalt import adapter_key as T
from inhalt import generator as E
from inhalt import envelope as U
from inhalt import access as Z

SHA = "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08"
MIK = Path(T.mik_python())     # the key environment as the product finds it (CI image: $CYPHERDJ_MIK/bin/python)
SUNO = Path.home() / "werkstatt/suno-dur-1202"


@pytest.mark.parametrize("code", [f"{n}{b}" for n in range(1, 13) for b in "AB"])
def test_camelot_round_trip_all_24(code):
    e = T.eintrag_aus_camelot(code)
    assert T.camelot_aus_eintrag(e) == code
    moll = code.endswith("A")
    assert e["intervalle"] == list(T.INTERVALLE_MOLL if moll else T.INTERVALLE_DUR)
    assert e["name"].endswith(" minor" if moll else " major")
    # the entry passes the contract check as a key segment
    u = Z.umschlag("tonarten", SHA, "t", "1", [{**e, "s": 0.0, "viertel": 0.0}])
    assert U.pruefe_umschlag(u) is None


def test_camelot_table_agrees_with_key_energy_pitch_classes():
    """grundton is the circle-of-fifths index of the tonic: index * 7 mod 12 is the pitch class key_energy names for the same code."""
    from key_energy.camelot import aus_camelot
    for code in T.CAMELOT:
        klasse, moll = aus_camelot(code)
        g, m, _ = T.CAMELOT[code]
        assert (g * 7) % 12 == klasse and m == moll
        assert T.camelot_aus_klasse(klasse, moll) == code


def test_camelot_spot_values():
    assert T.eintrag_aus_camelot("7B") == {"grundton": -1, "intervalle": list(T.INTERVALLE_DUR), "name": "F major"}
    assert T.eintrag_aus_camelot("6B")["grundton"] == -2          # Bb
    assert T.eintrag_aus_camelot("8B")["grundton"] == 0
    assert T.eintrag_aus_camelot("8A")["grundton"] == 3 and T.eintrag_aus_camelot("8A")["name"] == "A minor"   # as in the golden file
    assert T.eintrag_aus_camelot(" 11b ")["name"] == "A major"
    assert T.eintrag_aus_camelot(None) is None and T.eintrag_aus_camelot("13B") is None and T.eintrag_aus_camelot("") is None
    # a chord-like table is no key
    assert T.camelot_aus_eintrag({"grundton": 0, "intervalle": [255] + [0] * 11}) is None


def test_stimmung_entry():
    e = T.stimmung_eintrag(0)
    assert e == {"a4_hz": 440.0, "cent": [0] * 12, "grundton": 0, "name": "equal temperament"}
    assert T.stimmung_eintrag(-23)["a4_hz"] == pytest.approx(440 * 2 ** (-23 / 1200))
    u = Z.umschlag("stimmung", SHA, "t", "1", [T.stimmung_eintrag(12.5)])
    assert U.pruefe_umschlag(u) is None


class _Ke:
    def __init__(self):
        self.aufrufe = []

    def tonart_signal(self, x, sr, dur_schwelle=0.9, modus="bestand"):
        self.aufrufe.append((len(x), sr, modus))
        return {"camelot": "7B", "grundton": 5, "moll": False, "konfidenz": 0.9, "staerke_edma": 0.8, "modus": modus,
                "stimmen": {"edma": "7B", "kf": None}}


class _St:
    def __init__(self, ergebnis=(3.5, 0.4)):
        self.ergebnis, self.aufrufe = ergebnis, []

    def eigen(self, x):
        self.aufrufe.append(len(x))
        return self.ergebnis


def test_erkenne_calls_key_energy_in_mode_offen_and_the_own_estimator():
    ke, st = _Ke(), _St()
    r = T.erkenne([0.0] * 44100, [0.0] * 48000, ke, st)
    assert ke.aufrufe == [(44100, 44100, "offen")] and st.aufrufe == [48000]
    assert E.TONART_MODUS == "offen" and E.TONART_ERZEUGER == "key_energy.key" and E.STIMMUNG_ERZEUGER == "werkstatt.tuning.eigen"
    assert r["camelot"] == "7B" and r["cent"] == 3.5 and r["r"] == 0.4 and r["modus"] == "offen"
    json.dumps(r)    # the child prints it


def test_aus_antwort_entries_and_low_r():
    a = T.aus_antwort({"camelot": "7B", "cent": 3.5, "r": 0.4})
    assert a["tonarten"][0]["name"] == "F major" and a["tonarten"][0]["s"] == 0.0 and a["tonarten"][0]["viertel"] == 0.0
    assert a["stimmung"][0]["a4_hz"] == pytest.approx(440 * 2 ** (3.5 / 1200)) and a["r_klein"] is False
    assert T.aus_antwort({"camelot": "7B", "cent": 3.5, "r": 0.07})["r_klein"] is True
    assert T.aus_antwort({"camelot": "7B", "cent": 3.5, "r": None})["r_klein"] is True
    k = T.aus_antwort({"camelot": None, "cent": None, "r": None})
    assert k["tonarten"] == [] and k["stimmung"] == [] and k["r_klein"] is False


def test_aus_antwort_places_the_quarter_through_the_tempo():
    tempo = [{"s": 0.5, "viertel": 0.0}, {"s": 1.0, "viertel": 1.0}]
    e = T.aus_antwort({"camelot": "8A", "cent": 0, "r": 1}, tempo)["tonarten"][0]
    assert e["s"] == 0.0 and e["viertel"] == pytest.approx(-1.0)      # s is authoritative, the quarter follows the map


def test_aus_material_key_and_tuning_and_nulls():
    m = {"tonart": {"camelot": "8A", "stimmung_cent": -12.0}}
    r = T.aus_material(m)
    assert r["tonarten"][0]["name"] == "A minor" and r["stimmung"][0]["a4_hz"] == pytest.approx(440 * 2 ** (-12 / 1200))
    assert T.aus_material({"tonart": {"camelot": None, "stimmung_cent": None}}) == {"tonarten": [], "stimmung": []}
    assert T.aus_material({"tonart": {"camelot": "8A", "stimmung_cent": None}})["stimmung"] == []


def _stub(tmp_path, koerper):
    p = tmp_path / "kind.py"
    p.write_text(koerper)
    return p


def test_im_kind_runs_the_script_and_takes_the_last_json_line(tmp_path):
    s = _stub(tmp_path, "import json, sys\nprint('noise on stdout')\nprint(json.dumps({'camelot': '9B', 'cent': 1.0, 'r': 0.5, 'args': sys.argv[1:]}))\n")
    r = T.im_kind("/x/y.wav", python=sys.executable, skript=s)
    assert r["camelot"] == "9B" and r["args"] == ["--pfad", "/x/y.wav"]


def test_im_kind_reasons(tmp_path, monkeypatch):
    with pytest.raises(RuntimeError, match="interpreter missing"):
        T.im_kind("f.wav", python=str(tmp_path / "nope"))
    with pytest.raises(RuntimeError, match="exit 3"):
        T.im_kind("f.wav", python=sys.executable, skript=_stub(tmp_path, "import sys\nprint('boom', file=sys.stderr)\nsys.exit(3)\n"))
    with pytest.raises(RuntimeError, match="no JSON"):
        T.im_kind("f.wav", python=sys.executable, skript=_stub(tmp_path, "print('not json')\n"))
    with pytest.raises(RuntimeError, match="no key"):
        T.im_kind("f.wav", python=sys.executable, skript=_stub(tmp_path, "print('{\"cent\": 1}')\n"))
    with pytest.raises(RuntimeError, match="timed out"):
        T.im_kind("f.wav", python=sys.executable, skript=_stub(tmp_path, "import time\ntime.sleep(5)\n"), timeout_s=0.3)


def test_mik_python_from_env_with_default(monkeypatch, tmp_path):
    monkeypatch.delenv(T.MIK_PYTHON_ENV, raising=False)
    monkeypatch.delenv("CYPHERDJ_MIK", raising=False)
    monkeypatch.setenv("CYPHERDJ_WORKSHOP", str(tmp_path / "none"))   # no user workshop, whatever this machine has
    monkeypatch.setattr(T, "DJK", tmp_path / "code")                  # and none next to the code
    assert T.mik_python() == str(Path.home() / "cypher-dj/cues/venv-mik/bin/python")
    monkeypatch.setenv("CYPHERDJ_MIK", "/opt/mik")            # the CI image's key environment
    assert T.mik_python() == "/opt/mik/bin/python"
    monkeypatch.setenv(T.MIK_PYTHON_ENV, "/opt/py")
    assert T.mik_python() == "/opt/py"


def test_without_a_key_environment_the_key_child_runs_in_the_workshop(monkeypatch, tmp_path):
    """A visitor has no ~/cypher-dj/cues/venv-mik: the workshop interpreter has Essentia, the detector then works without keyfinder."""
    monkeypatch.delenv(T.MIK_PYTHON_ENV, raising=False)
    monkeypatch.delenv("CYPHERDJ_MIK", raising=False)
    monkeypatch.setattr(T, "MIK_PYTHON_STANDARD", tmp_path / "no-key-venv/bin/python")
    monkeypatch.setattr(T, "DJK", tmp_path / "code")      # a package has no workshop next to the code either
    ws = tmp_path / "ws"
    (ws / "venv/bin").mkdir(parents=True)
    (ws / "venv/bin/python").write_text("")
    (ws / "ready").write_text("{}")
    monkeypatch.setenv("CYPHERDJ_WORKSHOP", str(ws))
    assert T.mik_python() == str(ws / "venv/bin/python")
    standard = tmp_path / "key-venv/bin/python"
    standard.parent.mkdir(parents=True)
    standard.write_text("")
    monkeypatch.setattr(T, "MIK_PYTHON_STANDARD", standard)
    assert T.mik_python() == str(standard)


def _schreibe_akkord_wav(pfad, dauer_s=6, sr=44100):
    """C major triad (261.63 / 329.63 / 392.00 Hz) on the 440 Hz grid, mono."""
    n = int(dauer_s * sr)
    toene = (261.6256, 329.6276, 391.9954)
    with wave.open(str(pfad), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(sr)
        w.writeframes(b"".join(struct.pack("<h", int(9000 * sum(math.sin(2 * math.pi * f * i / sr) for f in toene) / 3)) for i in range(n)))


@pytest.mark.skipif(not MIK.is_file(), reason="no key_energy environment (venv-mik)")
def test_real_child_on_a_synthetic_triad(tmp_path):
    wav = tmp_path / "dreiklang.wav"
    _schreibe_akkord_wav(wav)
    r = T.im_kind(wav, python=str(MIK))
    assert r["camelot"] in T.CAMELOT and r["modus"] == "offen"
    assert r["cent"] is not None and abs(r["cent"]) < 30     # tones on the 440 Hz grid


@pytest.mark.skipif(not MIK.is_file() or not (SUNO / "Golden Hour Steps (F major).wav").is_file(), reason="needs venv-mik and ~/werkstatt/suno-dur-1202")
def test_real_file_golden_hour_steps_is_f_major():
    r = T.im_kind(SUNO / "Golden Hour Steps (F major).wav", python=str(MIK))
    assert r["camelot"] == "7B"
    e = T.aus_antwort(r)["tonarten"][0]
    assert e["grundton"] == -1 and e["name"] == "F major"
