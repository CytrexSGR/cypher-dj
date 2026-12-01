"""werkstatt.vox_loop: takes of a synthetic stem -> loop folder (grid, peak, fades, word frames, refusals, no half-written folder).
The stretch uses --dehner attrappe (resampling), so no rubberband is needed; one test runs the real rubberband when it is installed."""
import json
import shutil
import subprocess
import sys
from pathlib import Path

import numpy as np
import pytest
import soundfile as sf

from werkstatt import vox_loop

HIER = Path(__file__).resolve().parent.parent
SR, BEAT, BAR = 48000, 22500, 90000


def burst(sekunden, amp, f=300.0):
    t = np.arange(int(sekunden * SR)) / SR
    return (np.sin(2 * np.pi * f * t) * amp).astype(np.float32)


@pytest.fixture
def stamm(tmp_path):
    """Stem of 12 s, stereo: a 1 s burst (amp 0.2) at 2 s and a 0.5 s burst (amp 0.5, 440 Hz) at 8 s, silence elsewhere."""
    x = np.zeros(12 * SR, np.float32)
    x[2 * SR:3 * SR] = burst(1.0, 0.2)
    x[8 * SR:8 * SR + SR // 2] = burst(0.5, 0.5, 440.0)
    p = tmp_path / "vocals.wav"
    sf.write(p, np.stack([x, x * 0.5], 1), SR)
    return p


def lies_loop(loops, name):
    return np.fromfile(loops / name / "loop.f32", "<f4").reshape(-1, 2)


def dbfs(x):
    return 20 * np.log10(np.abs(x).max())


def lauf(stamm, tmp_path, takes, name="v1", beats=8, worte=None, capsys=None, extra=()):
    argv = ["--quelle", str(stamm), "--loops", str(tmp_path / "loops"), "--name", name, "--beats", str(beats), "--dehner", "attrappe", *extra]
    for t in takes:
        argv += ["--take", t]
    if worte:
        argv += ["--worte", str(worte)]
    code = vox_loop.main(argv)
    z = capsys.readouterr().out.strip().splitlines()
    assert len(z) == 1
    return code, json.loads(z[0])


def worte_datei(tmp_path):
    f = tmp_path / "worte.json"
    f.write_text(json.dumps({"schema": 1, "art": "worte", "quelle": {"sha256": "ab" * 32},
        "woerter": [{"wort": "hold", "start": 2.1, "ende": 2.4, "p": 0.9, "zweifel": False},
                    {"wort": "me", "start": 2.5, "ende": 2.9, "p": 0.5, "zweifel": True},
                    {"wort": "far", "start": 5.0, "ende": 5.2, "p": 0.9, "zweifel": False},   # outside both takes
                    {"wort": "night", "start": 8.1, "ende": 8.4, "p": 0.99, "zweifel": False}]}))
    return f


def test_takes_auf_takt_1_und_3(stamm, tmp_path, capsys):
    code, r = lauf(stamm, tmp_path, ["1.9:3.1:1", "7.9:8.6:3"], beats=16, capsys=capsys)
    assert code == 0 and (r["loop"], r["beats"], r["takes"], r["ueberlappung"]) == ("v1", 16, 2, 0)
    y = lies_loop(tmp_path / "loops", "v1")
    assert len(y) == 16 * BEAT
    j = json.loads((tmp_path / "loops" / "v1" / "loop.json").read_text())
    assert (j["schema"], j["beats"], j["bpm"], j["frames"], j["datei"], j["quelle"]) == (1, 16, 128, 16 * BEAT, "loop.f32", "cypher")
    assert j["herkunft"]["art"] == "vox" and len(j["herkunft"]["quelle_sha256"]) == 64 and len(j["herkunft"]["takes"]) == 2
    t1, t2 = y[0:BAR], y[2 * BAR:3 * BAR]
    assert dbfs(t1) == pytest.approx(-3, abs=0.1) and dbfs(t2) == pytest.approx(-3, abs=0.1)
    # the take starts at its bar and nothing sounds between the takes
    assert np.abs(y[BAR:2 * BAR]).max() == 0 and np.abs(y[3 * BAR:]).max() == 0
    # right channel keeps its (halved) level relation
    assert np.abs(t1[:, 1]).max() / np.abs(t1[:, 0]).max() == pytest.approx(0.5, abs=0.01)


def test_zehn_ms_rampen_an_beiden_enden(stamm, tmp_path, capsys):
    lauf(stamm, tmp_path, ["2.0:3.0:1"], capsys=capsys)
    y = lies_loop(tmp_path / "loops", "v1")[:, 0]
    f = int(0.01 * SR)
    n = SR
    peak = 10 ** (-3 / 20)
    k = np.arange(f)
    assert y[0] == 0
    assert (np.abs(y[:f]) <= peak * k / (f - 1) + 1e-5).all()               # rising ramp bound over the first 10 ms
    assert (np.abs(y[n - f:n][::-1]) <= peak * k / (f - 1) + 1e-5).all()    # falling ramp bound over the last 10 ms, 0 at the last frame
    assert np.abs(y[f:n - f]).max() == pytest.approx(peak, abs=0.002)       # full level between the ramps
    assert np.abs(y[n:]).max() == 0


def test_worte_in_loop_frames(stamm, tmp_path, capsys):
    wf = worte_datei(tmp_path)
    code, r = lauf(stamm, tmp_path, ["1.9:3.1:1", "7.9:8.6:3"], worte=wf, beats=16, capsys=capsys)
    assert code == 0 and r["worte"] == 3
    d = json.loads((tmp_path / "loops" / "v1" / "worte.json").read_text())
    assert d["schema"] == 1 and d["art"] == "loop_worte" and d["quelle_sha256"] == "ab" * 32
    ist = {w["wort"]: w for w in d["woerter"]}
    assert set(ist) == {"hold", "me", "night"}
    assert abs(ist["hold"]["von"] - round((2.1 - 1.9) * SR)) <= 1
    assert abs(ist["hold"]["bis"] - round((2.4 - 1.9) * SR)) <= 1
    assert abs(ist["night"]["von"] - (round((8.1 - 7.9) * SR) + 2 * BAR)) <= 1
    assert ist["me"]["zweifel"] is True and ist["me"]["p"] == 0.5


def test_dehnen_verschiebt_die_wortframes(stamm, tmp_path, capsys):
    code, r = lauf(stamm, tmp_path, ["1.9:3.1:1:2.0"], worte=worte_datei(tmp_path), capsys=capsys)
    assert code == 0
    y = lies_loop(tmp_path / "loops", "v1")
    assert np.abs(y[:int(0.6 * SR) - 10]).max() > 0 and np.abs(y[int(0.62 * SR):]).max() == 0      # 1.2 s at factor 2 = 0.6 s
    hold = json.loads((tmp_path / "loops" / "v1" / "worte.json").read_text())["woerter"][0]
    assert abs(hold["von"] - round((2.1 - 1.9) / 2.0 * SR)) <= 1
    assert dbfs(y) == pytest.approx(-3, abs=0.1)


def test_take_ueber_das_loopende_wird_dort_mit_rampe_geschnitten(stamm, tmp_path, capsys):
    code, r = lauf(stamm, tmp_path, ["1.9:3.1:2"], beats=4, capsys=capsys)   # 4 beats = 1 bar: takt 2 does not exist
    assert code == 1 and r["grund"] == "take_ungueltig"
    # 8 beats, take starting in bar 2 with a take longer than the bar -> fits; make one that overruns: 3.0 s stem take at the last bar
    code, r = lauf(stamm, tmp_path, ["1.9:6.0:2"], name="v2", beats=8, capsys=capsys)
    assert code == 0
    y = lies_loop(tmp_path / "loops", "v2")
    assert len(y) == 8 * BEAT and abs(y[-1, 0]) <= 1e-3


def test_ueberlappung_wird_summiert_und_gemeldet(stamm, tmp_path, capsys):
    code, r = lauf(stamm, tmp_path, ["1.9:3.1:1", "7.9:8.6:1"], capsys=capsys)
    assert code == 0 and r["ueberlappung"] == int(0.7 * SR)


def test_vorhandener_name_wird_abgelehnt_und_bleibt_unberuehrt(stamm, tmp_path, capsys):
    lauf(stamm, tmp_path, ["1.9:3.1:1"], capsys=capsys)
    vorher = (tmp_path / "loops" / "v1" / "loop.f32").read_bytes()
    code, r = lauf(stamm, tmp_path, ["7.9:8.6:1"], capsys=capsys)
    assert code == 1 and r["grund"] == "loop_vorhanden"
    assert (tmp_path / "loops" / "v1" / "loop.f32").read_bytes() == vorher


def test_fehler_vor_dem_umbenennen_laesst_keinen_halben_ordner(stamm, tmp_path):
    def boese(tmp):
        assert (tmp / "loop.f32").exists() and (tmp / "worte.json").exists()
        raise RuntimeError("injected")
    code = vox_loop.main(["--quelle", str(stamm), "--loops", str(tmp_path / "loops"), "--name", "v1", "--beats", "8", "--take", "1.9:3.1:1",
                          "--dehner", "attrappe"], vor_umbenennen=boese)
    assert code == 1
    assert list((tmp_path / "loops").iterdir()) == []


@pytest.mark.parametrize("take", ["1:2", "a:b:1", "2:1:1", "1:2:0", "1:2:1:3", "1:2:1:0.4"])
def test_ungueltige_takes(stamm, tmp_path, capsys, take):
    code, r = lauf(stamm, tmp_path, [take], capsys=capsys)
    assert code == 1 and r["grund"] == "take_ungueltig"
    assert not (tmp_path / "loops").exists() or list((tmp_path / "loops").iterdir()) == []


def test_stille_take_name_und_beats(stamm, tmp_path, capsys):
    assert lauf(stamm, tmp_path, ["4:5:1"], capsys=capsys)[1]["grund"] == "take_ungueltig"
    assert lauf(stamm, tmp_path, ["1.9:3.1:1"], name="Gross", capsys=capsys)[1]["grund"] == "argument_ungueltig"
    assert lauf(stamm, tmp_path, ["1.9:3.1:1"], beats=6, capsys=capsys)[1]["grund"] == "argument_ungueltig"
    assert lauf(stamm, tmp_path, [], capsys=capsys)[1]["grund"] == "take_ungueltig"


def test_cli_prozess(stamm, tmp_path):
    p = subprocess.run([sys.executable, "-m", "werkstatt.vox_loop", "--quelle", str(stamm), "--loops", str(tmp_path / "l"), "--name", "cli",
                        "--beats", "4", "--take", "1.9:2.5:1", "--dehner", "attrappe"], cwd=HIER, capture_output=True, text=True)
    assert p.returncode == 0, p.stderr
    assert json.loads(p.stdout)["status"] == "ok" and len(p.stdout.strip().splitlines()) == 1


@pytest.mark.skipif(shutil.which("rubberband") is None, reason="rubberband is not installed")
def test_echtes_rubberband_dehnt_die_laenge(stamm, tmp_path, capsys):
    code, r = vox_loop.main(["--quelle", str(stamm), "--loops", str(tmp_path / "l"), "--name", "rb", "--beats", "4", "--take", "1.9:3.1:1:1.5"]), None
    assert code == 0
    capsys.readouterr()
    y = np.fromfile(tmp_path / "l" / "rb" / "loop.f32", "<f4").reshape(-1, 2)
    nz = np.nonzero(np.abs(y[:, 0]) > 1e-4)[0]
    assert nz[-1] / SR == pytest.approx(1.2 / 1.5, abs=0.08)


def test_wort_ohne_laenge_wird_ein_frame_lang(stamm, tmp_path, capsys):
    """A zero-length word (whisper emits them) must not give bis == von: the loop reader refuses such a file."""
    f = tmp_path / "worte0.json"
    f.write_text(json.dumps({"schema": 1, "art": "worte", "quelle": {"sha256": "cd" * 32},
        "woerter": [{"wort": "um", "start": 2.1, "ende": 2.1, "p": 0.9, "zweifel": False},
                    {"wort": "end", "start": 2.9999, "ende": 3.2, "p": 0.9, "zweifel": False}]}))
    code, r = lauf(stamm, tmp_path, ["1.9:3.1:1"], worte=f, beats=16, capsys=capsys)
    assert code == 0
    d = json.loads((tmp_path / "loops" / "v1" / "worte.json").read_text())
    assert all(w["bis"] > w["von"] for w in d["woerter"]), d["woerter"]
    um = next(w for w in d["woerter"] if w["wort"] == "um")
    assert um["bis"] == um["von"] + 1
