"""Reference of the Phoenix block (spec "Behaviour per voice"), float64, the oracle for the Rust voice.

The Rust side must follow the same arithmetic; every choice the spec leaves open is fixed here:

* Output rate is 48000 Hz, the file must be 48 kHz. Noise is left out (it is statistical and tested on its own).
* A note is `(hz, t_on, t_off)` in output samples (`t_off` None = gate never falls). One voice per note, voices add. A voice writes
  0 before `t_on` and from `t_off + ausklang` ms on (a voice without a gate fall never goes idle).
* Control tick: every `TICK` = 32 samples counted from `t_on`. At the start of tick j the targets are computed from the playhead
  `p_j` and the knobs; during the 32 samples that follow amp and phase increment move linearly from the previous tick's value to the
  target (`v += (target - v_prev) / 32` before use, so the last sample of the tick has reached the target). At tick 0 the increment
  starts at its target and the amp starts at 0 (a 32-sample fade in).
* Playhead, in frames (f64): `p_0 = pos[t_on] * (frames - 1)`. With `tempo != 0`: `p_j = p_0 + j * TICK * tempo * file_sr / hop / 48000`,
  with `schleife` wrapped into `[0, frames)` (the interpolation from the last to the first frame is part of the loop) and otherwise
  clamped to `[0, frames - 1]`. With `tempo == 0` the playhead follows the knob: `p_j = pos[tick start] * (frames - 1)`.
* Frame read: `i = floor(p)`, `fr = p - i`, `i + 1` wraps (loop) or clamps; freq and amp interpolate linearly. A slot whose amp is 0 in
  both frames is muted (target amp 0, increment held).
* Pitch: `ratio = hz / g` with `g = grund` if `grund > 0` else `f0_ref`; `g == 0` gives ratio 1 (the key is ignored). Target frequency
  `f' = f * ratio`. A slot with `f' >= 0.45 * 48000` or `f' <= 0` is muted (amp target 0, increment held).
* TILT: amp times `(f' / 1000) ** (kipp * 1.5)`, then ONE gain per tick `sqrt(E_before / E_after)` (at most 64, `E` = sum of the squared amps
  of the live slots before and after the weights; skipped at `kipp == 0`), so TILT moves the balance of the overtones and not the loudness.
* Level bound: `S` = sum of the played amp targets of the tick (after TILT and its compensation); `B = summe_max(pf)`, times `KIPP_RAUM` = 3 while `kipp != 0` (a flatter spectrum has a larger sum at the same energy) (the largest per-frame amp sum of the
  file, computed here exactly as the loader does); if `S > B` every target is scaled by `B / S`.
* Only the first `teiltoene` slots (at most `MAX_TEILTOENE` = 64) are played.
* Start phases (cycles, then quantised to u32 like the Rust phase accumulator): slot k starts at `frac((k + 1) * PHI)` with
  `PHI = 0.6180339887498949
KIPP_GEWINN_MAX = 64.0
KIPP_RAUM = 3.0`; with a PHASE array in the file, at `phase[floor(p_0), k] / 2 pi + 0.25` (the file stores a cosine phase,
  the oscillator is `sin`). Sample n of a tick: `amp += amp_step; inc += inc_step; y += amp * sin(2 pi phase); phase += inc`.
* The mono result is multiplied by `vel`.
* MORPH `m` (0..1) between sound A (`pf`) and sound B (`pf_b`): `m <= 0` reads only A, `m >= 1` only B (each exactly as a single sound).
  In between slot k of A pairs with slot k of B, each file read at its own playhead (same relative `pos`, each file's own hop and
  length) with its own key ratio `f_x = f * hz / g_x`. A slot sounding on both sides: `f = exp((1 - m) ln f_A + m ln f_B)`, amp
  `(1 - m) a_A + m a_B`; on one side only: that side's frequency and `(1 - m) a_A` or `m a_B`. The level bound is
  `(1 - m) B_A + m B_B`. (Noise bands mix linearly on the Rust side; noise is not part of this reference.)
* SPREAD `s` (-1..1), after the key ratio and MORPH, before TILT: `f' = c (f / c)^(2^s)`, centre `c = g * ratio` of a pitched file
  (the key; the fundamental when `hz` is 0), else the ratioed frequency of slot 0 (live or not); under MORPH the log mix of both
  centres (the one that exists if only one does). `s == 0` skips the formula. A slot pushed to `f' >= 0.45 * 48000` is muted.
"""
from __future__ import annotations

import math

import numpy as np

from .fileformat import PartialFile

SR = 48000
TICK = 32
MAX_TEILTOENE = 64
NYQUIST_FAKTOR = 0.45
PHI = 0.6180339887498949
KIPP_GEWINN_MAX = 64.0
KIPP_RAUM = 3.0
Q = 1 << 32


def summe_max(pf: PartialFile) -> float:
    """Largest per-frame sum of the amps of the file: the level bound of a voice."""
    if pf.frames == 0:
        return 0.0
    return float(pf.amp.astype(np.float64).sum(axis=1).max())


def start_phasen(pf: PartialFile, p0: float, n: int) -> np.ndarray:
    """Start phases in cycles for n slots, quantised to the u32 grid of the accumulator."""
    if pf.phase is not None:
        i = min(max(int(math.floor(p0)), 0), pf.frames - 1)
        cyc = pf.phase[i, :n].astype(np.float64) / (2 * math.pi) + 0.25
    else:
        cyc = (np.arange(n) + 1) * PHI
    return np.floor((cyc % 1.0) * Q) / Q


def _kanal(pf: PartialFile, nslot, p, schleife, g, hz):
    """One sound read at playhead `p`: (frequency after the key ratio, interpolated amp, sounding mask, SPREAD centre, noise frame)."""
    frames = pf.frames
    n = min(pf.partials, nslot)
    i = int(math.floor(p))
    fr = p - i
    i = min(i, frames - 1)
    i1 = (i + 1) % frames if schleife else min(i + 1, frames - 1)
    freq = pf.freq[:, :n].astype(np.float64)
    amp = pf.amp[:, :n].astype(np.float64)
    ratio = hz / g if g > 0 else 1.0
    f = (freq[i] + (freq[i1] - freq[i]) * fr) * ratio
    a = amp[i] + (amp[i1] - amp[i]) * fr
    an = ((amp[i] > 0) | (amp[i1] > 0)) & (f < NYQUIST_FAKTOR * SR) & (f > 0)
    c = g * ratio if g > 0 else (float(f[0]) if n > 0 else 0.0)
    return f, a, an, c


def _voice(pf, pf_b, hz, t_on, t_off, pos, tempo, kipp, grund, teiltoene, schleife, vel, ausklang, n_total, bound, morph, spreiz):
    nslot = min(pf.partials, MAX_TEILTOENE, int(teiltoene))
    nslot_b = min(pf_b.partials, MAX_TEILTOENE, int(teiltoene))
    ga = grund if grund > 0 else pf.f0_ref
    gb = grund if grund > 0 else pf_b.f0_ref
    end = n_total if t_off is None else min(n_total, int(t_off + round(ausklang * SR / 1000.0)))
    out = np.zeros(n_total)
    if end <= t_on:
        return out
    m = min(max(float(morph), 0.0), 1.0)
    nmax = nslot if m <= 0 else nslot_b if m >= 1 else max(nslot, nslot_b)
    p0 = [pos[t_on] * (pf.frames - 1), pos[t_on] * (pf_b.frames - 1)]
    adv = [tempo * pf.sr / pf.hop / SR, tempo * pf_b.sr / pf_b.hop / SR]
    phase = start_phasen(pf if m < 1 else pf_b, p0[0] if m < 1 else p0[1], nmax)
    inc = np.zeros(nmax)
    a = np.zeros(nmax)
    ramp = (np.arange(TICK) + 1.0) / TICK
    expo = 2.0 ** spreiz
    for j, t in enumerate(range((t_on), end, TICK)):
        ps = []
        for q, f_ in enumerate((pf, pf_b)):
            if tempo == 0:
                pq = pos[min(t, n_total - 1)] * (f_.frames - 1)
            elif schleife:
                pq = (p0[q] + j * TICK * adv[q]) % f_.frames
            else:
                pq = min(max(p0[q] + j * TICK * adv[q], 0.0), f_.frames - 1.0)
            ps.append(pq)
        fa, aa, ona, ca = _kanal(pf, nmax, ps[0], schleife, ga, hz)
        f_t = np.zeros(nmax)
        a_t = np.zeros(nmax)
        live = np.zeros(nmax, dtype=bool)
        if m <= 0:
            f_t[:fa.size], a_t[:fa.size], live[:fa.size], mitte, bd = fa, aa, ona, ca, bound[0]
        else:
            fb, ab, onb, cb = _kanal(pf_b, nmax, ps[1], schleife, gb, hz)
            if m >= 1:
                f_t[:fb.size], a_t[:fb.size], live[:fb.size], mitte, bd = fb, ab, onb, cb, bound[1]
            else:
                A = np.zeros(nmax); FA = np.ones(nmax); OA = np.zeros(nmax, dtype=bool)
                B = np.zeros(nmax); FB = np.ones(nmax); OB = np.zeros(nmax, dtype=bool)
                A[:aa.size], FA[:fa.size], OA[:ona.size] = aa, np.where(fa > 0, fa, 1.0), ona
                B[:ab.size], FB[:fb.size], OB[:onb.size] = ab, np.where(fb > 0, fb, 1.0), onb
                both = OA & OB
                f_t = np.where(both, np.exp((1 - m) * np.log(FA) + m * np.log(FB)), np.where(OA, FA, FB))
                a_t = (1 - m) * np.where(OA, A, 0.0) + m * np.where(OB, B, 0.0)
                live = OA | OB
                if ca > 0 and cb > 0:
                    mitte = math.exp((1 - m) * math.log(ca) + m * math.log(cb))
                else:
                    mitte = ca if ca > 0 else cb
                bd = (1 - m) * bound[0] + m * bound[1]
        if spreiz != 0 and mitte > 0:
            f_t = np.where(live, mitte * np.power(np.where(live, f_t, mitte) / mitte, expo), f_t)
            live = live & (f_t < NYQUIST_FAKTOR * SR) & (f_t > 0)
        gain = np.where(live, np.power(np.where(live, f_t, 1000.0) / 1000.0, kipp * 1.5), 0.0)
        e_vor = float((np.where(live, a_t, 0.0) ** 2).sum())
        a_t = np.where(live, a_t * gain, 0.0)
        e_nach = float((a_t ** 2).sum())
        if kipp != 0 and e_nach > 1e-30 and e_vor > 0:       # level compensation: TILT keeps the energy of the partials (one gain per tick, at most 64)
            a_t = a_t * min(math.sqrt(e_vor / e_nach), KIPP_GEWINN_MAX)
        s = float(a_t.sum())
        if kipp != 0:                       # a flatter spectrum has a larger amp sum at the same energy: with TILT the bound has KIPP_RAUM times the room
            bd = bd * KIPP_RAUM
        if s > bd > 0:
            a_t = a_t * (bd / s)
        inc_t = np.where(live, f_t / SR, inc)
        if j == 0:
            inc = inc_t.copy()
        a_prev, inc_prev = a, inc
        k = min(TICK, end - t)
        aa_ = a_prev[:, None] + (a_t - a_prev)[:, None] * ramp[None, :k]
        ii = inc_prev[:, None] + (inc_t - inc_prev)[:, None] * ramp[None, :k]
        ph = phase[:, None] + np.concatenate([np.zeros((nmax, 1)), np.cumsum(ii, axis=1)[:, :-1]], axis=1)
        out[t:t + k] = (aa_ * np.sin(2 * math.pi * ph)).sum(axis=0) * vel
        phase = (phase + ii.sum(axis=1)) % 1.0
        a, inc = (aa_[:, -1], ii[:, -1]) if k == TICK else (a_t, inc_t)
    return out


def render(pf: PartialFile, noten, pos=0.0, tempo=1.0, kipp=0.0, rauschen=0.0, grund=0.0, n=48000, teiltoene=64,
           schleife=1, vel=1.0, ausklang=2000.0, pf_b: PartialFile | None = None, morph=0.0, spreiz=0.0) -> np.ndarray:
    """Mono float64 render of `noten` = [(hz, t_on, t_off or None), ...]. `pos` is a float or an array of n values
    (the POSITION knob over time). `rauschen` is accepted and ignored (noise is not part of the reference).
    `pf_b`, `morph` (0..1) and `spreiz` (-1..1) are MORPH (sound A = `pf`, sound B = `pf_b`) and SPREAD."""
    pos_arr = np.full(n, float(pos)) if np.isscalar(pos) else np.asarray(pos, dtype=np.float64)
    assert pos_arr.shape == (n,)
    if pf_b is None:
        pf_b = pf
    bound = (summe_max(pf), summe_max(pf_b))
    out = np.zeros(n)
    for hz, t_on, t_off in noten:
        out += _voice(pf, pf_b, float(hz), int(t_on), t_off, pos_arr, float(tempo), float(kipp), float(grund), teiltoene,
                      int(schleife), float(vel), float(ausklang), n, bound, float(morph), float(spreiz))
    return out


# --- fixtures for the Rust side ------------------------------------------------------------------------------

FIXTURE_DATEI = "phx-kurz.phx"
FIXTURE_N = 2 * SR
# name -> (note hz, render arguments). One note from sample 0, gate never falls, noise 0, teiltoene 64, schleife 1, vel 1.
FIXTURE_RENDERS = {
    "phx-eingefroren.f32": (220.0, dict(pos=0.5, tempo=0.0)),
    "phx-tempo1.f32": (220.0, dict(pos=0.0, tempo=1.0)),
    "phx-rueckwaerts.f32": (220.0, dict(pos=1.0, tempo=-1.0)),
    "phx-kipp.f32": (440.0, dict(pos=0.0, tempo=1.0, kipp=0.8)),
}


def fixture_datei() -> PartialFile:
    """2 s, 8 slots at hop 512, v2, f0_ref 220: slots 0..3 harmonics of 220 Hz (slow level movement), slots 4..6 inharmonic with
    a glide and a birth and death (silent bracket frames), slot 7 at 12 kHz (muted by the Nyquist rule at key 440)."""
    frames = int(math.ceil(FIXTURE_N / 512)) + 1
    t = np.arange(frames) * 512 / SR
    freq = np.zeros((frames, 8))
    amp = np.zeros((frames, 8))
    for k in range(4):
        freq[:, k] = 220.0 * (k + 1) * (1 + 0.002 * np.sin(2 * np.pi * 0.7 * t + k))
        amp[:, k] = 0.16 / (k + 1) * (1 + 0.5 * np.sin(2 * np.pi * (0.4 + 0.1 * k) * t))
    for k, (f, g, t0, t1) in enumerate([(331.7, 40.0, 0.1, 1.2), (517.3, -60.0, 0.5, 1.9), (1033.1, 120.0, 0.0, 2.1)], 4):
        freq[:, k] = f + g * t
        live = (t >= t0) & (t <= t1)
        amp[:, k] = np.where(live, 0.05 * np.sin(np.pi * np.clip((t - t0) / (t1 - t0), 0, 1)) + 0.01, 0.0)
        amp[:, k][np.nonzero(live)[0][[0, -1]]] = 0.0      # silent bracket: birth and death frames
    freq[:, 7] = 12000.0
    amp[:, 7] = 0.02
    edges = np.array([0, 200, 800, 3000, 8000, 12000, 16000, 20000, 24000], dtype=np.float32)
    resid = np.tile(np.linspace(0.004, 0.0005, 8), (frames, 1))
    return PartialFile(SR, 512, 2048, freq, amp, resid, edges, f0_ref=220.0, f0_quelle=3)


def write_fixtures(ziel) -> list[str]:
    """Write the five fixture files into the folder `ziel`; returns their names."""
    from pathlib import Path
    from . import fileformat
    d = Path(ziel)
    d.mkdir(parents=True, exist_ok=True)
    pf = fileformat.from_bytes(fileformat.to_bytes(fixture_datei()))      # what the loader sees: float32 values
    fileformat.write(pf, d / FIXTURE_DATEI)
    names = [FIXTURE_DATEI]
    for name, (hz, kw) in FIXTURE_RENDERS.items():
        y = render(pf, [(hz, 0, None)], n=FIXTURE_N, **kw)
        (d / name).write_bytes(y.astype("<f4").tobytes())
        names.append(name)
    return names
