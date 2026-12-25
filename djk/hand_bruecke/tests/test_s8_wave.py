# The waveform bands of the S8 screens against a plain column by column drawing of the same data, so that the fast drawing keeps the
# picture. No device, no network.
import sys
import time
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

np = pytest.importorskip("numpy")
pytest.importorskip("PIL")

import s8_display as s8_anzeige  # noqa: E402

BACK = (8, 9, 12)


def wave():
    w = s8_anzeige.Welle.__new__(s8_anzeige.Welle)
    rng = np.random.default_rng(7)
    w.hop, w.fpb, w.s0, w.eins = 480, 22857.0, 1500.0, 0
    w.d = rng.integers(0, 256, size=(2600, 4), dtype=np.uint8)
    w.gain = np.array([1.0, 1.3, 0.8, 1.6])
    w.frames = float(len(w.d) * w.hop)
    w.ueber_spitze = rng.random(400)
    w.ueber_farbe = rng.random((400, 3)) * 255
    return w


def colour(means, gain):
    t, m, h = (means * gain).clip(0, 255)
    return (min(255, 0.35 * t + 0.9 * m), min(255, 0.55 * m + 0.9 * h), min(255, 0.95 * t + 0.4 * h))


@pytest.mark.parametrize("head, beats", [(0.0, 32), (20.3, 8), (33.0, 64), (60.0, 16)])
def test_the_band_is_the_one_drawn_column_by_column(head, beats):
    w, width, height = wave(), 400, 62
    img = w.band(head, {}, (10, 20, 30), width, height, beats)
    window = beats * w.fpb
    step = window / width
    left = w.frame(head) - window / 2
    expected = np.zeros_like(img)
    expected[:] = BACK
    for x in range(width):
        a = int(np.floor((left + x * step) / w.hop))
        b = max(a + 1, int(np.floor((left + (x + 1) * step) / w.hop)))
        if a < 0 or a >= len(w.d):
            continue
        block = w.d[a:min(b, len(w.d))]
        half = int(block[:, 0].max() / 255.0 * (height // 2 - 2))
        if half:
            expected[height // 2 - half:height // 2 + half, x] = colour(block[:, 1:].mean(axis=0), w.gain[1:])
    lines = {int(round((w.s0 + k * w.fpb - left) / step)) for k in range(-100, 200)} | {width // 2 - 1, width // 2}
    plain = [x for x in range(width) if x not in lines]
    assert len(plain) > width - 80
    assert np.array_equal(img[1:-1, plain], expected[1:-1, plain])


@pytest.mark.parametrize("head", [0.0, 25.0, 54.0])
def test_the_overview_is_the_one_drawn_column_by_column(head):
    w, width, height = wave(), 400, 26
    img = w.ueber(head, {}, None, width, height)
    pos = int(min(width - 1, max(0, w.frame(head) / w.frames * width)))
    expected = np.zeros_like(img)
    expected[:] = BACK
    for x in range(width):
        high = int(w.ueber_spitze[x] * (height // 2 - 1))
        if high:
            expected[height // 2 - high:height // 2 + high + 1, x] = w.ueber_farbe[x] * (1.0 if x < pos else 0.45)
    plain = [x for x in range(width) if x not in (pos - 1, pos)]
    assert np.array_equal(img[1:-1, plain], expected[1:-1, plain])


def test_a_waveform_that_failed_to_load_is_asked_for_again(monkeypatch):
    asked = []

    def load(*key):
        asked.append(key)
        if len(asked) == 1:
            raise OSError("timed out")
        return "wave"

    monkeypatch.setattr(s8_anzeige, "Welle", load)
    monkeypatch.setattr(s8_anzeige, "WAVE_RETRY_S", 0.01, raising=False)
    stand = s8_anzeige.Stand.__new__(s8_anzeige.Stand)
    stand.wellen, stand.log = {}, lambda *a: None
    fields = {"material_id": "m", "basis_bpm": 126, "fassung": 1}
    end = time.monotonic() + 3
    while stand.welle(fields) != "wave" and time.monotonic() < end:
        time.sleep(0.01)
    assert stand.welle(fields) == "wave" and len(asked) == 2
