"""Pure measurement functions of the sound test bench (klang).

Every function takes a mono float array (or an (n, 2) array, which is averaged to mono) and the sample rate (default 48 kHz).
Definitions follow section 2 and 7.2 of the target-value report (2026-11-30):

* the envelope detector is the absolute maximum per 1 ms block (not RMS), so decay times compare with peak-based service values;
* a decay time is "from the envelope peak until the envelope last is at or above peak + threshold" (-40 dB and -60 dB are both reported);
* the late fundamental is read in the last third of the span between the envelope peak and the -40 dB point with a
  Blackman-Harris window, zero padding and parabolic peak interpolation.
"""
from __future__ import annotations

import math
import warnings
from pathlib import Path

import numpy as np
from scipy import signal
from scipy.io import wavfile

DEFAULT_RATE = 48000
FLOOR_DB = -200.0


# ---------------------------------------------------------------- input


def to_mono(x) -> np.ndarray:
    """Mono float64 array; a stereo (n, 2) array is the mean of both channels."""
    x = np.asarray(x, dtype=np.float64)
    if x.ndim == 2:
        x = x.mean(axis=1)
    return x


def read_wav(path) -> tuple[np.ndarray, int]:
    """Reads a PCM or float WAV, returns (mono float64 in -1..1 for PCM, sample rate)."""
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        rate, data = wavfile.read(str(Path(path)))
    if data.dtype.kind == "i":
        data = data.astype(np.float64) / float(2 ** (8 * data.dtype.itemsize - 1))
    elif data.dtype.kind == "u":
        data = (data.astype(np.float64) - 128.0) / 128.0
    return to_mono(data), int(rate)


def _db(v: float) -> float:
    return 20.0 * math.log10(v) if v > 1e-10 else FLOOR_DB


# ---------------------------------------------------------------- level and envelope


def peak_dbfs(x, rate: int = DEFAULT_RATE) -> float:
    """Sample peak of the mono signal in dBFS (0 dB = full scale 1.0)."""
    x = to_mono(x)
    return _db(float(np.max(np.abs(x)))) if x.size else FLOOR_DB


def envelope_1ms(x, rate: int = DEFAULT_RATE) -> np.ndarray:
    """Absolute maximum per 1 ms block (linear), one value per block."""
    x = np.abs(to_mono(x))
    blk = max(1, int(round(rate * 0.001)))
    n = x.size // blk
    if n == 0:
        return np.array([float(x.max())]) if x.size else np.zeros(1)
    return x[: n * blk].reshape(n, blk).max(axis=1)


def _block_ms(rate: int) -> float:
    return max(1, int(round(rate * 0.001))) / rate * 1000.0


def decay_ms(x, thresh_db: float, rate: int = DEFAULT_RATE) -> float:
    """Time in ms from the envelope peak until the envelope last is at or above peak + thresh_db (thresh_db negative).

    Returns nan for a silent signal. A value that ends at the last block means the signal never fell below the threshold
    inside the file (see `decay_censored`)."""
    env = envelope_1ms(x, rate)
    ip = int(np.argmax(env))
    if env[ip] <= 0.0:
        return float("nan")
    thr = env[ip] * 10.0 ** (thresh_db / 20.0)
    above = np.nonzero(env[ip:] >= thr)[0]
    return float((above[-1] + 1) * _block_ms(rate))


def decay_censored(x, thresh_db: float, rate: int = DEFAULT_RATE) -> bool:
    """True if the envelope is still at or above the threshold in the last block of the file (the decay time is a lower bound)."""
    env = envelope_1ms(x, rate)
    ip = int(np.argmax(env))
    if env[ip] <= 0.0:
        return False
    return bool(env[-1] >= env[ip] * 10.0 ** (thresh_db / 20.0))


def onset_ms(x, rate: int = DEFAULT_RATE, thresh_db: float = -40.0) -> float:
    """Time of the first sample whose magnitude reaches peak + thresh_db, in ms from the start of the array."""
    x = np.abs(to_mono(x))
    if not x.size or x.max() <= 0.0:
        return float("nan")
    return float(np.argmax(x >= x.max() * 10.0 ** (thresh_db / 20.0)) / rate * 1000.0)


# ---------------------------------------------------------------- spectrum helpers


def _next_pow2(n: int) -> int:
    return 1 << max(1, int(n - 1).bit_length())


def _spectrum(seg: np.ndarray, rate: int, min_nfft: int = 1 << 17):
    """Blackman-Harris magnitude spectrum with zero padding; returns (freqs, magnitude)."""
    w = signal.windows.blackmanharris(seg.size, sym=False)
    nfft = max(min_nfft, _next_pow2(seg.size * 8))
    mag = np.abs(np.fft.rfft(seg * w, nfft))
    return np.fft.rfftfreq(nfft, 1.0 / rate), mag


def _parabolic(mag: np.ndarray, i: int) -> float:
    """Fractional bin offset of the peak at index i from a parabola through the log magnitudes of i-1, i, i+1."""
    if i <= 0 or i >= mag.size - 1:
        return 0.0
    a, b, c = (math.log(max(v, 1e-30)) for v in (mag[i - 1], mag[i], mag[i + 1]))
    den = a - 2.0 * b + c
    if den >= 0.0:  # not a maximum (flat or rising): no interpolation
        return 0.0
    return max(-0.5, min(0.5, 0.5 * (a - c) / den))


def _segment(x: np.ndarray, rate: int, t0_ms: float, t1_ms: float) -> np.ndarray:
    i0 = max(0, int(round(t0_ms * rate / 1000.0)))
    i1 = min(x.size, int(round(t1_ms * rate / 1000.0)))
    return x[i0:i1]


def f0_late(x, rate: int = DEFAULT_RATE, band: tuple[float, float] = (20.0, 400.0), min_win_ms: float = 60.0) -> float:
    """Fundamental in the last third of the span from the envelope peak to the -40 dB point, in Hz (nan if not found).

    The window is at least `min_win_ms` long (extended towards the peak) so that a short span still resolves the band."""
    x = to_mono(x)
    env = envelope_1ms(x, rate)
    ip = int(np.argmax(env))
    if env[ip] <= 0.0:
        return float("nan")
    bm = _block_ms(rate)
    t_peak = ip * bm
    span = decay_ms(x, -40.0, rate)
    t_end = t_peak + span
    t_start = t_peak + span * 2.0 / 3.0
    if t_end - t_start < min_win_ms:
        t_start = max(t_peak, t_end - min_win_ms)
    seg = _segment(x, rate, t_start, t_end)
    if seg.size < 16 or float(np.max(np.abs(seg))) <= 0.0:
        return float("nan")
    seg = seg - seg.mean()
    f, mag = _spectrum(seg, rate)
    sel = np.nonzero((f >= band[0]) & (f <= band[1]))[0]
    if sel.size == 0:
        return float("nan")
    i = int(sel[np.argmax(mag[sel])])
    if mag[i] < 1.41 * max(mag[sel[0]], mag[sel[-1]]):  # no clear peak above the band edges (3 dB): no fundamental inside the band
        return float("nan")
    return float(f[i] + _parabolic(mag, i) * (f[1] - f[0]))


def spectral_peaks(x, rate: int = DEFAULT_RATE, n: int = 2, fmin: float = 50.0, fmax: float = 8000.0,
                   t_start_ms: float | None = None, win_ms: float = 150.0, min_ratio: float = 1.12) -> list[tuple[float, float]]:
    """The n strongest spectral peaks inside fmin..fmax as [(freq_hz, level_db re strongest)], sorted by frequency.

    The analysis window starts at the envelope peak (or `t_start_ms`) and is `win_ms` long. Peaks closer than the factor
    `min_ratio` to a stronger one are skipped, so one partial is not reported twice."""
    x = to_mono(x)
    env = envelope_1ms(x, rate)
    ip = int(np.argmax(env))
    t0 = ip * _block_ms(rate) if t_start_ms is None else t_start_ms
    seg = _segment(x, rate, t0, t0 + win_ms)
    if seg.size < 16 or float(np.max(np.abs(seg))) <= 0.0:
        return []
    seg = seg - seg.mean()
    f, mag = _spectrum(seg, rate, 1 << 18)
    sel = (f >= fmin) & (f <= fmax)
    idx = np.nonzero(sel)[0]
    if idx.size < 3:
        return []
    m = mag[idx]
    loc = np.nonzero((m[1:-1] > m[:-2]) & (m[1:-1] >= m[2:]))[0] + 1
    order = loc[np.argsort(m[loc])[::-1]]
    got: list[tuple[float, float]] = []
    top = float(m.max())
    for k in order:
        i = int(idx[k])
        fk = float(f[i] + _parabolic(mag, i) * (f[1] - f[0]))
        if any(max(fk, g) / min(fk, g) < min_ratio for g, _ in got):
            continue
        got.append((fk, _db(float(mag[i]) / top)))
        if len(got) >= n:
            break
    return sorted(got)


def hf_ratio_db(x, rate: int = DEFAULT_RATE, fcut: float = 15000.0) -> float:
    """Energy above fcut relative to the total energy, in dB (nan if the rate cannot represent fcut)."""
    x = to_mono(x)
    if rate / 2.0 <= fcut or x.size < 16 or float(np.max(np.abs(x))) <= 0.0:
        return float("nan")
    spec = np.abs(np.fft.rfft(x)) ** 2
    f = np.fft.rfftfreq(x.size, 1.0 / rate)
    tot = float(spec.sum())
    hi = float(spec[f >= fcut].sum())
    return 10.0 * math.log10(max(hi / tot, 1e-20))


# ---------------------------------------------------------------- attack pitch


def pitch_track(x, rate: int = DEFAULT_RATE, first_ms: float = 40.0, hop_ms: float = 2.5, lowpass_hz: float | None = None,
                fmin: float = 15.0, fmax: float = 2000.0) -> tuple[np.ndarray, np.ndarray]:
    """Instantaneous frequency over the first `first_ms` after the onset (first sample at -40 dB of the peak).

    Method: interpolated zero crossings of the (optionally low-passed, zero-phase) signal; each pair of successive
    crossings is a half period, its frequency 1 / (2 dt) belongs to the middle of the pair. The values are resampled onto a
    grid with `hop_ms`. Time resolution is therefore half a period of the current pitch. Returns (t_ms from the onset, f_hz);
    frequencies outside fmin..fmax are dropped; the arrays are empty if fewer than two crossings are found."""
    x = to_mono(x)
    if not x.size or float(np.max(np.abs(x))) <= 0.0:
        return np.zeros(0), np.zeros(0)
    if lowpass_hz is not None and lowpass_hz < rate / 2.0:
        sos = signal.butter(4, lowpass_hz, btype="low", fs=rate, output="sos")
        x = signal.sosfiltfilt(sos, x)
    i0 = int(round(onset_ms(x, rate) * rate / 1000.0))
    seg = x[i0: i0 + int(round((first_ms + 40.0) * rate / 1000.0))]
    s = np.signbit(seg)
    idx = np.nonzero(s[1:] != s[:-1])[0]
    if idx.size < 2:
        return np.zeros(0), np.zeros(0)
    t = (idx + seg[idx] / (seg[idx] - seg[idx + 1])) / rate * 1000.0  # ms, linear interpolation of the crossing
    half = np.diff(t)
    mid = 0.5 * (t[:-1] + t[1:])
    f = 1000.0 / (2.0 * half)
    ok = (f >= fmin) & (f <= fmax)
    if ok.sum() < 2:
        return np.zeros(0), np.zeros(0)
    mid, f = mid[ok], f[ok]
    grid = np.arange(0.0, first_ms + 1e-9, hop_ms)
    grid = grid[(grid >= mid[0]) & (grid <= mid[-1])]
    if grid.size == 0:
        return mid[mid <= first_ms], f[mid <= first_ms]
    return grid, np.interp(grid, mid, f)


def pitch_summary(t_ms: np.ndarray, f_hz: np.ndarray, f_ref: float) -> dict:
    """Peak of a pitch track and how fast it settles towards f_ref.

    peak_hz / peak_ms: highest value and its time; back_ms: time after the peak from which the pitch stays within one
    semitone of f_ref; tau_ms: time after the peak at which the excess over f_ref has fallen to 1/e of the peak excess."""
    out = {"peak_hz": float("nan"), "peak_ms": float("nan"), "back_ms": float("nan"), "tau_ms": float("nan")}
    if t_ms.size == 0 or not f_ref or not math.isfinite(f_ref):
        return out
    ip = int(np.argmax(f_hz))
    out["peak_hz"], out["peak_ms"] = float(f_hz[ip]), float(t_ms[ip])
    st = np.abs(12.0 * np.log2(f_hz / f_ref))
    outside = np.nonzero(st[ip:] > 1.0)[0]
    out["back_ms"] = float(t_ms[min(ip + outside[-1] + 1, t_ms.size - 1)] - t_ms[ip]) if outside.size else 0.0
    exc = f_hz[ip:] - f_ref
    if exc[0] > 0:
        below = np.nonzero(exc <= exc[0] / math.e)[0]
        if below.size:
            out["tau_ms"] = float(t_ms[ip + below[0]] - t_ms[ip])
    return out


def cents(f: float, f_ref: float) -> float:
    """Pitch difference of f against f_ref in cents."""
    return 1200.0 * math.log2(f / f_ref)
