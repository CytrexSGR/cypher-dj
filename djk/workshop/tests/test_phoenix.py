"""Phoenix analyser acceptance tests (archivist section 4.6, adapted). All fixtures are synthesised here."""
import io
import json

import numpy as np
import pytest

from werkstatt.phoenix import Params, analyse, fileformat, metrics, morph, reduce, resynth
from werkstatt.phoenix import analysis
from werkstatt.phoenix.cli import main as cli_main

SR = 48000


def saw(f0, dur=1.5, amp=0.3):
    t = np.arange(int(SR * dur)) / SR
    return amp * sum(np.sin(2 * np.pi * f0 * k * t) / k for k in range(1, int(SR * 0.48 / f0)))


def sine(f, dur=1.0, amp=0.5):
    return amp * np.sin(2 * np.pi * f * np.arange(int(SR * dur)) / SR + 0.7)


def test_peak_interpolation_error_on_known_sines():
    df, da = analysis.sine_peak_error(n=60)
    print(f"peak error: {df:.4f} bins, {da:.4f} dB")
    assert df < 0.01 and da < 0.1       # half a bin without interpolation


def test_sine_is_one_partial_with_right_frequency_and_amplitude():
    pf = analyse(sine(1234.5), Params(keep=8))
    mid = slice(5, -5)
    assert pf.partials == 1
    assert np.allclose(pf.freq[mid, 0], 1234.5, atol=0.2)
    assert np.allclose(pf.amp[mid, 0], 0.5, atol=0.01)


@pytest.mark.parametrize("harmonic", [False, True])
def test_resynthesis_of_sine_and_saw_is_below_minus_20_db(harmonic):
    for x in (sine(440.0, 1.5), saw(220.0)):
        pf = analyse(x, Params(keep=128, keep_phase=True, harmonic=harmonic, f0_min=100))
        d = metrics.spectral_difference_db(x, resynth(pf, len(x)))
        print(f"harmonic={harmonic}: {d:.1f} dB")
        assert d < -20.0


def test_harmonic_mode_finds_f0_and_harmonic_slots():
    pf = analyse(saw(220.0), Params(keep=128, harmonic=True))
    assert pf.harmonic and abs(pf.f0_median() - 220.0) < 0.5
    mid = pf.freq[10, :20]
    assert np.allclose(mid, 220.0 * np.arange(1, 21), rtol=2e-3)


def test_residual_models_noise_level():
    rng = np.random.default_rng(3)
    x = 0.1 * rng.standard_normal(SR * 2)
    pf = analyse(x, Params(keep=8))
    assert np.allclose(pf.resid[10:-10].mean(axis=0), 0.1, rtol=0.15)
    y = resynth(pf, len(x))
    assert abs(metrics.rms_db(y) - metrics.rms_db(x)) < 1.0


def test_reduction_512_to_128_changes_level_less_than_1_db():
    # 512 harmonics, 1/k spectrum, built directly in the data domain
    frames, P = 40, 512
    f = (np.arange(1, P + 1) * 45.0)[None, :].repeat(frames, 0)
    a = (0.3 / np.arange(1, P + 1))[None, :].repeat(frames, 0)
    edges = analysis.band_edges(SR, 8)
    pf = fileformat.PartialFile(SR, 512, 2048, f, a, np.zeros((frames, 8)), edges)
    r = reduce(pf, 128)
    assert r.partials == 128
    ch = analysis.partial_level_db(r) - analysis.partial_level_db(pf)
    print(f"512 -> 128 (data): {ch:.3f} dB")
    assert abs(ch) < 1.0


def test_reduction_after_real_analysis_of_dense_saw():
    x = saw(50.0, 1.0)
    full = analyse(x, Params(keep=100000, fft_size=8192, hop=1024))
    assert full.partials >= 300
    red = reduce(full, 128)
    ch = analysis.partial_level_db(red) - analysis.partial_level_db(full)
    print(f"{full.partials} -> 128 (analysed): {ch:.3f} dB")
    assert abs(ch) < 1.0


def test_file_roundtrip_header_and_frame_reader(tmp_path):
    pf = analyse(saw(220.0, 0.6), Params(keep=40, harmonic=True, keep_phase=True))
    p = tmp_path / "x.phx"
    n = fileformat.write(pf, p)
    b = p.read_bytes()
    assert len(b) == n and b[:4] == b"PHXP"
    back = fileformat.read(p)
    for k in ("freq", "amp", "phase", "resid", "f0", "band_edges"):
        assert np.array_equal(getattr(pf, k), getattr(back, k))
    with open(p, "rb") as fh:
        r = fileformat.FrameReader(fh)
        assert r.h.frames == pf.frames and r.h.frame_bytes % 16 == 0 and r.h.data_offset % 16 == 0
        buf_id = id(r.buf)
        for i in (0, 7, pf.frames - 1):
            r.read_frame(i)
            assert np.array_equal(r.freq, pf.freq[i]) and np.array_equal(r.amp, pf.amp[i])
            assert np.array_equal(r.resid, pf.resid[i]) and r.f0[0] == pf.f0[i]
        assert id(r.buf) == buf_id
    with pytest.raises(ValueError):
        fileformat.from_bytes(b[:-4])
    with pytest.raises(ValueError):
        fileformat.from_bytes(b"XXXX" + b[4:])


def _two_files():
    a = analyse(saw(220.0, 1.5), Params(keep=100))
    b = analyse(saw(330.0, 1.5), Params(keep=100))
    return a, b


def frame_level_db(pf):
    return 10 * np.log10((pf.amp.astype(np.float64) ** 2).sum(axis=1) / 2 + 1e-20)


def test_morph_is_continuous_and_endpoints_match():
    a, b = _two_files()
    n = 200
    m = morph.morph(a, b, np.linspace(0, 1, n))
    # the first and last frames of an analysis see zero padding (a property of the sources, not of the morph)
    jump = np.abs(np.diff(frame_level_db(m)[4:-4]))
    print(f"max level step per frame ({a.hop / a.sr * 1000:.1f} ms): {jump.max():.3f} dB")
    assert jump.max() < 1.0
    # endpoints: same live partials (freq, amp) as the sources, found by frequency not by slot
    for pos, src in ((0.0, a), (1.0, b)):
        e = morph.morph(src if pos == 0 else a, b if pos == 1 else a, pos)
        t = 20
        got = sorted((round(float(f), 3), round(float(x), 5)) for f, x in zip(e.freq[t], e.amp[t]) if x > 0)
        want = sorted((round(float(f), 3), round(float(x), 5)) for f, x in zip(src.freq[t], src.amp[t]) if x > 0)
        assert len(got) == len(want)
        assert np.allclose(got, want, atol=1e-3)
    # a pure morph of two analyses resynthesises without gaps
    assert np.isfinite(resynth(m)).all()


def test_morph_matches_by_frequency_not_index():
    a = analyse(sine(440.0), Params(keep=4))
    b = analyse(sine(450.0) + sine(900.0, amp=0.2) + sine(300.0, amp=0.3), Params(keep=4))
    m = morph.morph(a, b, 0.5)
    t = 10
    live = [(float(f), float(x)) for f, x in zip(m.freq[t], m.amp[t]) if x > 0]
    f_merged = [f for f, _ in live if 440 < f < 450]
    assert len(f_merged) == 1 and abs(f_merged[0] - np.sqrt(440 * 450)) < 0.5   # one partial, log-midpoint
    assert len(live) == 3


def test_stretch_by_two_is_exactly_one_octave():
    pf = analyse(saw(220.0, 1.0), Params(keep=40))
    live = pf.freq[10][pf.amp[10] > 0]
    s = morph.stretch_harmonics(pf, 2.0)
    assert s.partials == pf.partials and np.array_equal(s.resid, pf.resid)
    up = s.freq[10][pf.amp[10] > 0]
    assert np.array_equal(up, live * 2)
    assert np.all(s.amp[10][pf.amp[10] > 0] > 0)
    d = metrics.spectral_difference_db  # resynthesised octave sits at 440 Hz
    y = resynth(s, noise=False)
    spec = np.abs(np.fft.rfft(y[SR // 4:SR // 4 + 8192] * np.hanning(8192)))
    assert abs(np.argmax(spec) * SR / 8192 - 440.0) < 8


def test_time_stretch_keeps_pitch_and_freeze_holds_a_frame():
    pf = analyse(sine(500.0, 1.0), Params(keep=4))
    s = morph.stretch_time(pf, 2.0)
    assert s.frames == 2 * (pf.frames - 1) + 1
    assert np.allclose(s.freq[10:-10, 0], 500.0, atol=0.3)
    fr = morph.freeze(pf, 12)
    assert np.array_equal(fr.freq[0], pf.freq[12]) and np.array_equal(fr.amp[-1], pf.amp[12])


def test_cli_analyse_writes_file_and_json(tmp_path):
    import soundfile as sf
    wav = tmp_path / "s.wav"
    sf.write(wav, np.stack([saw(220.0, 1.0)] * 2, axis=1).astype(np.float32), SR)   # stereo -> mono
    out = tmp_path / "s.phx"
    assert cli_main(["analyse", str(wav), str(out), "--partials", "32", "--harmonic"]) == 0
    d = json.loads(out.with_suffix(".json").read_text())
    assert d["harmonic"] and abs(d["f0_hz"] - 220.0) < 0.5 and d["partials"] <= 32
    assert d["file_bytes"] == out.stat().st_size
    with pytest.raises(SystemExit):
        cli_main(["analyse", str(wav), str(out), "--partials", "129"])
