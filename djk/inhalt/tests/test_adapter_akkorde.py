"""The chord adapter (djk/inhalt/adapter_akkorde.py): the quality table for all five qualities, the entries of a stubbed child answer (names, slash
bass, gap entries, viertel), the child with a stub script (arguments, noise on stdout, failures), and, skipped without the key environment, the real
child on a synthetic signal."""
import json
import os
import struct
import subprocess
import sys
import wave
from pathlib import Path

import pytest

from inhalt import adapter_akkorde as AK
from inhalt import adapter_key as T
from inhalt import envelope as U
from inhalt import access as Z

SHA = "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08"
TEMPO = [{"s": 0.0, "viertel": 0.0}, {"s": 10.0, "viertel": 20.0}]       # 120 bpm


@pytest.mark.parametrize("q,iv,suffix", [("maj", (0, 4, 7), ""), ("min", (0, 3, 7), "m"), ("7", (0, 4, 7, 10), "7"),
                                          ("maj7", (0, 4, 7, 11), "maj7"), ("min7", (0, 3, 7, 10), "m7")])
def test_quality_table(q, iv, suffix):
    e = AK.aus_antwort([{"s": 0.0, "e": 1.0, "label": f"D:{q}", "bass": "D", "konf": 0.2}])[0]
    assert e["intervalle"] == [255 if i in iv else 0 for i in range(12)]
    assert e["name"] == "D" + suffix and e["grundton"] == 2 and e["bass"] == 2
    assert U.pruefe_umschlag(Z.umschlag("akkorde", SHA, "t", "1", [e])) is None


def test_roots_use_circle_of_fifths_from_c_with_the_wheel_spelling():
    for ton, idx, name in [("C", 0, "C"), ("G", 1, "G"), ("F", -1, "F"), ("A#", -2, "Bb"), ("Bb", -2, "Bb"), ("C#", -5, "Db"), ("D#", -3, "Eb"),
                           ("F#", 6, "F#"), ("G#", -4, "Ab"), ("B", 5, "B")]:
        e = AK.aus_antwort([{"s": 0.0, "label": f"{ton}:maj", "bass": ton, "konf": 0.1}])[0]
        assert (e["grundton"], e["name"]) == (idx, name), ton


def test_entries_names_slash_bass_gap_and_viertel():
    seg = [{"s": 0.0, "e": 2.0, "label": "C:maj", "bass": "E", "konf": 0.4}, {"s": 2.0, "e": 3.0, "label": "N", "bass": None, "konf": 0.0},
           {"s": 3.0, "e": 5.0, "label": "A:min7", "bass": "A", "konf": -0.05}, {"s": 5.0, "e": 6.0, "label": "G:7", "bass": None, "konf": 0.9}]
    e = AK.aus_antwort(seg, TEMPO)
    assert [x["name"] for x in e] == ["C/E", "N.C.", "Am7", "G7"]
    assert [x["viertel"] for x in e] == [0.0, 4.0, 6.0, 10.0]
    assert (e[0]["grundton"], e[0]["bass"]) == (0, 4)
    assert e[1] == {"grundton": 0, "bass": 0, "intervalle": [0] * 12, "name": "N.C.", "s": 2.0, "viertel": 4.0, "konf": None}
    assert e[2]["konf"] == -0.05 and e[3]["bass"] == e[3]["grundton"] == 1       # a missing bass is the root
    assert U.pruefe_umschlag(Z.umschlag("akkorde", SHA, "t", "1", e)) is None


def test_viertel_without_a_tempo_is_zero():
    e = AK.aus_antwort([{"s": 3.0, "label": "C:maj", "bass": "C", "konf": 0.1}], None)
    assert e[0]["viertel"] == 0.0 and AK.aus_antwort([{"s": 3.0, "label": "C:maj", "bass": "C", "konf": 0.1}], TEMPO[:1])[0]["viertel"] == 0.0


STUB = '''
import json, sys
a = sys.argv[1:]
print("noise")
open(__file__ + ".args", "w").write(json.dumps({"a": a, "beats": json.load(open(a[a.index("--beats-json") + 1]))}))
print(json.dumps({"segmente": [{"s": 0.0, "e": 1.0, "label": "C:maj", "bass": "C", "konf": 0.5}]}))
'''


def test_child_gets_pfad_beats_through_a_temp_file_and_cent(tmp_path):
    stub = tmp_path / "stub.py"
    stub.write_text(STUB)
    seg = AK.im_kind("/x/lied.wav", [0.5, 1.0, 1.5], -12.5, python=sys.executable, skript=str(stub))
    assert seg[0]["label"] == "C:maj"
    got = json.loads((tmp_path / "stub.py.args").read_text())
    assert got["beats"] == [0.5, 1.0, 1.5] and got["a"][got["a"].index("--pfad") + 1] == "/x/lied.wav" and got["a"][got["a"].index("--cent") + 1] == "-12.5"
    assert not Path(got["a"][got["a"].index("--beats-json") + 1]).exists()      # the temp file is gone
    AK.im_kind("/x/lied.wav", [0.5, 1.0], None, python=sys.executable, skript=str(stub))
    assert "--cent" not in json.loads((tmp_path / "stub.py.args").read_text())["a"]


def test_child_failures_are_runtime_errors_with_a_reason(tmp_path):
    with pytest.raises(RuntimeError, match="interpreter missing"):
        AK.im_kind("/x", [0.0, 1.0], None, python=str(tmp_path / "nope"))
    bad = tmp_path / "bad.py"
    bad.write_text("import sys\nsys.stderr.write('boom happened')\nsys.exit(3)\n")
    with pytest.raises(RuntimeError, match="exit 3: boom happened"):
        AK.im_kind("/x", [0.0, 1.0], None, python=sys.executable, skript=str(bad))
    bad.write_text("print('not json')\n")
    with pytest.raises(RuntimeError, match="no JSON"):
        AK.im_kind("/x", [0.0, 1.0], None, python=sys.executable, skript=str(bad))
    bad.write_text("print('{\"segmente\": []}')\n")
    with pytest.raises(RuntimeError, match="no segments"):
        AK.im_kind("/x", [0.0, 1.0], None, python=sys.executable, skript=str(bad))


def test_the_module_imports_only_the_standard_library_at_the_top():
    src = (Path(AK.__file__)).read_text()
    top = [z for z in src.splitlines() if z.startswith(("import ", "from "))]
    assert not any("numpy" in z or "scipy" in z or "essentia" in z for z in top)


def test_the_chord_child_runs_in_the_workshop_environment(monkeypatch):
    monkeypatch.delenv("CYPHERDJ_HARMONIE_PYTHON", raising=False)
    monkeypatch.setenv("CYPHERDJ_PYTHON", "/opt/werkstatt-venv/bin/python")
    assert AK.harmonie_python() == "/opt/werkstatt-venv/bin/python"
    monkeypatch.delenv("CYPHERDJ_PYTHON")
    w = AK.DJK / "workshop" / ".venv" / "bin" / "python"
    assert AK.harmonie_python() == (str(w) if w.is_file() else AK.T.mik_python())
    monkeypatch.setenv("CYPHERDJ_HARMONIE_PYTHON", "/x/python")
    assert AK.harmonie_python() == "/x/python"


def test_real_child_on_a_synthetic_wave(tmp_path, monkeypatch):
    pytest.importorskip("essentia")              # the child runs with this interpreter (the workshop environment in the CI image)
    import math
    sr = 44100
    f = tmp_path / "c.wav"
    frames = bytearray()
    for i in range(sr * 6):
        t = i / sr
        v = sum(0.6 ** (h - 1) * math.sin(2 * math.pi * fr * h * t) for fr in (130.81, 261.63, 329.63, 392.0) for h in range(1, 5))
        frames += struct.pack("<h", int(max(-1, min(1, v * 0.08)) * 32767))
    with wave.open(str(f), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(sr)
        w.writeframes(bytes(frames))
    monkeypatch.setenv("CYPHERDJ_HARMONIE_PYTHON", sys.executable)
    seg = AK.im_kind(str(f), [i * 0.5 for i in range(12)], 0.0)
    assert [z["label"] for z in seg] == ["C:maj"] and seg[0]["konf"] > 0.0


def test_harmonie_anteil_diatonic_time_share_per_camelot():
    from inhalt import adapter_akkorde as A
    seg = [{"s": 0, "e": 2, "label": "A:min"}, {"s": 2, "e": 3, "label": "N"}, {"s": 3, "e": 4, "label": "G:7"}, {"s": 4, "e": 5, "label": "F#:maj"}]
    assert A.harmonie_anteil(seg, "8A") == 0.75          # Am (i) 2 s + G7 (VII as G) 1 s of 4 s chord time; F# major is not in A minor
    assert A.harmonie_anteil(seg, "8B") == 0.75          # the same chords in C major: vi, V
    assert A.harmonie_anteil(seg, "11B") == 0.0          # A major: A minor, G7 and F# major are all outside (F# minor would be in)
    assert A.harmonie_anteil(seg, None) is None and A.harmonie_anteil([{"s": 0, "e": 1, "label": "N"}], "8A") is None
    assert A.harmonie_anteil([{"s": 0, "e": 1, "label": "E:maj"}], "8A") == 1.0   # the harmonic V of A minor
