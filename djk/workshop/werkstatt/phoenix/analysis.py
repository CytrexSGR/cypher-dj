"""Offline analyser of Phoenix: STFT -> peaks (sub-bin) -> McAulay-Quatieri tracking or harmonic mode
-> reduction to the N strongest partials -> SMS residual as noise band envelopes -> PartialFile."""
from __future__ import annotations

import math
import time
from dataclasses import dataclass

import numpy as np
from scipy.ndimage import maximum_filter1d
from scipy.signal import get_window

from .fileformat import PartialFile

_EPS = 1e-12


@dataclass
class Params:
    sr: int = 48000
    fft_size: int = 2048
    hop: int = 512
    zeropad: int = 2              # FFT length = fft_size * zeropad (denser spectrum for peaks)
    peak_floor_db: float = -70.0  # below the loudest peak of the frame
    abs_floor_db: float = -100.0  # absolute floor, dBFS
    fmin: float = 20.0
    max_peaks: int = 300          # per frame, strongest kept
    delta_rel: float = 0.03       # MQ matching interval: max(delta_min_bins * bin, delta_rel * f)
    delta_min_bins: float = 0.75  # in bins of the unpadded FFT
    min_track_frames: int = 3     # tracks with fewer live frames are dropped
    keep: int = 64                # N strongest partials
    bands: int = 24               # residual bands
    harmonic: bool = False
    f0_min: float = 60.0
    f0_max: float = 1000.0
    keep_phase: bool = False      # write phase into the file (it is always used internally)
    frame_slots: bool = False     # opt-in: frame-local slots (assign_slots) instead of whole-file packing (pack_tracks, default)


def band_edges(sr: int, bands: int) -> np.ndarray:
    e = np.concatenate([[0.0], np.geomspace(100.0, sr / 2.0, bands)])
    return e.astype(np.float32)


class Stft:
    """Hann window, zero-phase framing: frame i is centred on sample i*hop, so the phase of a peak is the phase of
    the sinusoid at the frame centre."""

    def __init__(self, x: np.ndarray, p: Params):
        self.p = p
        N, hop, zp = p.fft_size, p.hop, p.zeropad
        self.w = get_window("hann", N).astype(np.float64)
        self.wsum = float(self.w.sum())
        self.w2sum = float((self.w ** 2).sum())
        self.nfft = N * zp
        self.nframes = int(math.ceil(len(x) / hop)) + 1
        xp = np.concatenate([np.zeros(N // 2), x.astype(np.float64), np.zeros(N + hop)])
        X = np.empty((self.nframes, self.nfft // 2 + 1), dtype=np.complex64)
        buf = np.zeros((256, self.nfft))
        for s in range(0, self.nframes, 256):
            n = min(256, self.nframes - s)
            idx = (np.arange(s, s + n) * hop)[:, None] + np.arange(N)[None, :]
            fr = xp[idx] * self.w
            buf[:n] = 0.0
            buf[:n, :N // 2] = fr[:, N // 2:]
            buf[:n, -N // 2:] = fr[:, :N // 2]
            X[s:s + n] = np.fft.rfft(buf[:n], axis=1)
        self.X = X
        self.bin_hz = p.sr / self.nfft


def pick_peaks(st: Stft):
    """Per frame: arrays (freq Hz, amp linear, phase rad) sorted by frequency. Parabolic interpolation on the log
    magnitude gives sub-bin frequency and a scalloping-corrected amplitude."""
    p = st.p
    mag = np.abs(st.X).astype(np.float64)
    L = np.log(mag + _EPS)
    zp = p.zeropad
    mx = maximum_filter1d(mag, size=4 * zp + 1, axis=1, mode="constant")     # main lobe only: no side-lobe peaks
    cand = (mag >= mx) & (mag > 0)
    cand[:, 0] = False
    cand[:, -1] = False
    kmin = max(1, int(p.fmin / st.bin_hz))
    cand[:, :kmin] = False
    amp_lin = mag * 2.0 / st.wsum
    frame_max = amp_lin.max(axis=1, keepdims=True)
    floor = np.maximum(frame_max * 10 ** (p.peak_floor_db / 20), 10 ** (p.abs_floor_db / 20))
    cand &= amp_lin >= floor
    out = []
    for t in range(st.nframes):
        k = np.nonzero(cand[t])[0]
        if k.size > p.max_peaks:
            k = k[np.argsort(amp_lin[t, k])[::-1][:p.max_peaks]]
            k.sort()
        a, b, c = L[t, k - 1], L[t, k], L[t, k + 1]
        den = a - 2 * b + c
        d = np.where(den < -_EPS, 0.5 * (a - c) / np.where(den < -_EPS, den, -1.0), 0.0)
        d = np.clip(d, -0.5, 0.5)
        pk = b - 0.25 * (a - c) * d
        out.append(((k + d) * st.bin_hz, np.exp(pk) * 2.0 / st.wsum, np.angle(st.X[t, k])))
    return out


# --- tracking ---------------------------------------------------------------------------------------------

def _wrap(x):
    return (x + np.pi) % (2 * np.pi) - np.pi


def track(peaks, p: Params):
    """McAulay-Quatieri birth/death with a frequency interval. A birth is preceded and a death followed by one
    silent frame at the same frequency, so linear amplitude interpolation fades them in and out.
    Returns a list of (start_frame, freq[], amp[], phase[])."""
    nf = len(peaks)
    binw = p.sr / p.fft_size
    tracks = []     # [start, f list, a list, ph list]
    active = []     # indices into tracks
    for t in range(nf):
        pf, pa, pph = peaks[t]
        matched_p = np.zeros(pf.size, bool)
        still = []
        if active and pf.size:
            last = np.array([tracks[i][1][-1] for i in active])
            thr = np.maximum(p.delta_min_bins * binw, p.delta_rel * last)[:, None]
            D = np.abs(pf[None, :] - last[:, None])
            ai, pi_ = np.nonzero(D <= thr)
            order = np.argsort(D[ai, pi_], kind="stable")
            used_a = np.zeros(len(active), bool)
            for o in order:
                a_, p_ = ai[o], pi_[o]
                if used_a[a_] or matched_p[p_]:
                    continue
                used_a[a_] = matched_p[p_] = True
                tr = tracks[active[a_]]
                tr[1].append(pf[p_]); tr[2].append(pa[p_]); tr[3].append(pph[p_])
                still.append(active[a_])
            for a_, i in enumerate(active):
                if not used_a[a_]:
                    tr = tracks[i]
                    tr[1].append(tr[1][-1]); tr[2].append(0.0); tr[3].append(0.0)    # death frame
        else:
            for i in active:
                tr = tracks[i]
                tr[1].append(tr[1][-1]); tr[2].append(0.0); tr[3].append(0.0)
        for j in np.nonzero(~matched_p)[0]:
            if t > 0:    # silent frame before the birth, phase back-propagated one hop
                tracks.append([t - 1, [pf[j]], [0.0], [float(_wrap(pph[j] - 2 * np.pi * pf[j] * p.hop / p.sr))]])
                tracks[-1][1].append(pf[j]); tracks[-1][2].append(pa[j]); tracks[-1][3].append(pph[j])
            else:
                tracks.append([t, [pf[j]], [pa[j]], [pph[j]]])
            still.append(len(tracks) - 1)
        active = still
    res = []
    for s, f, a, ph in tracks:
        a = np.asarray(a)
        if (a > 0).sum() < p.min_track_frames:
            continue
        res.append((s, np.asarray(f), a, np.asarray(ph)))
    return res


def pack_tracks(tracks, nframes: int, keep: int):
    """Keep the `keep` strongest tracks (mean amplitude over the whole file), put tracks with disjoint lifetimes
    into shared slots, order slots by mean amplitude. Returns freq, amp, phase arrays (frames, slots)."""
    strength = [float(a.sum()) / nframes for (_, _, a, _) in tracks]
    order = np.argsort(strength)[::-1][:keep]
    chosen = sorted(order, key=lambda i: tracks[i][0])
    slot_end = []          # last frame occupied (inclusive) per slot
    assign = {}
    for i in chosen:
        s, f, a, _ = tracks[i]
        e = s + len(f) - 1
        for k, end in enumerate(slot_end):
            if end < s:
                slot_end[k] = e
                assign[i] = k
                break
        else:
            slot_end.append(e)
            assign[i] = len(slot_end) - 1
    S = max(len(slot_end), 1)
    freq = np.zeros((nframes, S)); amp = np.zeros((nframes, S)); phase = np.zeros((nframes, S))
    for i, k in assign.items():
        s, f, a, ph = tracks[i]
        n = len(f)
        freq[s:s + n, k] = f; amp[s:s + n, k] = a; phase[s:s + n, k] = ph
    mean = amp.sum(axis=0)
    o = np.argsort(mean)[::-1]
    return freq[:, o], amp[:, o], phase[:, o]


def _live_count(a) -> int:
    return int((np.asarray(a) > 0).sum())


def assign_slots(tracks, nframes: int, keep: int, min_frames: int = 3):
    """Frame-local slot assignment. At most `keep` tracks sound in any frame; which ones is decided where the contest
    happens, not over the whole file. Tracks are placed in birth order. A track keeps its slot while it lives (continuity)
    and a slot freed by a track's death bracket is reused by the next track born. When all slots are busy at a birth,
    the cheapest way out wins: the busy track gives up its tail from the birth on, or the newcomer starts later, whichever
    loses less amplitude, and the newcomer is dropped when it would lose more than the other side. A slot never holds a
    track's silent birth frame together with another track's frames, so the one-silent-frame bracket of FORMAT.md stays.
    Slots are ordered by mean amplitude. Returns freq, amp, phase arrays (frames, slots)."""
    segs = []                                    # per slot: list of [start, f, a, ph] (arrays, trimmed copies)
    for i in sorted(range(len(tracks)), key=lambda j: tracks[j][0]):
        s, f, a, ph = tracks[i]
        f, a, ph = (np.array(v, dtype=np.float64) for v in (f, a, ph))
        end = lambda k: segs[k][-1][0] + len(segs[k][-1][1]) - 1
        free = [k for k in range(len(segs)) if end(k) < s]
        if free:
            k = max(free, key=end)
            segs[k].append([s, f, a, ph])
            continue
        if len(segs) < keep:
            segs.append([[s, f, a, ph]])
            continue
        best = None                              # (loss, slot, "tail" | "head")
        gain = float(a.sum())
        for k in range(len(segs)):
            os_, of, oa, _ = segs[k][-1]
            cut = s - os_                        # index of the old track's frame that becomes its silent death frame
            if cut >= 1:
                loss = float(oa[cut:].sum())
                if loss < gain and (best is None or loss < best[0]):
                    best = (loss, k, "tail")
            first = end(k) + 1 - s               # index of the newcomer's silent birth frame when it waits for the slot
            if 0 < first < len(a) - 1 and _live_count(a[first + 1:]) >= min_frames:
                loss = float(a[:first + 1].sum())
                if best is None or loss < best[0]:
                    best = (loss, k, "head")
        if best is None:
            continue
        _, k, how = best
        if how == "tail":
            seg = segs[k][-1]
            cut = s - seg[0]
            seg[1], seg[2], seg[3] = seg[1][:cut + 1], seg[2][:cut + 1], seg[3][:cut + 1]
            seg[2][cut] = 0.0
            segs[k].append([s, f, a, ph])
        else:
            first = end(k) + 1 - s
            a[first] = 0.0
            segs[k].append([s + first, f[first:], a[first:], ph[first:]])
    S = max(len(segs), 1)
    freq = np.zeros((nframes, S)); amp = np.zeros((nframes, S)); phase = np.zeros((nframes, S))
    for k, row in enumerate(segs):
        for s, f, a, ph in row:
            n = min(len(f), nframes - s)
            freq[s:s + n, k] = f[:n]; amp[s:s + n, k] = a[:n]; phase[s:s + n, k] = ph[:n]
    o = np.argsort(amp.sum(axis=0), kind="stable")[::-1]
    return freq[:, o], amp[:, o], phase[:, o]


# --- f0 and harmonic mode ----------------------------------------------------------------------------------

def estimate_f0(x: np.ndarray, p: Params, nframes: int):
    """YIN (de Cheveigne & Kawahara 2002) on the unwindowed frame; returns f0 per frame, 0 where unvoiced."""
    sr, N, hop = p.sr, p.fft_size, p.hop
    W = N // 2
    tau_max = min(W, int(sr / p.f0_min))
    tau_min = max(2, int(sr / p.f0_max))
    xp = np.concatenate([np.zeros(N // 2), x.astype(np.float64), np.zeros(N + hop)])
    out = np.zeros(nframes)
    nfft = 1 << int(math.ceil(math.log2(W + tau_max + W)))
    cs_all = np.concatenate([[0.0], np.cumsum(xp ** 2)])
    for t in range(nframes):
        s = t * hop
        seg = xp[s:s + W + tau_max]
        if len(seg) < W + tau_max or np.sqrt(np.mean(seg[:W] ** 2)) < 1e-4:
            continue
        a = seg[:W]
        r = np.fft.irfft(np.fft.rfft(seg, nfft) * np.conj(np.fft.rfft(a, nfft)), nfft)[:tau_max + 1]
        e0 = cs_all[s + W] - cs_all[s]
        tau = np.arange(tau_max + 1)
        e_t = cs_all[s + W + tau] - cs_all[s + tau]
        d = e0 + e_t - 2 * r
        d[0] = 0.0
        cm = np.ones_like(d)
        cm[1:] = d[1:] * tau[1:] / np.maximum(np.cumsum(d[1:]), _EPS)
        cand = np.nonzero(cm[tau_min:tau_max] < 0.15)[0]
        if cand.size:
            k = cand[0] + tau_min
            while k + 1 < tau_max and cm[k + 1] < cm[k]:
                k += 1
        else:
            k = int(np.argmin(cm[tau_min:tau_max])) + tau_min
            if cm[k] > 0.3:
                continue
        if 1 <= k < tau_max:
            a_, b_, c_ = cm[k - 1], cm[k], cm[k + 1]
            den = a_ - 2 * b_ + c_
            d_ = 0.5 * (a_ - c_) / den if abs(den) > _EPS else 0.0
            out[t] = sr / (k + np.clip(d_, -1, 1))
    return out


def harmonic_arrays(peaks, f0, p: Params, n_harm: int):
    """Slot k = harmonic k+1. In every voiced frame each harmonic takes the peak nearest to k*f0 (f0 refined from the
    lowest harmonics first), amplitude 0 where no peak is found."""
    nf = len(peaks)
    H = n_harm
    freq = np.zeros((nf, H)); amp = np.zeros((nf, H)); phase = np.zeros((nf, H))
    f0r = np.zeros(nf)
    hh = np.arange(1, H + 1)
    for t in range(nf):
        if f0[t] <= 0:
            continue
        pf, pa, pph = peaks[t]
        if pf.size == 0:
            continue
        g = f0[t]
        for _ in range(2):          # refine f0 with the first harmonics
            num = den = 0.0
            for h in range(1, 6):
                j = np.argmin(np.abs(pf - h * g))
                if abs(pf[j] - h * g) < 0.25 * g and pa[j] > 0:
                    num += pa[j] * pf[j] / h * h * h
                    den += pa[j] * h * h
            if den > 0:
                g = num / den
        f0r[t] = g
        target = hh * g
        valid = target < p.sr / 2 * 0.98
        j = np.searchsorted(pf, target)
        j0 = np.clip(j - 1, 0, pf.size - 1); j1 = np.clip(j, 0, pf.size - 1)
        pick = np.where(np.abs(pf[j0] - target) <= np.abs(pf[j1] - target), j0, j1)
        ok = valid & (np.abs(pf[pick] - target) < 0.3 * g)
        freq[t] = np.where(ok, pf[pick], target)
        amp[t] = np.where(ok, pa[pick], 0.0)
        phase[t] = np.where(ok, pph[pick], 0.0)
    return freq, amp, phase, f0r


def fix_birth_phase(freq, amp, phase, hop, sr):
    """A silent frame in front of a live one gets that frame's phase back-propagated one hop, so the oscillator
    starts coherent."""
    sil = (amp[:-1] == 0) & (amp[1:] > 0)
    back = _wrap(phase[1:] - 2 * np.pi * freq[1:] * hop / sr)
    phase[:-1] = np.where(sil, back, phase[:-1])
    return phase


# --- residual ---------------------------------------------------------------------------------------------

def _kernel_table(st: Stft, span_bins: int, res: int = 32):
    """Real transform W of the zero-phase Hann window on a grid of 1/res padded bins (|delta| = 0..span_bins)."""
    M = st.nfft * res
    buf = np.zeros(M)
    N = st.p.fft_size
    buf[:N // 2] = st.w[N // 2:]
    buf[-N // 2:] = st.w[:N // 2]
    W = np.fft.rfft(buf).real[:span_bins * res + 2]
    return W, res


def residual_bands(st: Stft, freq, amp, phase, edges) -> np.ndarray:
    """Subtract the (complex) spectra of the kept partials from every frame, then per band the RMS of what is left,
    expressed as the per-sample std of white noise that would give the same level."""
    p = st.p
    span = 6 * p.zeropad
    W, res = _kernel_table(st, span)
    nb = st.X.shape[1]
    ebin = np.clip(np.round(np.asarray(edges) / st.bin_hz).astype(int), 0, nb)
    ebin[-1] = nb
    for i in range(1, len(ebin)):
        ebin[i] = max(ebin[i], ebin[i - 1] + 1)
    ebin = np.minimum(ebin, nb)
    out = np.zeros((st.nframes, len(edges) - 1), dtype=np.float64)
    offs = np.arange(-span, span + 1)
    for t in range(st.nframes):
        R = st.X[t].astype(np.complex128)
        live = np.nonzero(amp[t] > 0)[0]
        if live.size:
            fb = freq[t, live] / st.bin_hz
            k = np.round(fb).astype(int)[:, None] + offs[None, :]
            dlt = np.abs(k - fb[:, None])
            ok = (k >= 0) & (k < nb)
            w = np.interp(dlt.ravel(), np.arange(W.size) / res, W).reshape(dlt.shape)
            c = (amp[t, live] / 2.0 * np.exp(1j * phase[t, live]))[:, None] * w
            np.subtract.at(R, np.where(ok, k, 0), np.where(ok, c, 0.0))
        pw = np.abs(R) ** 2
        cs = np.concatenate([[0.0], np.cumsum(pw)])
        sums = cs[ebin[1:]] - cs[ebin[:-1]]
        cnt = np.maximum(ebin[1:] - ebin[:-1], 1)
        out[t] = np.sqrt(sums / cnt / st.w2sum)
    return out


# --- driver ---------------------------------------------------------------------------------------------

VOICED_MIN = 0.3      # share of frames the whole-file estimate needs to call a file pitched


def reference_f0(x: np.ndarray, p: Params, nframes: int, f0_given, f0_frames):
    """The f0_ref rule of format v2: given -> (hz, 3); harmonic mode -> (median of voiced frames, 1); else the median
    of the voiced frames of a whole-file YIN pass if at least VOICED_MIN of all frames are voiced -> (hz, 2); else (0, 0)."""
    if f0_given is not None and f0_given > 0:
        return float(f0_given), 3
    if f0_frames is not None:
        v = f0_frames[f0_frames > 0]
        return (float(np.median(v)), 1) if v.size else (0.0, 0)
    e = estimate_f0(x, p, nframes)
    v = e[e > 0]
    if v.size >= VOICED_MIN * nframes:
        return float(np.median(v)), 2
    return 0.0, 0


def analyse(x: np.ndarray, p: Params | None = None, f0: float | None = None) -> PartialFile:
    """x: mono float signal at p.sr. f0: fundamental in Hz the caller knows (becomes f0_ref, source 3)."""
    p = p or Params()
    st = Stft(x, p)
    peaks = pick_peaks(st)
    nf = st.nframes
    f0_frames = None
    if p.harmonic:
        f0e = estimate_f0(x, p, nf)
        freq, amp, phase, f0_frames = harmonic_arrays(peaks, f0e, p, p.keep)
        # drop trailing all-silent harmonics
        used = np.nonzero(amp.sum(axis=0) > 0)[0]
        n = int(used.max()) + 1 if used.size else 1
        freq, amp, phase = freq[:, :n], amp[:, :n], phase[:, :n]
    else:
        tr = track(peaks, p)
        if tr:
            freq, amp, phase = (assign_slots if p.frame_slots else pack_tracks)(tr, nf, p.keep)
        else:
            freq = np.zeros((nf, 1)); amp = np.zeros((nf, 1)); phase = np.zeros((nf, 1))
    phase = fix_birth_phase(freq, amp, phase, p.hop, p.sr)
    edges = band_edges(p.sr, p.bands)
    resid = residual_bands(st, freq, amp, phase, edges)
    f0_ref, quelle = reference_f0(x, p, nf, f0, f0_frames)
    return PartialFile(p.sr, p.hop, p.fft_size, freq, amp, resid, edges,
                       phase if p.keep_phase else None, f0_frames, f0_ref, quelle)


def sine_peak_error(sr=48000, fft_size=2048, zeropad=2, n=200, seed=1):
    """Accuracy of the peak interpolator on known sines: returns (max |df| in bins of the unpadded FFT, max |dA| in dB)."""
    rng = np.random.default_rng(seed)
    p = Params(sr=sr, fft_size=fft_size, zeropad=zeropad)
    worst_f = worst_a = 0.0
    t = np.arange(fft_size * 3) / sr
    for _ in range(n):
        f = rng.uniform(200, sr * 0.4)
        a = rng.uniform(0.1, 0.9)
        x = a * np.sin(2 * np.pi * f * t + rng.uniform(0, 6.28))
        st = Stft(x, p)
        pf, pa, _ = pick_peaks(st)[2]
        j = np.argmax(pa)
        worst_f = max(worst_f, abs(pf[j] - f) / (sr / fft_size))
        worst_a = max(worst_a, abs(20 * np.log10(pa[j] / a)))
    return worst_f, worst_a


def reduce(pf: PartialFile, n: int) -> PartialFile:
    """Keep the n slots with the highest mean amplitude (data-level reduction; the residual is left as is)."""
    if n >= pf.partials:
        return pf
    mean = pf.amp.astype(np.float64).sum(axis=0)
    o = np.argsort(mean, kind="stable")[::-1][:n]
    return pf.copy_with(freq=pf.freq[:, o], amp=pf.amp[:, o],
                        phase=None if pf.phase is None else pf.phase[:, o])


def partial_level_db(pf: PartialFile) -> float:
    """RMS level of the deterministic part in dBFS, from the amplitudes (mean of sum a^2 / 2 over frames)."""
    pw = float((pf.amp.astype(np.float64) ** 2).sum(axis=1).mean() / 2.0)
    return 10 * math.log10(pw + 1e-20)


def timed_analyse(x, p, f0=None):
    t0 = time.perf_counter()
    pf = analyse(x, p, f0)
    return pf, time.perf_counter() - t0
