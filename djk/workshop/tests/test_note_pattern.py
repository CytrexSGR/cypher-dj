"""The notes of a generated loop with known chords, on the grid (werkstatt.note_pattern with the weights of the repository), and the float16
weight file."""
import json

import numpy as np
import pytest

torch = pytest.importorskip("torch")

from werkstatt import note_pattern as npat                   # noqa: E402
from werkstatt import note_poly as np_                       # noqa: E402

SR = 48000
CHORDS = ((60, 64, 67), (57, 60, 64))                        # C major, A minor, one bar each at 120 BPM


def loop():
    """Two bars: on every beat the chord of the bar, soft electric piano like tones."""
    x = np.zeros(4 * SR, np.float32)
    t = np.arange(int(0.4 * SR)) / SR
    env = np.minimum(1, t / 0.004) * np.exp(-t * 3) * np.minimum(1, (t[-1] - t) / 0.02)
    for beat in range(8):
        for midi in CHORDS[beat // 4]:
            f = 440 * 2 ** ((midi - 69) / 12)
            tone = sum(a * np.sin(2 * np.pi * f * h * t) for h, a in ((1, 1.0), (2, 0.3), (3, 0.15)))
            x[beat * SR // 2:][:len(t)] += (0.12 * env * tone).astype(np.float32)
    return x


def test_the_chords_of_a_generated_loop_come_back(tmp_path, capsys):
    source = tmp_path / "loop.f32"
    np.repeat(loop()[:, None], 2, axis=1).astype("<f4").tofile(source)
    assert npat.main(["--source", str(source), "--bpm", "120", "--source-bars", "2", "--cyclic", "--device", "cpu"]) == 0
    out = json.loads(capsys.readouterr().out.strip().splitlines()[-1])
    found = {(n["step"], n["midi"]) for n in out["notes"]}
    truth = {(beat * 4, m) for beat in range(8) for m in CHORDS[beat // 4]}
    hit = len(found & truth)
    assert out["bars"] == 2 and hit / len(truth) >= 0.8 and hit / len(found) >= 0.8, out["notes"]
    assert all(30 <= n["vel"] <= 120 and 1 <= n["len"] and n["step"] + n["len"] <= 32 for n in out["notes"])


def test_the_pattern_is_the_first_bars_and_a_note_ends_where_its_pitch_starts_again():
    found = [{"t": 0.0, "dur": 5.0, "midi": 60, "db": 0.0}, {"t": 0.51, "dur": 0.1, "midi": 60, "db": -10.0},
             {"t": 2.0, "dur": 0.2, "midi": 62, "db": -90.0}, {"t": 3.99, "dur": 0.1, "midi": 64, "db": 0.0}]
    bars, notes = npat.quantise(found, 120, 2, 1)
    assert bars == 1 and notes == [{"step": 0, "len": 4, "midi": 60, "vel": 120}, {"step": 0, "len": 1, "midi": 64, "vel": 120},
                                   {"step": 4, "len": 1, "midi": 60, "vel": 95}], "a note just before the loop end is the one of the start"
    bars, notes = npat.quantise(found, 120, 2, 4)
    assert bars == 2 and (0, 64) in {(n["step"], n["midi"]) for n in notes}, notes
    assert next(n for n in notes if n["midi"] == 62)["vel"] == 30


def test_silence_has_no_notes():
    assert npat.analyse(np.zeros(SR * 2, np.float32), 120, 1, 2, device="cpu") == {"bars": 1, "notes": []}


def test_the_float16_file_loads_into_the_same_network(tmp_path):
    net = np_.Net(width=8).eval()
    path = tmp_path / "w.npz"
    np_.save_npz(path, 8, net.state_dict(), {"onset_at": 0.4, "hold_at": 0.5})
    again, th = np_.load(str(path))
    assert th == {"onset_at": 0.4, "hold_at": 0.5}
    for k, v in net.state_dict().items():
        assert torch.allclose(v, again.state_dict()[k], atol=1e-2), k
