"""Reference resynthesis of a PartialFile: oscillator bank (linear frequency and amplitude interpolation between
frame centres) plus filtered-noise overlap-add for the residual. Float64, vectorised per hop. This is the test
oracle for the later real-time block."""
from __future__ import annotations

import numpy as np

from .fileformat import PartialFile


def synth_partials(pf: PartialFile, n_samples: int | None = None) -> np.ndarray:
    hop, sr = pf.hop, pf.sr
    n_total = (pf.frames - 1) * hop + 1 if n_samples is None else n_samples
    out = np.zeros(max(n_total, 0) + hop)
    P = pf.partials
    freq = pf.freq.astype(np.float64)
    amp = pf.amp.astype(np.float64)
    ph = None if pf.phase is None else pf.phase.astype(np.float64)
    phase = np.zeros(P) if ph is None else ph[0].copy()
    n = np.arange(hop)
    ramp = n / hop
    quad = n * n / (2.0 * hop)
    for i in range(pf.frames - 1):
        s = i * hop
        if s >= n_total:
            break
        f0, f1 = freq[i], freq[i + 1]
        a0, a1 = amp[i], amp[i + 1]
        if ph is not None:
            silent = a0 == 0
            phase = np.where(silent, ph[i], phase)       # silent slot: restart on the stored phase
        k = 2 * np.pi / sr
        arg = phase[:, None] + k * (f0[:, None] * n[None, :] + (f1 - f0)[:, None] * quad[None, :])
        a = a0[:, None] + (a1 - a0)[:, None] * ramp[None, :]
        out[s:s + hop] += (a * np.cos(arg)).sum(axis=0)
        phase = (phase + k * (f0 * hop + (f1 - f0) * hop / 2.0)) % (2 * np.pi)
    return out[:n_total]


def synth_noise(pf: PartialFile, n_samples: int | None = None, seed: int = 0) -> np.ndarray:
    """Per frame a white-noise block of 2*hop samples is shaped by the band gains, windowed with sin (power
    complementary at 50 % overlap) and overlap-added, so the output variance equals the band levels."""
    hop, sr = pf.hop, pf.sr
    L = 2 * hop
    n_total = (pf.frames - 1) * hop + 1 if n_samples is None else n_samples
    out = np.zeros(n_total + 3 * hop)
    rng = np.random.default_rng(seed)
    freqs = np.arange(L // 2 + 1) * sr / L
    band = np.clip(np.searchsorted(pf.band_edges, freqs, side="right") - 1, 0, pf.bands - 1)
    win = np.sin(np.pi * np.arange(L) / L)
    for i in range(pf.frames):
        start = i * hop - hop
        if start >= n_total:
            break
        g = pf.resid[i].astype(np.float64)[band]
        if not g.any():
            continue
        Y = np.fft.rfft(rng.standard_normal(L)) * g
        blk = np.fft.irfft(Y, L) * win
        lo = max(start, 0)
        out[lo:start + L] += blk[lo - start:]
    return out[:n_total]


def resynth(pf: PartialFile, n_samples: int | None = None, noise: bool = True, seed: int = 0) -> np.ndarray:
    y = synth_partials(pf, n_samples)
    if noise:
        y = y + synth_noise(pf, len(y), seed)
    return y
