"""The chord detector (djk/inhalt/akkorde.py): parity with the bench winner `nnls_vorlagen7` of messungen/M22-inhalt/m22_akkorde.py on a
synthetic clip and (when the bench audio exists) on the first 30 s of r0001, the template table, an obvious progression, and the usage errors.
Needs numpy, scipy and Essentia (the workshop venv and the key environment have them); skipped without."""
import importlib.util
import json
import os
import sys
from pathlib import Path

import pytest

np = pytest.importorskip("numpy")
pytest.importorskip("scipy")
pytest.importorskip("essentia")

from inhalt import akkorde as A  # noqa: E402

REPO = Path(__file__).resolve().parents[3]
BANK = REPO / "messungen/M22-inhalt/m22_akkorde.py"
R0001 = Path(os.environ.get("CYPHERDJ_M22_DATEN", "/nonexistent")) / "gerendert" / "r0001.flac"   # bench truth set (M22 part 2), outside the repo
SR = 44100


def _bank():
    if not BANK.is_file():
        pytest.skip("bench file missing")
    sys.path.insert(0, str(BANK.parent))
    try:
        spec = importlib.util.spec_from_file_location("m22_akkorde_bank", BANK)
        m = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(m)
    finally:
        sys.path.remove(str(BANK.parent))
    return m


def _klang(noten, dauer, sr=SR):
    t = np.arange(int(dauer * sr)) / sr
    x = np.zeros_like(t)
    for f in noten:
        for h in range(1, 6):
            x += 0.6 ** (h - 1) * np.sin(2 * np.pi * f * h * t)
    return x


def _clip(akkorde, beat_s=0.5, schlaege_je=4):
    """A progression: each chord is a list of frequencies lasting `schlaege_je` beats; returns (x44, beats)."""
    teile = [_klang(f, beat_s * schlaege_je) for f in akkorde]
    x = np.concatenate(teile).astype(np.float32) * 0.1
    n = len(akkorde) * schlaege_je
    return x, [i * beat_s for i in range(n)]


def hz(midi):
    return 440.0 * 2 ** ((midi - 69) / 12)


C = [hz(48), hz(60), hz(64), hz(67)]          # C major, root in the bass
AM = [hz(45), hz(57), hz(60), hz(64)]         # A minor
G7 = [hz(43), hz(55), hz(59), hz(62), hz(65)]
F = [hz(41), hz(53), hz(57), hz(60)]


def test_template_table_is_the_five_qualities_and_sixty_templates():
    namen, M, info = A.vorlagen(A.QUAL7)
    assert len(namen) == 60 and M.shape == (60, 12)
    assert set(q for _, q in info) == {"maj", "min", "7", "maj7", "min7"}
    assert A.QUAL7 == {"maj": (0, 4, 7), "min": (0, 3, 7), "7": (0, 4, 7, 10), "maj7": (0, 4, 7, 11), "min7": (0, 3, 7, 10)}
    assert (A.GAMMA, A.P_BLEIB, A.WOERTERBUCH_S, A.N_SCHWELLE) == (8.0, 0.2, 0.7, 0.05)


def test_obvious_progression_is_found_with_bass_and_confidence():
    x, beats = _clip([C, AM, F, G7])
    seg = A.erkenne(x, beats, 0.0)
    assert [z["label"] for z in seg] == ["C:maj", "A:min", "F:maj", "G:7"]
    assert [z["bass"] for z in seg] == ["C", "A", "F", "G"]
    assert seg[0]["s"] == 0.0 and seg[-1]["e"] == pytest.approx(len(x) / SR)
    assert all(a["e"] == b["s"] for a, b in zip(seg, seg[1:]))
    assert all(set(z) == {"s", "e", "label", "bass", "konf"} and z["konf"] > 0.0 for z in seg)


def test_own_tuning_estimate_when_cent_is_none():
    x, beats = _clip([C, AM, F, G7])
    assert [z["label"] for z in A.erkenne(x, beats, None)] == ["C:maj", "A:min", "F:maj", "G:7"]


def test_silence_is_one_n_segment():
    seg = A.erkenne(np.zeros(SR * 4, dtype=np.float32), [i * 0.5 for i in range(8)], None)
    assert [(z["label"], z["bass"], z["konf"]) for z in seg] == [("N", None, 0.0)]


def test_fewer_than_two_beats_is_a_value_error():
    x, _ = _clip([C])
    with pytest.raises(ValueError):
        A.erkenne(x, [0.5], 0.0)


def _gleich(a, b):
    assert [z["label"] for z in a] == [z["label"] for z in b]
    assert [(z["s"], z["e"]) for z in a] == [(z["s"], z["e"]) for z in b]
    assert [z["bass"] for z in a] == [z["bass"] for z in b]
    assert [z["konf"] for z in a] == [z["konf"] for z in b]


def test_parity_with_the_bench_on_a_synthetic_clip():
    bank = _bank()
    x, beats = _clip([C, AM, F, G7, C, F, G7, AM])
    for cent in (0.0, 15.0, None):
        _gleich(A.erkenne(x, beats, cent), bank.erkenne("nnls_vorlagen7", x, SR, beats, cent))


@pytest.mark.skipif(not R0001.is_file(), reason="bench audio missing")
def test_parity_with_the_bench_on_the_first_30_s_of_r0001():
    bank = _bank()
    x = bank.lade(R0001)[: 30 * SR]
    wahr = json.loads(R0001.with_suffix(".json").read_text())
    beats = [b for b in wahr["beats_s"] if b < 30.0]
    cent = float(wahr["stimmung_cent"])
    ich, bench = A.erkenne(x, beats, cent), bank.erkenne("nnls_vorlagen7", x, SR, beats, cent)
    assert len(ich) >= 4
    _gleich(ich, bench)
