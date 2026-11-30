"""Unit tests of the klang measurement functions on synthetic signals, plus one smoke test with the real renderer."""
import math
import subprocess
import sys
from pathlib import Path

import numpy as np
import pytest

KLANG = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(KLANG))

import measure as messen  # noqa: E402

RATE = 48000


def decaying_sine(f, tau_s, dur_s=2.0, rate=RATE, lead_s=0.05):
    t = np.arange(int(dur_s * rate)) / rate
    x = np.exp(-t / tau_s) * np.sin(2 * math.pi * f * t)
    return np.concatenate([np.zeros(int(lead_s * rate)), x])


@pytest.mark.parametrize("tau_ms", [20.0, 50.0, 120.0])
def test_decay_matches_exponential_theory(tau_ms):
    x = decaying_sine(1000.0, tau_ms / 1000.0)
    assert messen.decay_ms(x, -40.0) == pytest.approx(4.605 * tau_ms, rel=0.02)
    assert messen.decay_ms(x, -60.0) == pytest.approx(6.908 * tau_ms, rel=0.02)


def test_decay_censored_flag():
    x = decaying_sine(1000.0, 5.0, dur_s=1.0)
    assert messen.decay_censored(x, -40.0)
    assert not messen.decay_censored(decaying_sine(1000.0, 0.02), -40.0)


def test_peak_and_stereo_mean():
    x = np.zeros(1000)
    x[10] = 0.5
    assert messen.peak_dbfs(x) == pytest.approx(-6.02, abs=0.01)
    st = np.stack([x, np.zeros_like(x)], axis=1)  # mono = mean of L/R, so the peak halves
    assert messen.peak_dbfs(st) == pytest.approx(-12.04, abs=0.01)


def test_envelope_uses_block_maximum():
    x = np.zeros(RATE // 10)
    x[100] = -1.0
    env = messen.envelope_1ms(x)
    assert env.size == 100 and env.max() == 1.0 and (env > 0).sum() == 1


def test_f0_late_of_decaying_sine():
    x = decaying_sine(56.0, 0.15, dur_s=3.0)
    assert messen.f0_late(x, band=(20, 200)) == pytest.approx(56.0, rel=0.005)


def test_f0_late_ignores_fast_start_pitch():
    t = np.arange(int(2.0 * RATE)) / RATE
    f = 50.0 + 150.0 * np.exp(-t / 0.01)  # sweep from 200 Hz down to 50 Hz
    x = np.exp(-t / 0.2) * np.sin(2 * math.pi * np.cumsum(f) / RATE)
    assert messen.f0_late(x, band=(20, 300)) == pytest.approx(50.0, rel=0.02)


def test_f0_late_outside_band_is_nan():
    x = decaying_sine(12.0, 0.4, dur_s=3.0)  # energy below the band: the strongest bin sits on the band edge
    assert math.isnan(messen.f0_late(x, band=(25, 200)))


def test_two_peak_spectrum():
    t = np.arange(int(0.5 * RATE)) / RATE
    x = np.exp(-t / 0.1) * (np.sin(2 * math.pi * 238.0 * t) + 0.7 * np.sin(2 * math.pi * 476.0 * t))
    peaks = messen.spectral_peaks(x, n=2, fmin=100, fmax=2000)
    assert len(peaks) == 2
    assert peaks[0][0] == pytest.approx(238.0, rel=0.01)
    assert peaks[1][0] == pytest.approx(476.0, rel=0.01)


def test_chirp_pitch_track():
    t = np.arange(int(0.3 * RATE)) / RATE
    f = 100.0 + 300.0 * np.exp(-t / 0.02)
    x = np.sin(2 * math.pi * np.cumsum(f) / RATE)
    tt, ff = messen.pitch_track(x, first_ms=60.0)
    assert tt.size > 5
    at20 = np.interp(20.0, tt, ff)
    assert at20 == pytest.approx(100.0 + 300.0 * math.exp(-0.020 / 0.02), rel=0.12)
    assert ff[-1] == pytest.approx(100.0 + 300.0 * math.exp(-tt[-1] / 1000.0 / 0.02), rel=0.08)
    s = messen.pitch_summary(tt, ff, 100.0)
    assert s["peak_hz"] > 250.0 and s["peak_ms"] < 10.0 and 20.0 < s["back_ms"] < 100.0


def test_hf_ratio():
    rng = np.random.default_rng(1)
    white = rng.standard_normal(RATE)
    r_white = messen.hf_ratio_db(white)
    assert r_white == pytest.approx(10 * math.log10(9000 / 24000), abs=0.3)
    from scipy import signal
    sos = signal.butter(8, 10000, fs=RATE, output="sos")
    assert messen.hf_ratio_db(signal.sosfilt(sos, white)) < -40.0


def test_rate_aware_decay():
    x = decaying_sine(1000.0, 0.05, rate=96000)
    assert messen.decay_ms(x, -40.0, rate=96000) == pytest.approx(4.605 * 50.0, rel=0.02)


RENDERER = KLANG.parent.parent / "instruments/target/release/examples/render_kit"
GRAPH = KLANG.parent.parent / "instruments/modular_dsp/demos/drums-808.json"


@pytest.mark.skipif(not RENDERER.exists(), reason="render_kit is not built")
def test_smoke_render_808_kick(tmp_path):
    out = tmp_path / "bd.wav"
    subprocess.run([str(RENDERER), str(GRAPH), str(out), "--hits", "36@0.1:0.9", "--dauer", "3"], check=True,
                   capture_output=True, timeout=60)
    x, rate = messen.read_wav(out)
    assert rate == 48000
    assert -20.0 < messen.peak_dbfs(x) < 0.0
    f0 = messen.f0_late(x, rate, band=(25, 200))
    assert 30.0 < f0 < 90.0
    assert 50.0 < messen.decay_ms(x, -40.0, rate) < 3000.0
