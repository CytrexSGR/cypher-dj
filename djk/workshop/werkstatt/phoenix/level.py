"""The level of a Phoenix sound: ONE place for the factory sounds and for every sound the page makes.

The device plays a file at the level its amplitudes have, so two files of different sources would sound at different loudness
(a source at -3 dBFS peaked above 0 dBFS with one held note, a quiet one was hardly heard). Both ways into the instrument, the factory
builder (`modular_dsp/build_phoenix_samples.py`) and the route `POST /sampler/phoenix`, make their file by `python -m werkstatt.phoenix analyse`,
and `cmd_analyse` calls `normalisiere` before it writes: the amplitudes (and the noise levels, which belong to them) are scaled so that
ONE held note at the root, velocity 1, noise at its default gain, peaks at `ZIEL_SPITZE` in the reference renderer (`spiel.py`, which the Rust voice
follows). The same note on the device (graph gain, velocity 100, noise at 1) then peaks near -9 dBFS in the offline renderer of the crate.

`ZIEL_SPITZE` is the reference peak of the first factory sound (phoenix-a2, -15.5 dBFS), so the sounds made earlier keep their level.
"""
from __future__ import annotations

import math

import numpy as np

from .fileformat import PartialFile

ZIEL_DB = -15.5
ZIEL_SPITZE = 10.0 ** (ZIEL_DB / 20.0)
MIN_SPITZE = 1.0e-7       # a file whose reference note is quieter than this is silent: it is left as it is
# The gain is capped: a source whose note is quieter than this is mostly the noise floor of its medium (one step of a 16 bit file
# is -90 dBFS), and raising it without limit would turn that noise into the sound. +40 dB (x100) still brings a -55 dBFS source to the factory level.
MAX_GEWINN_DB = 40.0
MAX_FAKTOR = 10.0 ** (MAX_GEWINN_DB / 20.0)


def referenz_spitze(pf: PartialFile) -> float:
    """Peak of one held note at the root of the file: key = f0_ref, POSITION 0, SPEED 1, velocity 1, noise gain 1, one pass through the file."""
    from . import spiel
    from .resynth import synth_noise
    if pf.frames < 2 or pf.partials < 1 or float(pf.amp.max()) <= 0.0:
        return 0.0
    n = max(1, int(pf.frames - 1) * pf.hop)
    y = spiel.render(pf, [(pf.f0_ref, 0, None)], n=n, pos=0.0, tempo=1.0, vel=1.0)
    y = y + synth_noise(pf, n)            # the device plays the noise at its default gain 1 (seed 0: the same number every time)
    return float(np.abs(y).max())


def faktor_roh(pf: PartialFile) -> float:
    """The gain that brings the reference note to `ZIEL_SPITZE`, without the cap (1.0 for a silent file)."""
    p = referenz_spitze(pf)
    return ZIEL_SPITZE / p if p > MIN_SPITZE else 1.0


def begrenzt(pf: PartialFile) -> bool:
    """True when the file is too quiet to reach the factory level within `MAX_GEWINN_DB`."""
    return faktor_roh(pf) > MAX_FAKTOR


def faktor(pf: PartialFile) -> float:
    """The gain that brings the reference note to `ZIEL_SPITZE`, at most `MAX_FAKTOR` (1.0 for a silent file)."""
    return min(faktor_roh(pf), MAX_FAKTOR)


def normalisiere(pf: PartialFile) -> tuple[PartialFile, float]:
    """The file scaled to the factory level, and the gain in dB that was applied."""
    g = faktor(pf)
    if g == 1.0:
        return pf, 0.0
    out = pf.copy_with(amp=pf.amp.astype(np.float64) * g, resid=pf.resid.astype(np.float64) * g)
    return out, 20.0 * math.log10(g)
