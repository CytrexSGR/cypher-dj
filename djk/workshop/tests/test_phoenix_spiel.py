"""Reference renderer of the Phoenix block and the fixtures of the Rust side."""
import math

import numpy as np
import pytest

from werkstatt.phoenix import fileformat, spiel
from werkstatt.phoenix.cli import main as cli_main

SR = 48000


def one_partial(freq=1000.0, amp=0.3, frames=40, f0_ref=500.0, partials=1):
    f = np.full((frames, partials), freq)
    a = np.full((frames, partials), amp)
    edges = np.array([0, 1000, 24000], dtype=np.float32)
    return fileformat.PartialFile(SR, 512, 2048, f, a, np.zeros((frames, 2)), edges, f0_ref=f0_ref, f0_quelle=3)


def peak_hz(y, lo=0, hi=None):
    w = np.hanning(len(y))
    s = np.abs(np.fft.rfft(y * w, 8 * len(y)))
    k = int(np.argmax(s))
    return k * SR / (8 * len(y))


def test_unity_ratio_and_octave_up():
    pf = one_partial()
    y = spiel.render(pf, [(500.0, 0, None)], tempo=0.0, n=SR // 2)
    assert abs(peak_hz(y[2000:]) - 1000.0) < 2.0
    assert np.abs(y).max() == pytest.approx(0.3, abs=0.01)
    y2 = spiel.render(pf, [(1000.0, 0, None)], tempo=0.0, n=SR // 2)      # key at 2x f0_ref
    assert abs(peak_hz(y2[2000:]) - 2000.0) < 2.0


def test_unpitched_file_ignores_the_key_and_grund_overrides():
    pf = one_partial(f0_ref=0.0)
    y = spiel.render(pf, [(777.0, 0, None)], tempo=0.0, n=SR // 2)
    assert abs(peak_hz(y[2000:]) - 1000.0) < 2.0
    y = spiel.render(pf, [(1000.0, 0, None)], tempo=0.0, grund=250.0, n=SR // 2)
    assert abs(peak_hz(y[2000:]) - 4000.0) < 2.0


def test_tempo_zero_is_stationary_in_level():
    rng = np.random.default_rng(1)
    frames, P = 60, 6
    f = rng.uniform(200, 3000, (frames, P))
    a = rng.uniform(0.02, 0.1, (frames, P))
    pf = fileformat.PartialFile(SR, 512, 2048, f, a, np.zeros((frames, 2)), np.array([0, 1000, 24000]), f0_ref=0.0, f0_quelle=0)
    y = spiel.render(pf, [(100.0, 0, None)], pos=0.4, tempo=0.0, n=SR)
    rms = [np.sqrt(np.mean(y[i:i + 4800] ** 2)) for i in range(4800, SR - 4800, 4800)]
    assert max(rms) / min(rms) < 1.2


def test_pos_scan_changes_the_partial_when_frozen():
    frames = 50
    f = np.zeros((frames, 1)); f[:, 0] = np.linspace(500, 2000, frames)
    pf = fileformat.PartialFile(SR, 512, 2048, f, np.full((frames, 1), 0.2), np.zeros((frames, 2)), np.array([0, 1000, 24000]),
                                f0_ref=0.0, f0_quelle=0)
    n = SR // 2
    y = spiel.render(pf, [(1.0, 0, None)], pos=np.linspace(0, 1, n), tempo=0.0, n=n)
    assert peak_hz(y[:4000]) < 800 and peak_hz(y[-4000:]) > 1700


def test_loop_wraps_and_hold_stays():
    frames = 8
    f = np.zeros((frames, 1)); f[:, 0] = np.linspace(500, 1500, frames)
    pf = fileformat.PartialFile(SR, 512, 2048, f, np.full((frames, 1), 0.2), np.zeros((frames, 2)), np.array([0, 1000, 24000]),
                                f0_ref=0.0, f0_quelle=0)
    n = SR // 2                                     # 8 frames last 4096 samples, the render runs far beyond
    hold = spiel.render(pf, [(1.0, 0, None)], tempo=1.0, schleife=0, n=n)
    assert abs(peak_hz(hold[-4000:]) - 1500.0) < 5.0
    loop = spiel.render(pf, [(1.0, 0, None)], tempo=1.0, schleife=1, n=n)
    assert not np.allclose(loop[-4000:], hold[-4000:])


def test_slot_above_nyquist_rule_is_silent():
    pf = one_partial(freq=12000.0)
    y = spiel.render(pf, [(1000.0, 0, None)], tempo=0.0, n=SR // 4)         # ratio 2 -> 24000 >= 21600
    assert np.abs(y).max() == 0.0
    y = spiel.render(pf, [(500.0, 0, None)], tempo=0.0, n=SR // 4)          # 12000 plays
    assert np.abs(y).max() > 0.1


def test_level_bound_holds_with_tilt_plus_one_on_a_flat_spectrum():
    P = 32
    f = np.tile(np.linspace(300, 9000, P), (20, 1))
    pf = fileformat.PartialFile(SR, 512, 2048, f, np.full((20, P), 0.02), np.zeros((20, 2)), np.array([0, 1000, 24000]),
                                f0_ref=0.0, f0_quelle=0)
    bound = spiel.summe_max(pf)
    assert bound == pytest.approx(0.64)
    for kipp in (1.0, -1.0, 0.0):
        y = spiel.render(pf, [(1.0, 0, None)], tempo=0.0, kipp=kipp, n=SR // 2)
        assert np.abs(y).max() <= bound + 1e-9
    # without the bound TILT +1 would exceed it: the sum of gains at kipp 1 is far above 1
    g = (f[0] / 1000.0) ** 1.5
    assert (0.02 * g).sum() > bound


def _amp_at(y, hz):
    t = np.arange(len(y)) / SR
    return 2 * abs((y * np.exp(-2j * np.pi * hz * t)).mean())


def test_tilt_moves_the_balance_at_the_same_energy():
    """Two partials, 1 kHz and 4 kHz, 0.05 each: TILT +-1 is a factor 8 between them (the formula), and a common gain keeps the energy."""
    f = np.tile([1000.0, 4000.0], (6, 1))
    pf = fileformat.PartialFile(SR, 512, 2048, f, np.full((6, 2), 0.05), np.zeros((6, 2)), np.array([0, 1000, 24000]), f0_ref=0.0, f0_quelle=0)
    g = math.sqrt(2 / 65)
    for kipp, tief, hoch in ((1.0, 0.05 * g, 0.4 * g), (-1.0, 0.4 * g, 0.05 * g), (0.0, 0.05, 0.05)):
        y = spiel.render(pf, [(1.0, 0, None)], tempo=0.0, kipp=kipp, n=SR // 5)[SR // 10:]
        assert _amp_at(y, 1000.0) == pytest.approx(tief, abs=1e-3) and _amp_at(y, 4000.0) == pytest.approx(hoch, abs=1e-3), kipp
    one = fileformat.PartialFile(SR, 512, 2048, np.full((6, 1), 4000.0), np.full((6, 1), 0.1), np.zeros((6, 2)), np.array([0, 1000, 24000]), f0_ref=0.0, f0_quelle=0)
    for kipp in (-1.0, 1.0):                     # a lone partial has no balance: it keeps its level
        assert _amp_at(spiel.render(one, [(1.0, 0, None)], tempo=0.0, kipp=kipp, n=SR // 5)[SR // 10:], 4000.0) == pytest.approx(0.1, abs=1e-3)


def test_idle_after_release_and_before_note():
    pf = one_partial()
    y = spiel.render(pf, [(500.0, 4800, 9600)], tempo=0.0, n=SR, ausklang=100.0)
    assert np.abs(y[:4800]).max() == 0.0 and np.abs(y[4800:9600]).max() > 0.1
    assert np.abs(y[9600 + 4800 + 32:]).max() == 0.0


def test_fixture_command_writes_five_files(tmp_path):
    assert cli_main(["fixture", str(tmp_path)]) == 0
    names = sorted(p.name for p in tmp_path.iterdir())
    assert names == sorted([spiel.FIXTURE_DATEI, *spiel.FIXTURE_RENDERS])
    pf = fileformat.read(tmp_path / spiel.FIXTURE_DATEI)
    assert pf.partials == 8 and pf.f0_ref == 220.0 and pf.f0_quelle == 3
    assert (pf.amp[:, :4] > 0).all() and (pf.amp[:, 4:7] == 0).any() and (pf.amp[:, 4:7] > 0).any()
    for name in spiel.FIXTURE_RENDERS:
        y = np.frombuffer((tmp_path / name).read_bytes(), dtype="<f4")
        assert y.size == spiel.FIXTURE_N and np.isfinite(y).all() and np.abs(y).max() > 0.05
        room = spiel.KIPP_RAUM if name == "phx-kipp.f32" else 1.0   # with TILT the bound is widened
        assert np.abs(y).max() <= spiel.summe_max(pf) * room + 1e-6
    assert fileformat.to_bytes(pf) == (tmp_path / spiel.FIXTURE_DATEI).read_bytes()


# --- MORPH and SPREAD ---------------------------------------------------------------------------------------

def sine_file(freq, amp=0.2, f0_ref=500.0, frames=40):
    return one_partial(freq=freq, amp=amp, frames=frames, f0_ref=f0_ref)


def test_morph_zero_is_a_and_one_is_b_exactly():
    a = sine_file(1000.0)
    b = sine_file(2000.0, amp=0.1, frames=25)
    n = SR // 4
    solo_a = spiel.render(a, [(500.0, 0, None)], tempo=1.0, n=n)
    solo_b = spiel.render(b, [(500.0, 0, None)], tempo=1.0, n=n)
    assert np.array_equal(spiel.render(a, [(500.0, 0, None)], tempo=1.0, n=n, pf_b=b, morph=0.0), solo_a)
    assert np.array_equal(spiel.render(a, [(500.0, 0, None)], tempo=1.0, n=n, pf_b=b, morph=1.0), solo_b)


def test_morph_half_of_1k_and_2k_at_equal_f0_ref_is_1414_hz():
    a, b = sine_file(1000.0), sine_file(2000.0)
    y = spiel.render(a, [(500.0, 0, None)], tempo=0.0, n=SR // 2, pf_b=b, morph=0.5)
    assert abs(peak_hz(y[2000:]) - 1414.2) < 3.0
    assert np.abs(y).max() == pytest.approx(0.2, abs=0.01)        # amp mixes linearly: 0.5 * 0.2 + 0.5 * 0.2


def test_morph_pairs_in_the_ratio_of_each_files_own_fundamental():
    a = sine_file(1000.0, f0_ref=500.0)
    b = sine_file(1500.0, f0_ref=250.0)           # at key 500: B is 1500 * 2 = 3000
    y = spiel.render(a, [(500.0, 0, None)], tempo=0.0, n=SR // 2, pf_b=b, morph=0.5)
    assert abs(peak_hz(y[2000:]) - np.sqrt(1000.0 * 3000.0)) < 4.0


def test_morph_slot_alive_on_one_side_only_fades_in_place():
    frames = 20
    f = np.zeros((frames, 2)); f[:, 0] = 1000.0; f[:, 1] = 3000.0
    amp_a = np.zeros((frames, 2)); amp_a[:, 0] = 0.1; amp_a[:, 1] = 0.1
    amp_b = np.zeros((frames, 2)); amp_b[:, 0] = 0.1                # slot 1 is silent in B
    edges = np.array([0, 1000, 24000], dtype=np.float32)
    a = fileformat.PartialFile(SR, 512, 2048, f, amp_a, np.zeros((frames, 2)), edges, f0_ref=0.0, f0_quelle=0)
    b = fileformat.PartialFile(SR, 512, 2048, f, amp_b, np.zeros((frames, 2)), edges, f0_ref=0.0, f0_quelle=0)
    y = spiel.render(a, [(1.0, 0, None)], tempo=0.0, n=SR // 2, pf_b=b, morph=0.25)
    s = np.abs(np.fft.rfft(y[2000:] * np.hanning(y.size - 2000), 8 * (y.size - 2000)))
    hz = lambda x: int(round(x * 8 * (y.size - 2000) / SR))
    p1, p3 = s[hz(1000) - 3:hz(1000) + 4].max(), s[hz(3000) - 3:hz(3000) + 4].max()
    assert p3 / p1 == pytest.approx(0.75, rel=0.05)                 # the 3 kHz slot stays at 3 kHz, amp 0.75 of A


def test_morph_keeps_the_level_bound_as_the_mix_of_both_bounds():
    P = 32
    f = np.tile(np.linspace(300, 9000, P), (20, 1))
    edges = np.array([0, 1000, 24000])
    a = fileformat.PartialFile(SR, 512, 2048, f, np.full((20, P), 0.02), np.zeros((20, 2)), edges, f0_ref=0.0, f0_quelle=0)
    b = fileformat.PartialFile(SR, 512, 2048, f * 1.3, np.full((20, P), 0.005), np.zeros((20, 2)), edges, f0_ref=0.0, f0_quelle=0)
    for m in (0.3, 0.5, 0.9):
        bound = (1 - m) * spiel.summe_max(a) + m * spiel.summe_max(b)
        for kipp in (1.0, 0.0):
            y = spiel.render(a, [(1.0, 0, None)], tempo=0.0, kipp=kipp, n=SR // 2, pf_b=b, morph=m)
            assert np.abs(y).max() <= bound + 1e-9


def test_spread_zero_leaves_frequencies_and_one_squares_the_harmonic_ratio():
    f = np.tile(np.array([100.0, 200.0, 300.0]), (30, 1))
    pf = fileformat.PartialFile(SR, 512, 2048, f, np.full((30, 3), 0.1), np.zeros((30, 2)), np.array([0, 1000, 24000]),
                                f0_ref=100.0, f0_quelle=3)
    n = SR // 2
    y0 = spiel.render(pf, [(100.0, 0, None)], tempo=0.0, n=n)
    assert np.array_equal(spiel.render(pf, [(100.0, 0, None)], tempo=0.0, n=n, spreiz=0.0), y0)
    y1 = spiel.render(pf, [(100.0, 0, None)], tempo=0.0, n=n, spreiz=1.0)           # 100, 200 * 2 = 400, 300 * 3 = 900
    s = np.abs(np.fft.rfft(y1[4000:] * np.hanning(n - 4000), 8 * (n - 4000)))
    k = lambda x: int(round(x * 8 * (n - 4000) / SR))
    for want, other in ((900, 300), (400, 200)):
        assert s[k(want) - 3:k(want) + 4].max() > 20 * s[k(other) - 3:k(other) + 4].max()
    ym = spiel.render(pf, [(100.0, 0, None)], tempo=0.0, n=n, spreiz=-1.0)          # exponent 0.5: 200 -> 141.4, 300 -> 173.2
    sm = np.abs(np.fft.rfft(ym[4000:] * np.hanning(n - 4000), 8 * (n - 4000)))
    assert sm[k(173.2) - 3:k(173.2) + 4].max() > 20 * sm[k(300) - 3:k(300) + 4].max()


def test_spread_pushes_slots_past_045_sr_into_silence_and_unpitched_uses_slot_zero():
    f = np.tile(np.array([100.0, 3000.0]), (30, 1))
    pf = fileformat.PartialFile(SR, 512, 2048, f, np.full((30, 2), 0.1), np.zeros((30, 2)), np.array([0, 1000, 24000]),
                                f0_ref=100.0, f0_quelle=3)
    y = spiel.render(pf, [(100.0, 0, None)], tempo=0.0, n=SR // 4, spreiz=1.0)      # 3000 -> 100 * 30^2 = 90000: silent
    assert np.abs(y[2000:]).max() == pytest.approx(0.1, abs=0.01) and abs(peak_hz(y[2000:]) - 100.0) < 3.0
    pf0 = fileformat.PartialFile(SR, 512, 2048, np.tile(np.array([500.0, 1000.0]), (30, 1)), np.full((30, 2), 0.1),
                                 np.zeros((30, 2)), np.array([0, 1000, 24000]), f0_ref=0.0, f0_quelle=0)
    y = spiel.render(pf0, [(1.0, 0, None)], tempo=0.0, n=SR // 2, spreiz=1.0)       # centre 500: 1000 -> 2000
    s = np.abs(np.fft.rfft(y[4000:] * np.hanning(y.size - 4000), 8 * (y.size - 4000)))
    k = lambda x: int(round(x * 8 * (y.size - 4000) / SR))
    assert s[k(2000) - 3:k(2000) + 4].max() > 20 * s[k(1000) - 3:k(1000) + 4].max()
    assert s[k(500) - 3:k(500) + 4].max() > 20 * s[k(1000) - 3:k(1000) + 4].max()
