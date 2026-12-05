"""The level of a Phoenix sound: ONE place for the factory sounds and for every sound the page makes.

The device plays a file at the level its amplitudes have, so two files of different sources would sound at different loudness.
Both ways into the instrument, the factory builder (`modular_dsp/build_phoenix_samples.py`) and the route `POST /sampler/phoenix`, make
their file by `python -m werkstatt.phoenix analyse`, and `cmd_analyse` calls `normalisiere` before it writes: the amplitudes (and the
noise levels, which belong to them) are scaled so that ONE held note at the root, velocity 1, noise at its default gain, in the reference
renderer (`spiel.py`, which the Rust voice follows) reads `ZIEL_LUFS` by the one loudness measure of the factory instruments
(docs/superpowers/specs/2026-12-04-instrument-loudness.md, "The rule": K-weighted BS.1770, ungated mean power over at most 2.0 s from the
onset, here the mono render on both channels). The chord bound wins (P5): the factor is lowered until the reference peak is at most
`ZIEL_DB`, the peak at which the eight-note chord at velocity 127 reaches -3 dBFS on the device (the first factory sound, phoenix-a2).

`ZIEL_LUFS` is anchored on that sound: phoenix-a2 at `ZIEL_DB` reads -24.24 LUFS here and the device phrase with it reads -23.0 on the
in-crate path, 1.6 dB under the -21.4 target (listed in `lautheit.json`); a sound whose crest is lower than a2's reaches the loudness that
puts the device phrase on the target, a spikier one stops at the peak bound and stays quieter.
"""
from __future__ import annotations

import math

import numpy as np
from scipy.signal import lfilter

from .fileformat import PartialFile

SR = 48000
ZIEL_DB = -15.5                       # peak bound of the reference note: the chord bound of the device (phoenix-a2 sits exactly on it)
ZIEL_SPITZE = 10.0 ** (ZIEL_DB / 20.0)
ZIEL_LUFS = -22.64                    # the reference note's loudness that puts the device phrase on the target (a2: -24.24 + 1.6 dB)
FENSTER_S = 2.0                       # the measure's window, from the onset
MIN_SPITZE = 1.0e-7       # a file whose reference note is quieter than this is silent: it is left as it is
# The gain is capped: a source whose note is quieter than this is mostly the noise floor of its medium (one step of a 16 bit file
# is -90 dBFS), and raising it without limit would turn that noise into the sound. +40 dB (x100) still brings a -55 dBFS source to the factory level.
MAX_GEWINN_DB = 40.0
MAX_FAKTOR = 10.0 ** (MAX_GEWINN_DB / 20.0)


def lufs(y: np.ndarray) -> float:
    """The loudness measure on a mono signal played on both channels: K-weighting (BS.1770, 48 kHz coefficients), ungated mean power
    over at most `FENSTER_S` from the start, `L = -0.691 + 10 log10(sum of the two channel powers)` (the Rust `lautheit_alle` vector: 1 kHz, 0.1 -> -20.0)."""
    x = np.asarray(y, dtype=np.float64)[: int(FENSTER_S * SR)]
    if x.size == 0:
        return -200.0
    s = lfilter([1.53512485958697, -2.69169618940638, 1.19839281085285], [1.0, -1.69065929318241, 0.73248077421585], x)
    k = lfilter([1.0, -2.0, 1.0], [1.0, -1.99004745483398, 0.99007225036621], s)
    return -0.691 + 10.0 * math.log10(max(2.0 * float(np.mean(k * k)), 1e-20))


def _referenz(pf: PartialFile) -> np.ndarray | None:
    """One held note at the root of the file: key = f0_ref, POSITION 0, SPEED 1, velocity 1, noise gain 1, one pass through the file."""
    from . import spiel
    from .resynth import synth_noise
    if pf.frames < 2 or pf.partials < 1 or float(pf.amp.max()) <= 0.0:
        return None
    n = max(1, int(pf.frames - 1) * pf.hop)
    y = spiel.render(pf, [(pf.f0_ref, 0, None)], n=n, pos=0.0, tempo=1.0, vel=1.0)
    return y + synth_noise(pf, n)         # the device plays the noise at its default gain 1 (seed 0: the same number every time)


def referenz_spitze(pf: PartialFile) -> float:
    """Peak of the reference note."""
    y = _referenz(pf)
    return 0.0 if y is None else float(np.abs(y).max())


def referenz_lautheit(pf: PartialFile) -> float:
    """Loudness (LUFS, the measure of `lufs`) of the reference note."""
    y = _referenz(pf)
    return -200.0 if y is None else lufs(y)


def faktor_roh(pf: PartialFile) -> float:
    """The gain that brings the reference note to `ZIEL_LUFS`, lowered where its peak would pass `ZIEL_DB`; no cap (1.0 for a silent file)."""
    y = _referenz(pf)
    if y is None:
        return 1.0
    p = float(np.abs(y).max())
    if p <= MIN_SPITZE:
        return 1.0
    return min(10.0 ** ((ZIEL_LUFS - lufs(y)) / 20.0), ZIEL_SPITZE / p)


def begrenzt(pf: PartialFile) -> bool:
    """True when the file is too quiet to reach its level within `MAX_GEWINN_DB`."""
    return faktor_roh(pf) > MAX_FAKTOR


def faktor(pf: PartialFile) -> float:
    """`faktor_roh`, at most `MAX_FAKTOR` (1.0 for a silent file)."""
    return min(faktor_roh(pf), MAX_FAKTOR)


def normalisiere(pf: PartialFile) -> tuple[PartialFile, float]:
    """The file scaled to the factory level, and the gain in dB that was applied."""
    g = faktor(pf)
    if g == 1.0:
        return pf, 0.0
    out = pf.copy_with(amp=pf.amp.astype(np.float64) * g, resid=pf.resid.astype(np.float64) * g)
    return out, 20.0 * math.log10(g)
