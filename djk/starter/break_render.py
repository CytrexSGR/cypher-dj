"""The factory drum breaks: two bars each, computed from this repository's own synthesis (no recording, no sample, own rhythms), as part A and part B
(B is the variation with the fill, so A B is a phrase of four bars). Written to djk/starter/takt/breaks/ with breaks.json.

    cd djk && python3 -m starter.break_render [--only dust-170] [--out <folder>] [--report]

How a break is made to sound played:
- every stroke is computed anew (strike position, mode excitation, phases, pitch, decay), velocity changes tone and length, not only level,
  and every drum has two or three takes that alternate;
- the hands lean: hats push, the snare lies back, ghost notes come late, each break has its own swing, and no stroke starts more than 1 ms before
  its sixteenth, so the 32 slices of a break track cut cleanly;
- all drums ring through one mono room, then one chain over the sum: saturation, a bus compressor that breathes between kick and snare, the colour of
  an old sampler (12 bit, lower rate, band limit), a low gated noise floor, a limiter that sets the common loudness, peak -1 dBFS.
Everything runs on the loop as a circle, so what rings past the end is already at the start and the wrap has no step.

Deterministic: the same seed gives the same file with the same renderer.
"""
from __future__ import annotations

import argparse
import json
import sys
from functools import lru_cache
from pathlib import Path

import numpy as np
from scipy.ndimage import minimum_filter1d, uniform_filter1d

from .marschbefehl.make import instruments as I
from .marschbefehl.make import mischen as M
from .bar_render import RATE, ZIEL, schreibe_flac

FOLDER = ZIEL / "breaks"
STEPS = 32                      # two bars of sixteenths, one slice per step
PEAK_DB = -1.0
FULL_LUFS = -14.0               # integrated loudness of the full breaks
TOPS_LUFS = -20.5               # the layer without kick and backbeat: hats are all transients, so it keeps its peak and sits 6.5 LU lower
EARLY_MS = -1.0                 # no stroke starts earlier than this before its sixteenth
LATE_MS = 18.0

# How hard a symbol in a lane is struck: X accent (snare: rimshot), x normal, o medium, g ghost, q barely; O open hat, b ride bell.
VEL = {"X": 1.0, "x": 0.8, "o": 0.57, "g": 0.27, "q": 0.15, "O": 0.68, "b": 0.85}

# ---------------------------------------------------------------- the patterns
# One string of 32 sixteenths per lane, written as two bars.

BREAKS = [
    dict(slug="dust-170", name="Dust Step", bpm=170, genre="dnb", seed=1100,
         feel="Dry two step with late ghost snares in a short, dusty room.",
         swing=4.0, lag=dict(snare=5.0, ghost=9.0, hat=0.0),
         a=dict(kick="X.........x..... X......x..x.....",
                snare="....X.g.....X.g. .q..X....g..X.g.",
                hat="x.o.x.o.x.o.x.o. x.o.x.ogx.o.x.O."),
         b=dict(kick="X.........x..... X......x..x.x...",
                snare="....X.g.....X.g. .q..X....g..XgoX",
                hat="x.o.x.o.x.ogx.o. x.o.x.o.x.O.x..."),
         kit=dict(kick=dict(f0=56, punch=2.8, decay=0.15, click=1.1, drive=1.8), snare=dict(f0=198, ring=0.095, wire_tau=0.12, crack=1.15, body=1.2),
                  hat=dict(tone=0.92, noise=0.6)),
         room=dict(rt60=0.28, dims=(3.4, 4.1, 2.6), damp=5200), wet=0.30,
         drive=dict(kick=1.4, snare=1.4, bus=1.25),
         comp=dict(thresh=-17, ratio=3.2, attack=16, release=95), grit=dict(rate=30000, bits=12, mix=0.9), top=13000,
         eq=[("peak", 100, -1.0, 1.0), ("peak", 520, 2.5, 0.8), ("peak", 1600, 2.5, 0.9), ("peak", 3800, 2.5, 0.8)]),

    dict(slug="chop-170", name="Chop Yard", bpm=170, genre="jungle", seed=1200,
         feel="Jungle chop with a displaced snare, open hat wash and a higher second snare.",
         swing=6.0, lag=dict(snare=4.0, ghost=8.0, hat=0.0),
         a=dict(kick="X......x..x..... ..x...x...x.....",
                snare="....X.......X.g. ......X.....X...",
                snare2="...........o.... .........o...o.o",
                hat="x.x.x.O.x.x.x.O. x.x.x.O.x.x.O.x."),
         b=dict(kick="X......x..x..... ..x...x.x.......",
                snare="....X.......X.g. ......X...o.xgoX",
                snare2="...........o.... .........o.....o",
                hat="x.x.x.O.x.x.x.O. x.x.x.O.x.O.o.o."),
         kit=dict(kick=dict(f0=60, punch=2.9, ptau=0.019, decay=0.13, click=1.2, drive=1.8),
                  snare=dict(f0=208, ring=0.09, wire_tau=0.14, wire_lo=1600, crack=1.1, body=1.15),
                  snare2=dict(f0=278, ring=0.07, wire_tau=0.09, wire_lo=2000, crack=0.9, body=1.0), hat=dict(tone=1.08, noise=0.8)),
         room=dict(rt60=0.42, dims=(5.0, 6.2, 3.0), damp=5800), wet=0.36, level=dict(hat=0.28),
         drive=dict(kick=1.3, snare=1.5, bus=1.4),
         comp=dict(thresh=-19, ratio=3.6, attack=14, release=88), grit=dict(rate=31000, bits=12, mix=0.85), top=12000,
         eq=[("peak", 3200, 1.5, 0.8)]),

    dict(slug="ragga-165", name="Rim Talk", bpm=165, genre="jungle", seed=1300,
         feel="Congas and rim answer the backbeat over a swung sixteenth hat.",
         swing=9.0, lag=dict(snare=5.0, ghost=8.0, hat=0.0, conga=2.0, tumba=3.0, rim=3.0),
         a=dict(kick="X......x..x..... X.........x.x...",
                snare="....X.......X... ....X.......X...",
                conga="......o.o.....o. ......o.......oo",
                tumba=".........x...... ..x......x......",
                rim="..g..........g.. ..g....g........",
                hat="x.ogx.o.x.ogx.o. x.ogx.o.x.ogx.og"),
         b=dict(kick="X......x..x..... X.........x.....",
                snare="....X.......X... ....X.......X.xX",
                conga="......o.o...x... ......o...x.x.xx",
                tumba=".........x...x.. ..x......x....x.",
                rim="..g..........g.. ..g....g.g......",
                hat="x.ogx.o.x.ogx.o. x.ogx.o.x.o.x..."),
         kit=dict(kick=dict(f0=55, punch=2.6, decay=0.17, click=1.0, drive=1.7), snare=dict(f0=214, ring=0.1, wire_tau=0.13, crack=1.05, body=1.2),
                  hat=dict(tone=1.0, noise=0.6), conga=316, tumba=212),
         room=dict(rt60=0.38, dims=(4.4, 5.2, 2.8), damp=5200), wet=0.34, level=dict(rim=0.45, hat=0.4),
         drive=dict(kick=1.3, snare=1.3, bus=1.25),
         comp=dict(thresh=-18, ratio=3.0, attack=18, release=105), grit=dict(rate=33000, bits=12, mix=0.8), top=13000,
         eq=[("peak", 1800, 3.0, 0.8), ("peak", 4200, 2.0, 0.8)]),

    dict(slug="liquid-172", name="Silk Roll", bpm=172, genre="dnb", seed=1400,
         feel="Rolling break under a ride, with brushed ghost notes between the backbeats.",
         swing=5.0, lag=dict(snare=6.0, ghost=9.0, hat=0.5, ride=0.0, brush=8.0),
         a=dict(kick="X.........x..... X.x.......x.....",
                snare="....X.......X... ....X.......X...",
                brush=".q.g...q.g.g...q ..g....q.g.g..g.",
                ride="x.o.x.o.x.o.x.o. x.o.x.o.b.o.x.o.",
                hat="..q...q...q...q. ..q...q...q...O."),
         b=dict(kick="X.........x..... X........x.x....",
                snare="....X.......X... ....X.......X.gx",
                brush=".q.g...q.g.g...q ..g..g.q.g.g.g..",
                ride="x.o.x.o.x.o.x.o. x.o.x.o.b.o.b.o.",
                hat="..q...q...q...q. ..q...q...q..qO."),
         kit=dict(kick=dict(f0=57, punch=2.4, decay=0.15, click=0.85, drive=1.5), snare=dict(f0=205, ring=0.1, wire_tau=0.14, wire_hi=9500, crack=0.95, body=1.25),
                  hat=dict(tone=1.0, noise=0.5), ride=dict(tone=1.0, bell=0.16, length=0.55), brush=205),
         room=dict(rt60=0.46, dims=(5.6, 6.8, 3.2), damp=6000), wet=0.34,
         tail=dict(kick=(0.07, 0.06), snare=(0.09, 0.08)),
         drive=dict(kick=1.1, snare=1.1, bus=1.15),
         comp=dict(thresh=-17, ratio=2.8, attack=22, release=110), grit=dict(rate=38000, bits=12, mix=0.55), top=13000,
         eq=[("peak", 2800, 1.0, 0.8)]),

    dict(slug="techstep-172", name="Iron Tick", bpm=172, genre="dnb", seed=1500,
         feel="Short, driven and dry, with a struck metal hit answering the snare.",
         swing=1.0, lag=dict(snare=3.0, ghost=6.0, hat=0.0, metal=1.0, rim=2.0),
         a=dict(kick="X.........X..... X......X..x.....",
                snare="....X.g...g.X... .g..X.......X.gq",
                metal="..o....o.....o.. ..o....o.....ox.",
                hat="x.x.x.x.x.x.x.x. x.x.x.x.x.xxx.x."),
         b=dict(kick="X.........X..... X..x......x...x.",
                snare="....X.g...g.X... .g..X.g.....ogxX",
                metal="..o....o.....o.. ..o...o....o....",
                hat="x.x.x.x.x.x.x.x. x.x.x.x.x.x....."),
         kit=dict(kick=dict(f0=57, punch=3.0, ptau=0.022, decay=0.14, click=1.6, drive=2.2),
                  snare=dict(f0=192, ring=0.052, wire_tau=0.11, wire_lo=1300, wire=1.6, crack=1.5, body=1.5, shell=0.3),
                  hat=dict(tone=0.85, noise=0.4), metal=730),
         room=dict(rt60=0.26, dims=(3.1, 3.7, 2.5), damp=5200), wet=0.32,
         tail=dict(kick=(0.065, 0.05), snare=(0.085, 0.065)), level=dict(kick=1.1, hat=0.34, metal=0.17),
         snare_eq=[(200, 2.0, 1.6), (440, -5.0, 1.0)],
         drive=dict(kick=2.2, snare=2.9, bus=1.9),
         comp=dict(thresh=-20, ratio=4.0, attack=12, release=80), grit=dict(rate=28000, bits=12, mix=1.0), top=12500,
         eq=[("peak", 100, -1.0, 1.0), ("peak", 420, -1.5, 1.0), ("peak", 2200, 2.0, 0.9), ("peak", 5200, 2.0, 0.9)]),

    dict(slug="halftime-170", name="Slow Weight", bpm=170, genre="dnb", seed=1600,
         feel="Half time: a huge snare on three, a sparse kick and fast hats.",
         swing=3.0, lag=dict(snare=6.0, ghost=9.0, hat=0.0),
         a=dict(kick="X.........x..... X.............x.",
                snare="........X.....q. ........X.....q.",
                hat="xgogxgogxgogxgOg xgogxgogxgogxxOx"),
         b=dict(kick="X.....x...x..... X..x..........x.",
                snare="........X.....q. ........X..g.xgX",
                hat="xgogxgogxgogxgOg xgogxgogxgogxxxx"),
         kit=dict(kick=dict(f0=55, punch=2.7, ptau=0.026, decay=0.22, click=1.3, drive=2.0),
                  snare=dict(f0=184, ring=0.11, wire_tau=0.2, wire_hi=8200, body=1.45, crack=1.3, wire=1.2), hat=dict(tone=1.0, noise=0.6)),
         room=dict(rt60=0.72, dims=(6.8, 8.4, 3.8), damp=3600), wet=0.36, send=dict(snare=1.9, kick=0.08), parallel=0.15,
         tail=dict(kick=(0.075, 0.07), snare=(0.11, 0.1)),
         drive=dict(kick=1.4, snare=1.6, bus=1.3),
         comp=dict(thresh=-19, ratio=3.6, attack=18, release=150), grit=dict(rate=32000, bits=12, mix=0.75), top=13500,
         eq=[("peak", 520, 2.5, 0.8), ("peak", 1600, 2.5, 0.9), ("peak", 4000, 2.0, 0.8)]),

    dict(slug="tops-172", name="Top Line", bpm=172, genre="dnb", seed=1700, tops=True,
         feel="Hats, shaker and rim ticks without kick or backbeat, to lay over another break.",
         swing=6.0, lag=dict(hat=0.0, shaker=-0.5, ride=1.0, rim=4.0),
         a=dict(hat="x.o.x.oox.o.x.O. x.oox.o.x.o.xxO.",
                shaker="gogxgogxgogxgogx gogxgogxgogxgogx",
                ride="o...o...o...o... o...o...o...o...",
                rim="...g.....g....X. ....g....g..g..X"),
         b=dict(hat="x.o.x.oox.o.x.O. x.oox.o.x.oxxxO.",
                shaker="gogxgogxgogxgogx gogxgogxgogxxxxx",
                ride="o...o...o...o... o...o...o...b...",
                rim="...g.....g....X. ....g....g..xgXX"),
         kit=dict(hat=dict(tone=1.04, noise=0.5), ride=dict(tone=1.15, bell=0.2, length=0.3)),
         room=dict(rt60=0.26, dims=(3.8, 4.6, 2.7), damp=6500), wet=0.16, level=dict(rim=1.6, shaker=0.16, ride=0.3),
         tail=dict(rim=(0.04, 0.03)),
         drive={}, parallel=0.0,
         comp=dict(thresh=-8, ratio=1.5, attack=12, release=90), grit=dict(rate=36000, bits=12, mix=0.5), top=12500,
         eq=[("high", 8000, -2.0, 0.7)]),

    dict(slug="dub-170", name="Dry Echo", bpm=170, genre="dub", seed=1800,
         feel="Dry kick and rim with wide holes that leave room for an echo.",
         swing=5.0, lag=dict(rim=4.0, hat=0.0),
         a=dict(kick="X.........x..... X...............",
                rim="....X.......X... ....X.....x.X...",
                hat="x...x...x...x.o. x...x...x......."),
         b=dict(kick="X.........x..... X.....x.........",
                rim="....X.......X... ....X.....xxX...",
                hat="x...x...x...x.o. x...x...x.o....."),
         kit=dict(kick=dict(f0=58, punch=2.5, decay=0.13, click=1.4, drive=1.9), snare=dict(f0=196, ring=0.07, wire_tau=0.06, body=1.1, crack=1.2),
                  hat=dict(tone=0.95, noise=0.5)),
         room=dict(rt60=0.18, dims=(2.9, 3.4, 2.4), damp=4500), wet=0.2, parallel=0.15,
         tail=dict(kick=(0.05, 0.045)),
         drive=dict(kick=1.4, rim=1.2, bus=1.4),
         comp=dict(thresh=-16, ratio=2.6, attack=20, release=100), grit=dict(rate=34000, bits=12, mix=0.7), top=12500,
         eq=[("peak", 3000, 1.5, 0.8)]),

    dict(slug="hard-142", name="Steel Floor", bpm=142, genre="techno", seed=1900,
         feel="Hard broken beat with a heavy kick, a cracking snare and offbeat hats.",
         swing=2.0, lag=dict(snare=3.0, ghost=6.0, hat=0.0, ride=0.0),
         a=dict(kick="X.....x...x..... X..x..x...x..x..",
                snare="....X..g....X..g ....X....g..X.x.",
                ride="o...o...o...o... o...o...o...o...",
                hat="g.x.g.x.g.x.g.x. g.x.g.xgg.x.g.xx"),
         b=dict(kick="X.....x...x..... X..x..x...x.....",
                snare="....X..g....X..g ....X..X....goxX",
                ride="o...o...o...o... o...o...o...b...",
                hat="g.x.g.x.g.x.g.x. g.x.g.xgg.x....."),
         kit=dict(kick=dict(f0=55, punch=3.0, ptau=0.024, decay=0.19, click=1.5, drive=2.6),
                  snare=dict(f0=192, ring=0.11, wire_tau=0.12, body=1.4, crack=1.35, shell=0.6), hat=dict(tone=0.9, noise=0.6),
                  ride=dict(tone=0.95, bell=0.18, length=0.45)),
         room=dict(rt60=0.3, dims=(3.6, 4.4, 2.6), damp=5000), wet=0.30,
         tail=dict(kick=(0.08, 0.07), snare=(0.08, 0.06)),
         drive=dict(kick=2.1, snare=1.8, bus=1.6),
         comp=dict(thresh=-20, ratio=3.8, attack=15, release=120), grit=dict(rate=32000, bits=12, mix=0.7), top=13000,
         eq=[("peak", 420, -1.0, 1.0), ("peak", 1500, 2.0, 0.9), ("peak", 3500, 2.0, 0.8)]),

    dict(slug="roll-132", name="Warm Roll", bpm=132, genre="tech_house", seed=2000,
         feel="Rolling broken beat with a lazy swing, ghost snares and a quiet conga.",
         swing=13.0, lag=dict(snare=5.0, ghost=7.0, hat=0.0, shaker=0.0, conga=2.0),
         a=dict(kick="X..x......x..... X..x....x.x.....",
                snare="....X..g....X.g. ....X.g..g..X..q",
                conga="...o......o..... ...o......o..o..",
                shaker="q.g.q.g.q.g.q.g. q.g.q.g.q.g.q.gg",
                hat="x.o.x.oox.o.x.O. x.o.x.o.x.oox.O."),
         b=dict(kick="X..x......x..... X..x....x.......",
                snare="....X..g....X.g. ....X.g..g..Xgox",
                conga="...o......o..... ...o...o..o.xo.o",
                shaker="q.g.q.g.q.g.q.g. q.g.q.g.q.g.qggg",
                hat="x.o.x.oox.o.x.O. x.o.x.o.x.o.x..."),
         kit=dict(kick=dict(f0=56, punch=2.3, decay=0.18, click=0.9, drive=1.8), snare=dict(f0=200, ring=0.095, wire_tau=0.11, crack=1.0, body=1.2),
                  hat=dict(tone=1.0, noise=0.6), conga=262),
         room=dict(rt60=0.34, dims=(4.2, 5.0, 2.8), damp=5200), wet=0.30, level=dict(kick=1.25, conga=0.23, hat=0.36, shaker=0.2),
         tail=dict(kick=(0.1, 0.08)),
         drive=dict(kick=1.7, snare=1.3, bus=1.35),
         comp=dict(thresh=-17, ratio=3.0, attack=20, release=130), grit=dict(rate=36000, bits=12, mix=0.6), top=12500,
         eq=[("peak", 64, 2.5, 1.0), ("peak", 3200, 1.0, 0.8)]),
]

# level of a lane against the kick, after every drum is set to the same peak
LEVEL = dict(kick=0.98, snare=1.0, snare2=0.62, rim=0.66, hat=0.44, ride=0.36, shaker=0.24, conga=0.36, tumba=0.4, metal=0.26, brush=0.3)
ROOM_LEVEL = 1.45               # the share of the room against the drums, on top of `wet` of each break
OPEN_HAT = 0.72                 # an open hat is long: at the level of a closed one it covers the groove
HAT_NOISE = 0.55               # the steady noise in a hat stroke against its metal: less of it hisses less and sounds less like a noise generator
# how long a drum rings: full for `hold` seconds, then a fall with this time constant; a break wants holes between its hits
TAIL = dict(kick=(0.055, 0.055), snare=(0.07, 0.07), snare2=(0.05, 0.05))
# how much of each lane goes into the room
SEND = dict(kick=0.12, snare=1.0, snare2=1.0, rim=0.8, hat=0.5, ride=0.45, shaker=0.35, conga=0.7, tumba=0.7, metal=0.7, brush=0.8)
HIGHPASS = dict(snare=110, snare2=200, rim=160, hat=500, ride=380, shaker=2800, conga=130, tumba=100, metal=500, brush=500)


def slug_of(spec: dict, part: str) -> str:
    return f"{spec['slug']}-{part}"


def frames_of(bpm: float) -> int:
    """Two bars of 4/4 (8 beats) at `bpm`."""
    return int(round(8 * 60 / bpm * RATE))


def lanes_of(spec: dict, part: str) -> dict[str, str]:
    lanes = {lane: text.replace(" ", "") for lane, text in spec[part].items()}
    for lane, text in lanes.items():
        if len(text) != STEPS or set(text) - set(VEL) - {"."}:
            raise ValueError(f"{spec['slug']} {part} {lane}: {STEPS} steps of {''.join(VEL)} or . expected")
    return lanes


# ---------------------------------------------------------------- the drums

def _takes(cls, seed: int, params: dict, n: int = 3) -> list:
    """`n` takes of one drum: the same instrument with slightly different pitch and decay."""
    out = []
    for k in range(n):
        p = dict(params)
        shift = (0.0, 0.007, -0.006)[k % 3]
        if "f0" in p:
            p["f0"] *= 1 + shift
        for key, spread in (("decay", 0.07), ("ring", 0.09), ("wire_tau", 0.09)):
            if key in p:
                p[key] *= 1 + spread * (0, 1, -1)[k % 3]
        out.append(cls(seed + 17 * k, **p))
    return out


def conga(f0: float, v: float, rng: np.random.Generator) -> np.ndarray:
    """A struck skin on a long shell: a few modes with a short pitch bend, and the slap of the hand."""
    n = int(0.34 * RATE)
    f = f0 * np.array([1.0, 1.53, 2.09, 2.74, 3.46]) * rng.normal(1, 0.004, 5)
    a = np.array([1.0, 0.34, 0.2, 0.1, 0.06]) * np.exp(rng.normal(0, 0.18, 5))
    a[1:] *= 0.35 + 0.65 * v
    o = I.modes(n, f, a, 0.055 * (f / f0) ** -0.8 * (0.8 + 0.3 * v) * rng.normal(1, 0.07), rng.uniform(-0.3, 0.3, 5), bend=0.04 + 0.07 * v)
    o *= I.rise(n, 1.4)
    ns = int(0.03 * RATE)
    o[:ns] += I.filt(rng.standard_normal(ns), "bandpass", [700, 3000 + 2500 * v], 1) * I.env_exp(ns, 0.2, 0.006) * (0.6 + 1.1 * v ** 2)
    return o * v ** 1.3


def metal(f0: float, v: float, rng: np.random.Generator) -> np.ndarray:
    """A struck sheet: many inharmonic partials and a burst of noise, ring modulated and driven, very short. More clank than pitch."""
    n = int(0.16 * RATE)
    t = np.arange(n) / RATE
    f = f0 * np.array([1.0, 1.23, 1.41, 1.93, 2.31, 2.57, 3.31, 3.74, 4.12, 4.83, 5.46, 6.2]) * rng.normal(1, 0.014, 12)
    o = I.modes(n, f, np.exp(rng.normal(0, 0.4, 12)) * 0.2, 0.024 * (f / f0) ** -0.4 * rng.normal(1, 0.15, 12), rng.uniform(0, 6.28, 12))
    o = o * (0.35 + np.sin(2 * np.pi * f0 * 1.713 * t * rng.normal(1, 0.006)))
    o += I.filt(rng.standard_normal(n), "bandpass", [2000, 6500], 2) * I.env_exp(n, 0.2, 0.011 + 0.006 * v) * 1.1
    o = np.tanh(o * (1.5 + 2.0 * v)) * I.rise(n, 0.4)
    o = I.filt(I.filt(o, "highpass", 800, 2), "lowpass", 7500, 2)
    return o * v ** 1.3


def shaker(v: float, rng: np.random.Generator) -> np.ndarray:
    n = int(0.14 * RATE)
    t = np.arange(n) / RATE
    nz = I.filt(rng.standard_normal(n), "bandpass", [4200 * rng.normal(1, 0.05), 9500], 2)
    attack = (0.011 - 0.006 * v) * rng.normal(1, 0.15)
    decay = (0.018 + 0.026 * v) * rng.normal(1, 0.15)
    env = np.minimum(1.0, t / attack) ** 2 * np.exp(-np.maximum(t - attack, 0) / decay)
    return nz * env * v ** 1.3


def brush(f0: float, v: float, rng: np.random.Generator) -> np.ndarray:
    """A brush on a snare head: a short swish of noise over a quiet drum tone."""
    n = int(0.2 * RATE)
    t = np.arange(n) / RATE
    nz = I.filt(rng.standard_normal(n), "bandpass", [1300 * rng.normal(1, 0.08), 6500], 2)
    grain = 1 + 0.6 * I.filt(rng.standard_normal(n), "lowpass", 60, 1) * 6
    env = (1 - np.exp(-t / 0.0035)) * np.exp(-t / ((0.03 + 0.05 * v) * rng.normal(1, 0.12)))
    tone = I.modes(n, [f0 * rng.normal(1, 0.006), f0 * 1.59], [0.35, 0.18], [0.035, 0.02], rng.uniform(-0.3, 0.3, 2)) * I.rise(n, 2.0)
    return (nz * np.clip(grain, 0.2, 2.0) * env + tone) * v ** 1.2


class Kit:
    """The drums of one break; `hit` returns a fresh stroke scaled so that a full one of every drum peaks at 1."""

    def __init__(self, spec: dict):
        kit, seed = spec["kit"], spec["seed"]
        self.spec = spec
        self.drum = {}
        if "kick" in kit:
            self.drum["kick"] = _takes(I.Kick, seed + 1, kit["kick"])
        if "snare" in kit:
            self.drum["snare"] = _takes(I.Snare, seed + 2, kit["snare"])
            self.drum["rim"] = self.drum["snare"]
        if "snare2" in kit:
            self.drum["snare2"] = _takes(I.Snare, seed + 3, kit["snare2"], 2)
        if "rim" not in self.drum:
            self.drum["rim"] = _takes(I.Snare, seed + 4, dict(f0=200))
        if "hat" in kit:
            hat = {**kit["hat"], "noise": kit["hat"].get("noise", 0.8) * HAT_NOISE}
            self.drum["hat"] = [I.hat(seed + 5, **hat), I.hat(seed + 6, **hat)]
        if "ride" in kit:
            self.drum["ride"] = [I.ride(seed + 7, **kit["ride"])]
        self.last = {}
        rng = np.random.default_rng(1)
        self.ref = {lane: 1.0 / float(np.abs(self._raw(lane, 1.0, "X", rng, self._take(lane, rng))).max()) for lane in spec["a"]}
        self.last = {}

    def _take(self, lane: str, rng: np.random.Generator):
        takes = self.drum.get(lane)
        if not takes:
            return None
        k = int(rng.integers(len(takes)))
        if len(takes) > 1 and k == self.last.get(lane):
            k = (k + 1) % len(takes)
        self.last[lane] = k
        return takes[k]

    def _raw(self, lane: str, v: float, sym: str, rng: np.random.Generator, drum) -> np.ndarray:
        kit = self.spec["kit"]
        if lane == "kick":
            return drum.hit(v, rng)
        if lane in ("snare", "snare2"):
            x = drum.hit(v, rng, rim=sym == "X")
            if sym in "gq":
                x = I.filt(x, "lowpass", float(round(rng.uniform(3800, 5600), -1)), 1)   # a soft stroke is duller
            return x
        if lane == "rim":
            x = drum.sidestick(v, rng)
            if sym == "X":
                shot = drum.hit(0.55, rng, rim=True)
                x = x.copy()
                x[:len(shot)] += shot[:len(x)] * 0.5
            return x
        if lane == "hat":
            v2 = v ** 1.35
            if sym == "O":
                return drum.hit(v2, rng, decay=1.1 * rng.normal(1, 0.05), edge=0.35) * OPEN_HAT
            return drum.hit(v2, rng, decay=float(np.clip(0.09 + 0.14 * v * v + rng.normal(0, 0.012), 0.06, 0.3)), edge=0.25 if sym in "Xx" else -0.25)
        if lane == "ride":
            return drum.hit(v ** 1.25, rng, bell=1.0 if sym == "b" else 0.0)
        if lane in ("conga", "tumba"):
            return conga(kit[lane], v, rng)
        if lane == "metal":
            return metal(kit["metal"], v, rng)
        if lane == "shaker":
            return shaker(v, rng)
        if lane == "brush":
            return brush(kit["brush"], v, rng)
        raise ValueError(f"no drum for the lane {lane}")

    def hit(self, lane: str, v: float, sym: str, rng: np.random.Generator) -> np.ndarray:
        x = self._raw(lane, v, sym, rng, self._take(lane, rng))
        tail = {**TAIL, **self.spec.get("tail", {})}.get(lane)
        if tail:
            hold, fall = tail
            t = np.arange(len(x)) / RATE
            x = x * np.exp(-np.maximum(t - hold * rng.normal(1, 0.06), 0) / fall)
        return x * self.ref[lane]


# ---------------------------------------------------------------- the playing

def events(spec: dict, part: str) -> list[dict]:
    """Every stroke of one part: lane, step, symbol, velocity 0..1 and its start in samples (a whole loop is `frames_of(bpm)`)."""
    lanes = lanes_of(spec, part)
    rng = np.random.default_rng([spec["seed"], 1 if part == "a" else 2])
    step_len = frames_of(spec["bpm"]) / STEPS
    lag = spec["lag"]
    out = []
    for lane, text in lanes.items():
        for step, sym in enumerate(text):
            if sym == ".":
                continue
            ghost = sym in "gq" and lane in ("snare", "rim")
            ms = lag.get("ghost", 6.0) if ghost else lag.get(lane, 0.0)
            ms += spec["swing"] if step % 2 else 0.0
            ms += rng.normal(0, 0.35 if lane == "kick" else 0.8)
            ms = float(np.clip(ms, EARLY_MS, LATE_MS))
            if step == 0:
                ms = 0.0 if lane in ("kick", "hat") else max(ms, 0.0)    # the break starts on sample 0
            accent = sym in "Xx" and lane in ("kick", "snare", "rim")
            v = VEL[sym] * float(np.exp(rng.normal(0, 0.05 if accent else 0.13)))
            if lane in ("hat", "shaker", "ride"):
                v *= (1.06, 0.84, 0.97, 0.84)[step % 4]
            out.append(dict(lane=lane, step=step, sym=sym, v=float(np.clip(v, 0.08, 1.0)), t=int(round(step * step_len + ms / 1000 * RATE))))
    return sorted(out, key=lambda e: (e["t"], e["lane"]))


def _place(buf: np.ndarray, x: np.ndarray, t: int) -> None:
    """Adds `x` at sample `t` on a circular buffer: what runs past the end comes back at the start. A drum that is still ringing there is choked over
    the last 12 ms before the downbeat, so slice 0 of a break track starts clean."""
    n = len(buf)
    i = t % n
    if i + len(x) > n and n - i > 0:
        x = x.copy()
        rest, ramp = n - i, min(576, n - i)
        x[rest - ramp:rest] *= np.linspace(1.0, 0.2, ramp)
        x[rest:] *= 0.2 * np.exp(-np.arange(len(x) - rest) / (RATE * 0.04))
    while len(x):
        m = min(n - i, len(x))
        buf[i:i + m] += x[:m]
        x, i = x[m:], 0


def _one(x: np.ndarray) -> np.ndarray:
    return x[None, :]


def _drive(x: np.ndarray, amount: float, bias: float = 0.0) -> np.ndarray:
    """Saturation of a loop, 4x oversampled; `x` keeps its peak level for small signals."""
    peak = float(np.abs(x).max()) + 1e-12
    y = M.oversampled(_one(x / peak), lambda z: (np.tanh(amount * z + bias) - np.tanh(bias)) / np.tanh(amount))[0]
    return y * peak


def _peak(x: np.ndarray, f: float, db: float, q: float) -> np.ndarray:
    return M.biquad_peak(_one(x), f, db, q)[0]


def _pass(x: np.ndarray, kind: str, f: float, order: int = 2) -> np.ndarray:
    return M.pf(x, kind, f, order)


def lane_buses(spec: dict, part: str) -> dict[str, np.ndarray]:
    """The dry strokes of every lane, placed on the loop."""
    n = frames_of(spec["bpm"])
    kit = Kit(spec)
    rng = np.random.default_rng([spec["seed"], 3 if part == "a" else 4])
    evs = events(spec, part)
    buses = {lane: np.zeros(n) for lane in spec[part]}
    hats = sorted(e["t"] for e in evs if e["lane"] == "hat")
    for e in evs:
        x = kit.hit(e["lane"], e["v"], e["sym"], rng)
        if e["lane"] == "hat":                                  # the next hat stroke closes this one
            later = next((t for t in hats if t > e["t"]), hats[0] + n)
            cut = later - e["t"]
            if cut < len(x):
                x = x.copy()
                x[cut:] *= np.exp(-np.arange(len(x) - cut) / (RATE * 0.008))
        _place(buses[e["lane"]], x * spec.get("level", {}).get(e["lane"], LEVEL[e["lane"]]), e["t"])
    return buses


def mix(spec: dict, part: str) -> np.ndarray:
    """The drums with their strips, through the one room, as one mono loop."""
    buses = lane_buses(spec, part)
    n = frames_of(spec["bpm"])
    drive = spec["drive"]
    send = {**SEND, **spec.get("send", {})}
    dry, wet_in = np.zeros(n), np.zeros(n)
    for lane, x in buses.items():
        if lane in HIGHPASS:
            x = _pass(x, "highpass", HIGHPASS[lane])
        if lane == "kick":
            x = _drive(_peak(_peak(_peak(x, 66, 2.5, 1.1), 112, 1.5, 1.2), 3400, 3.0, 0.8), drive.get("kick", 1.5))
            x = _peak(x, 340, -4.0, 1.0)
        elif lane == "snare":
            x = _peak(_peak(_peak(_peak(x, 195, 3.0, 1.2), 430, 2.0, 0.9), 1100, -2.0, 1.0), 4600, 3.0, 0.8)
            for f, db, q in spec.get("snare_eq", ()):
                x = _peak(x, f, db, q)
            x = _drive(x, drive.get("snare", 1.5), 0.08)
        elif lane == "rim" and "rim" in drive:
            x = _drive(x, drive["rim"], 0.08)
        elif lane in ("hat", "ride"):
            x = M.shelf(_one(_pass(x, "lowpass", 13000, 1)), 8500, -2.5, high=True)[0]
        dry += x
        wet_in += x * send[lane]
    ir = _room(spec["seed"] + 3, **spec["room"])
    room = M.cconv(wet_in, ir)
    crushed, _ = M.compressor(_one(room), -26, 6, 3, 90, sc_hp=80)
    crushed = crushed[0] * float(np.sqrt((room ** 2).mean() / ((crushed ** 2).mean() + 1e-20)))
    room = 0.65 * room + 0.35 * crushed
    # the room is as loud as `wet` against the drums, whatever its size is
    room *= ROOM_LEVEL * spec["wet"] * float(np.sqrt((dry ** 2).mean() / ((room ** 2).mean() + 1e-20)))
    both = dry + room
    # a second, flattened copy under the drums brings the ghost strokes, the rattle and the room forward
    flat, _ = M.compressor(_one(both), -28, 8, 12, 80, sc_hp=90)
    flat = flat[0] * float(np.sqrt((both ** 2).mean() / ((flat ** 2).mean() + 1e-20)))
    return both + flat * spec.get("parallel", 0.3)


@lru_cache(maxsize=32)
def _room(seed: int, rt60: float, dims: tuple, damp: int) -> np.ndarray:
    """One microphone in a small room (the early reflections and the tail, without the direct sound)."""
    src = (dims[0] * 0.45, dims[1] * 0.4, 0.8)
    mics = ((dims[0] * 0.24, dims[1] * 0.78, 1.5), (dims[0] * 0.76, dims[1] * 0.76, 1.6))
    return M.room_ir(seed, dims=dims, rt60=rt60, src=src, mics=mics, damp=damp)[0]


def chain(spec: dict, part: str, x: np.ndarray) -> np.ndarray:
    """The recording chain over the sum: tone, saturation, bus compressor, old sampler, loudness, peak -1 dBFS."""
    rng = np.random.default_rng([spec["seed"], 5 if part == "a" else 6])
    x = _pass(x, "highpass", 34, 4)
    for kind, f, db, q in spec["eq"]:
        x = _peak(x, f, db, q) if kind == "peak" else M.shelf(_one(x), f, db, high=kind == "high")[0]
    if "bus" in spec["drive"]:
        x = _drive(x, spec["drive"]["bus"], 0.1)
    x = _pass(x, "highpass", 30, 2)
    c = spec["comp"]
    y, _ = M.compressor(_one(x), c["thresh"], c["ratio"], c["attack"], c["release"], sc_hp=60)
    y = y[0]
    y = M.sampler_grit(_one(y), **spec["grit"])[0]
    y = _pass(y, "lowpass", spec["top"], 2)
    return loudness(y, TOPS_LUFS if spec.get("tops") else FULL_LUFS, rng)


def _soft(z: np.ndarray, k: float = 0.7) -> np.ndarray:
    a = np.abs(z)
    return np.where(a <= k, z, np.sign(z) * (k + (1 - k) * np.tanh((a - k) / (1 - k))))


def _limit(y: np.ndarray, ceil: float, look_ms: float, release_ms: float) -> np.ndarray:
    """Look-ahead peak limiter over the loop (half a second of the circle on both sides is enough for the release to settle)."""
    n, pad = len(y), min(len(y), RATE // 2)
    z = np.concatenate([y[-pad:], y, y[:pad]])
    need = np.minimum(1.0, ceil / (np.abs(z) + 1e-12))
    w = max(3, int(look_ms / 1000 * RATE))
    held = minimum_filter1d(need, 2 * w + 1)
    r = float(np.exp(-1 / (release_ms / 1000 * RATE)))
    g = held.tolist()
    e = 1.0
    for i, v in enumerate(g):
        e = v if v < e else r * e + (1 - r) * v
        g[i] = e
    return (z * uniform_filter1d(np.array(g), w))[pad:pad + n]


def loudness(x: np.ndarray, target: float, rng: np.random.Generator) -> np.ndarray:
    """Limiter and soft knee, driven as far as the common loudness needs; the noise floor of a tape, gated by the drums; sample peak at -1 dBFS."""
    x = x / (float(np.abs(x).max()) + 1e-12)
    ceil = 10 ** (PEAK_DB / 20)
    env = np.maximum(_pass(np.abs(x), "lowpass", 12, 1), 0)
    gate = 0.2 + 0.8 * np.clip(env / (float(env.max()) + 1e-12) * 3.0, 0, 1)
    hiss = _pass(_pass(rng.standard_normal(len(x)), "highpass", 700, 1), "lowpass", 8000, 2)
    hiss *= 10 ** (-66 / 20) / float(hiss.std()) * gate

    def run(g: float) -> np.ndarray:
        y = _limit(x * g, 1.12, look_ms=1.5, release_ms=45)
        y = M.oversampled(_one(y), _soft)[0]
        y = _pass(y, "highpass", 28, 2)
        y = y * (ceil / float(np.abs(y).max())) + hiss
        return y * (ceil / float(np.abs(y).max()))

    lo, hi = 0.25, 16.0
    for _ in range(9):
        g = float(np.sqrt(lo * hi))
        y = run(g)
        if M.lufs(_one(y)) < target:
            lo = g
        else:
            hi = g
    return run(float(np.sqrt(lo * hi)))


def render(spec: dict, part: str) -> np.ndarray:
    """One part of one break as mono float32 at 48 kHz."""
    return chain(spec, part, mix(spec, part)).astype("float32")


# ---------------------------------------------------------------- files

def manifest() -> dict:
    """What breaks.json holds: every break as part A and part B."""
    entries = []
    for spec in BREAKS:
        for part in ("a", "b"):
            entries.append(dict(file=f"{slug_of(spec, part)}.flac", name=spec["name"], bpm=spec["bpm"], bars=2, slices=STEPS, genre=spec["genre"],
                                part=part.upper(), feel=spec["feel"]))
    return {"schema": 1, "breaks": entries}


def manifest_text() -> str:
    lines = ",\n".join("  " + json.dumps(e) for e in manifest()["breaks"])
    return f'{{"schema": 1, "breaks": [\n{lines}\n]}}\n'


def baue(spec: dict, part: str, ziel: Path) -> Path:
    aus = ziel / f"{slug_of(spec, part)}.flac"
    schreibe_flac(render(spec, part), aus)
    return aus


def ergaenze(ziel: Path = FOLDER) -> list[str]:
    """Renders the breaks whose files are not there (a checkout without audio files) and writes breaks.json when it is missing."""
    neu = []
    for spec in BREAKS:
        for part in ("a", "b"):
            if not (ziel / f"{slug_of(spec, part)}.flac").is_file():
                baue(spec, part, ziel)
                neu.append(slug_of(spec, part))
    if not (ziel / "breaks.json").is_file():
        ziel.mkdir(parents=True, exist_ok=True)
        (ziel / "breaks.json").write_text(manifest_text())
    return neu


def report(name: str, y: np.ndarray) -> str:
    y = y.astype("float64")
    spec = np.abs(np.fft.rfft(y)) ** 2
    f = np.fft.rfftfreq(len(y), 1 / RATE)
    bands = ((20, 55), (55, 100), (100, 160), (160, 250), (250, 800), (800, 2500), (2500, 6000), (6000, 10000), (10000, 24000))
    share = " ".join(f"{lo}:{10 * np.log10(spec[(f >= lo) & (f < hi)].sum() / spec.sum() + 1e-12):6.1f}" for lo, hi in bands)
    rms = float(np.sqrt((y ** 2).mean()))
    peak = float(np.abs(y).max())
    return (f"{name:16s} {len(y) / RATE:5.2f} s  peak {20 * np.log10(peak):5.1f}  crest {20 * np.log10(peak / rms):4.1f}  lufs {M.lufs(_one(y)):6.1f}  "
            f"dc {y.mean():+.1e}  wrap {abs(y[0] - y[-1]):.3f}\n    {share}")


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="break_render")
    p.add_argument("--only", action="append", help="slug of a break without -a or -b")
    p.add_argument("--out", type=Path, default=FOLDER)
    p.add_argument("--report", action="store_true")
    a = p.parse_args(argv)
    for spec in BREAKS:
        if a.only and spec["slug"] not in a.only:
            continue
        for part in ("a", "b"):
            y = render(spec, part)
            schreibe_flac(y, a.out / f"{slug_of(spec, part)}.flac")
            if a.report:
                print(report(slug_of(spec, part), y), flush=True)
    a.out.mkdir(parents=True, exist_ok=True)
    (a.out / "breaks.json").write_text(manifest_text())
    return 0


if __name__ == "__main__":
    sys.exit(main())
