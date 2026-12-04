"""Offline reference helpers on PartialFile data: morph by frequency matching, time stretch independent of pitch,
harmonic (frequency axis) stretch, freeze. Results carry no phase (it is meaningless after these operations)."""
from __future__ import annotations

import numpy as np

from .fileformat import PartialFile


def resample_time(pf: PartialFile, positions: np.ndarray) -> PartialFile:
    """New frames at fractional source frame positions. Live neighbours interpolate frequency and amplitude; next to
    a silent frame the live frequency is kept and only the amplitude fades."""
    pos = np.clip(np.asarray(positions, dtype=np.float64), 0, pf.frames - 1)
    i0 = np.floor(pos).astype(int)
    i1 = np.minimum(i0 + 1, pf.frames - 1)
    fr = (pos - i0)[:, None]
    f0, f1 = pf.freq[i0].astype(np.float64), pf.freq[i1].astype(np.float64)
    a0, a1 = pf.amp[i0].astype(np.float64), pf.amp[i1].astype(np.float64)
    l0, l1 = a0 > 0, a1 > 0
    f = np.where(l0 & l1, f0 + (f1 - f0) * fr, np.where(l0, f0, np.where(l1, f1, f0)))
    a = a0 + (a1 - a0) * fr
    r = pf.resid[i0] * (1 - fr) + pf.resid[i1] * fr
    h = None
    if pf.f0 is not None:
        h = pf.f0[i0] * (1 - fr[:, 0]) + pf.f0[i1] * fr[:, 0]
    return pf.copy_with(freq=f, amp=a, resid=r, phase=None, f0=h)


def stretch_time(pf: PartialFile, factor: float) -> PartialFile:
    """Duration x factor, frequencies untouched."""
    n = int(round((pf.frames - 1) * factor)) + 1
    return resample_time(pf, np.arange(n) / factor)


def stretch_harmonics(pf: PartialFile, k: float) -> PartialFile:
    """Frequency axis x k (k=2: every partial one octave up). Partials pushed past Nyquist are silenced; the number of
    slots and the residual bands do not change."""
    f = pf.freq.astype(np.float64) * k
    a = np.where(f < pf.sr / 2.0, pf.amp, 0.0)
    h = None if pf.f0 is None else pf.f0 * k
    return pf.copy_with(freq=f, amp=a, phase=None, f0=h)


def freeze(pf: PartialFile, frame: int, n_frames: int | None = None) -> PartialFile:
    """Every frame equals frame `frame` (default: same length as the source)."""
    n = pf.frames if n_frames is None else n_frames
    idx = np.full(n, int(frame))
    return pf.copy_with(freq=pf.freq[idx], amp=pf.amp[idx], resid=pf.resid[idx], phase=None,
                        f0=None if pf.f0 is None else pf.f0[idx])


def _match(fa, fb, tol_cents):
    """Greedy nearest-first matching of two frequency vectors within tol_cents. Returns index pairs."""
    if fa.size == 0 or fb.size == 0:
        return []
    cents = np.abs(1200.0 * np.log2(fa[:, None] / fb[None, :]))
    ai, bi = np.nonzero(cents <= tol_cents)
    order = np.argsort(cents[ai, bi], kind="stable")
    ua, ub, pairs = set(), set(), []
    for o in order:
        a, b = int(ai[o]), int(bi[o])
        if a in ua or b in ub:
            continue
        ua.add(a); ub.add(b); pairs.append((a, b))
    return pairs


def morph(a: PartialFile, b: PartialFile, mix, tol_cents: float = 100.0) -> PartialFile:
    """Morph A (mix=0) into B (mix=1). Partials are paired per frame by frequency, not by slot index: a matched pair
    becomes one partial (log-frequency and linear-amplitude interpolation), unmatched partials fade with (1-mix)
    resp. mix. Output slots are A's slots followed by B's; a B slot that was matched is silent. `mix` is a scalar
    or one value per output frame. With a scalar the length is interpolated between the two analyses; both are
    mapped onto the output time axis by normalised time."""
    if (a.sr, a.hop) != (b.sr, b.hop):
        raise ValueError("morph needs equal sample rate and hop")
    mix = np.asarray(mix, dtype=np.float64)
    if mix.ndim == 0:
        n = int(round(a.frames + (b.frames - a.frames) * float(mix)))
        m = np.full(n, float(mix))
    else:
        n = len(mix)
        m = mix
    pa_ = resample_time(a, np.linspace(0, a.frames - 1, n))
    pb_ = resample_time(b, np.linspace(0, b.frames - 1, n))
    Na, Nb = pa_.partials, pb_.partials
    freq = np.zeros((n, Na + Nb)); amp = np.zeros((n, Na + Nb))
    freq[:, :Na], amp[:, :Na] = pa_.freq, pa_.amp * (1 - m)[:, None]
    freq[:, Na:], amp[:, Na:] = pb_.freq, pb_.amp * m[:, None]
    for t in range(n):
        la = np.nonzero(pa_.amp[t] > 0)[0]
        lb = np.nonzero(pb_.amp[t] > 0)[0]
        for i, j in _match(pa_.freq[t, la].astype(np.float64), pb_.freq[t, lb].astype(np.float64), tol_cents):
            ia, ib = la[i], lb[j]
            fa, fb = float(pa_.freq[t, ia]), float(pb_.freq[t, ib])
            freq[t, ia] = np.exp(np.log(fa) * (1 - m[t]) + np.log(fb) * m[t])
            amp[t, ia] = pa_.amp[t, ia] * (1 - m[t]) + pb_.amp[t, ib] * m[t]
            amp[t, Na + ib] = 0.0
    rb = pb_.resid
    if not np.allclose(a.band_edges, b.band_edges):
        ca = 0.5 * (a.band_edges[:-1] + a.band_edges[1:])
        cb = 0.5 * (b.band_edges[:-1] + b.band_edges[1:])
        rb = np.stack([np.interp(ca, cb, r) for r in pb_.resid])
    resid = pa_.resid * (1 - m)[:, None] + rb * m[:, None]
    f0 = None
    if pa_.f0 is not None and pb_.f0 is not None:
        f0 = pa_.f0 * (1 - m) + pb_.f0 * m
    return PartialFile(a.sr, a.hop, a.fft_size, freq, amp, resid, a.band_edges, None, f0)
