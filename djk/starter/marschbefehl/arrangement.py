"""The "Marschbefehl" arrangement: 576 bars (13.5 minutes) at 170 BPM, the way of the night in short. Deterministic.

    python3 -m starter.marschbefehl.arrangement <file>     write the project.json

Eighteen units of 32 bars, each with its own name, breaks and hands: something moves every eight bars (a high pass over the drums, an echo
throw, a filter ride on the bass, a fill), drops follow an eight bar build, and the sub never plays without the bass above it."""
from __future__ import annotations

import json
import math
import random
import sys
from pathlib import Path

from . import material as M
from . import sounds

# faders in dB; set against the recording of the night (section by section loudness, low end and spectrum)
TRACK_DB = {"drums": 0, "march": -4, "hats": -6, "breaka": -4, "breakb": -7, "voice": -7, "sub": 6, "lowline": -13, "reese": -10,
            "growl": -4, "dub": -4, "stab": -4, "pad": -15, "acid": -8, "rawline": -8, "drum_group": 0, "bass_group": 0}
MASTER_DB = -2.5
DUB_BASS_LIFT_DB = 4
LOW_CUT_HZ = {"reese": 150, "growl": 200, "stab": 320, "dub": 180, "pad": 220, "voice": 280}
# insert ids of those equalisers; 1 and 8 are the drum group, 7 is the echo return
EQ_SLOT = {"reese": 2, "growl": 3, "stab": 4, "dub": 5, "pad": 6, "voice": 9}
# presence over the mid: a bell on the voices the recording carries between 400 Hz and 2 kHz (Hz, dB)
PRESENCE = {"reese": (900, 6), "growl": (1100, 4), "stab": (1000, 5)}
# tone of the drum group as (band type, Hz, dB): body for the snare, the synthesised cymbals a little less sharp at 3.5 kHz and
# with more air
DRUM_TONE = ((0, 210, 3), (0, 3500, -2), (2, 9000, 3))
UNIT_BEATS = M.UNIT * M.BAR
# name, root (MIDI note of the sub), seed
UNITS = (
    ("Marching Orders", 31), ("Drumfunk", 31), ("First Halftime", 31), ("Roller", 31),
    ("Dub Valley", 28), ("Dub Valley: Breathe", 28), ("Jungle", 33), ("Jungle II", 33),
    ("Jump-Up", 29), ("Jump-Up II", 29), ("Liquid", 31), ("Liquid: Come Down", 31),
    ("Techstep", 28), ("Aggro", 28), ("Neurofunk", 29), ("Neurofunk: Deep Underground", 29),
    ("Last Drop", 31), ("Sunrise", 31),
)
TAKTE = len(UNITS) * M.UNIT
BEATS = TAKTE * M.BAR

# track key: name, colour, device, group
_REESE = {"k1": 0.42, "k2": 0.30, "k3": 0.167, "k4": 0.42, "k5": 0.85, "k6": 0.72, "k7": 0.5, "k9": 0.5, "k10": 0.15, "k11": 0.45,
          "k13": 1.0, "k14": 0.5, "k16": 0.5, "k18": 0.5, "k21": 0.65, "k22": 0.4, "k29": 0.667, "k32": 0.616, "k41": 0.795,
          "k42": 0.389, "k47": 0.75, "k51": 0.25, "k52": 0.384}
_SUB = {"k1": 0.299, "k2": 0.05, "k3": 0.071, "k4": 0.412, "k5": 0.5, "k6": 0.128, "k10": 0.0, "k14": 0.0, "k18": 0.9, "k19": 0.15,
        "k20": 0.717, "k21": 1.0, "k22": 0.436, "k23": 0.3, "k30": 0.288, "k32": 0.25, "k36": 0.27, "k37": 0.509, "k39": 0.509,
        "k43": 0.552, "k55": 0.749, "k56": 0.389, "k58": 0.384}
_STAB = {"k1": 0.424, "k2": 0.55, "k3": 0.667, "k4": 0.825, "k5": 0.0, "k6": 0.338, "k10": 0.6, "k11": 0.35, "k16": 0.561,
         "k18": 0.35, "k19": 0.37, "k20": 0.1, "k21": 0.374, "k22": 0.05, "k28": 0.3, "k31": 0.27, "k32": 0.509, "k34": 0.509,
         "k39": 0.616, "k45": 0.75, "k48": 0.25, "k50": 0.56, "k53": 0.2, "k59": 0.667, "k60": 0.8, "k62": 0.6, "k63": 0.55}
_ACID = {"accent": 0.9, "cutoff": 0.42, "decay": 0.32, "env_mod": 0.62, "lautstaerke": 0.85, "resonanz": 0.7, "wellenform": 0}


def _bk(graph: str, werte: dict | None = None) -> dict:
    return {"art": "intern", "name": "bk", "graph": graph, "parameter": dict(werte or {})}


def _kit(name: str) -> dict:
    return {"art": "intern", "name": "kit", "kit": name}


TRACKS = (
    ("drums", "Kick and Snare", "#e0563b", _kit(sounds.KIT), "g1"),
    ("march", "March", "#e08a3b", _kit(sounds.KIT), "g1"),
    ("hats", "Hats and Cymbals", "#e0c23b", _kit(sounds.KIT), "g1"),
    ("breaka", "Break A", "#d03b3b", _kit(sounds.CHOP1), "g1"),
    ("breakb", "Break B", "#a03b3b", _kit(sounds.CHOP2), "g1"),
    ("voice", "Voice", "#f0f0f0", _kit(sounds.KIT), None),
    ("sub", "Sub", "#3b5fe0", _bk("synth-mono", _SUB), "g2"),
    ("lowline", "Lowline", "#3b9be0", _bk("lowline-stimme"), "g2"),
    ("reese", "Reese", "#3bd0d0", _bk("synth-neuro", _REESE), "g2"),
    ("growl", "Growl", "#3be09b", _bk("synth-neuro"), "g2"),
    ("dub", "Dub Chords", "#9be03b", _bk("synth-poly"), None),
    ("stab", "Stab", "#c0e03b", _bk("synth-poly", _STAB), None),
    ("pad", "Pad", "#c03be0", _bk("juno-pad"), None),
    ("acid", "Acid 303", "#e03bc0", {"art": "intern", "name": "rb338", "parameter": _ACID}, None),
    ("rawline", "Rawline", "#e03b6b", _bk("rawline-stimme"), None),
)
SENDS = {"drums": {"r2": -24}, "march": {"r1": -20}, "hats": {"r1": -22}, "breaka": {"r1": -22}, "breakb": {"r1": -20},
         "voice": {"r1": -14, "r2": -18}, "reese": {"r1": -22, "r2": -26}, "growl": {"r1": -18, "r2": -22}, "dub": {"r1": -10, "r2": -12},
         "stab": {"r2": -14}, "pad": {"r1": -10}, "acid": {"r2": -16}, "rawline": {"r2": -20}}
_MIDI = 127


def _vel(v: float) -> int:
    return max(1, min(127, round(v * _MIDI)))


class Arrangement:
    def __init__(self):
        self.notes: dict[str, list] = {t[0]: [] for t in TRACKS}
        self.lanes: dict[tuple[str, str], dict[float, tuple[float, str | None]]] = {}
        self.base: dict[tuple[str, str], float] = {}

    # --- writing --------------------------------------------------------------------------------------------------------------------
    def note(self, track: str, beat: float, length: float, ton: int, vel: float):
        if 0 <= beat < BEATS:
            self.notes[track].append((round(beat, 4), round(min(length, BEATS - beat), 4), int(ton), _vel(vel)))

    def hit(self, track: str, beat: float, name: str, vel: float, length: float = 0.25):
        self.note(track, beat, length, sounds.NOTES[name], vel)

    def point(self, track: str, ziel: str, beat: float, value: float, form: str | None = None):
        self.lanes.setdefault((track, ziel), {})[round(beat, 4)] = (round(value, 4), form)

    def jump(self, track: str, ziel: str, beat: float, value: float):
        self.point(track, ziel, beat, value, "sprung")

    def ride(self, track: str, ziel: str, a: float, b: float, v0: float, v1: float):
        """From v0 at beat a to v1 at beat b, linear; before a the lane holds what it had."""
        self.jump(track, ziel, a, v0)
        self.point(track, ziel, b, v1)

    def throw(self, track: str, ziel: str, a: float, b: float, value: float):
        """Value `value` from beat a to b, then back to the base value of the lane."""
        rest = self.base[(track, ziel)]
        self.jump(track, ziel, a, value)
        self.jump(track, ziel, b, rest)

    # --- layers (bar numbers are absolute, 0-based) ----------------------------------------------------------------------------------
    def figure(self, track: str, bar: int, n: int, fig: str, root: int, vel: float, clip: float, octave: int = 0):
        bars = M.figure_bars(M.FIGURES.get(fig) or M.GROWLS.get(fig) or fig)
        for i in range(n):
            for off, length, semi in bars[i % len(bars)]:
                self.note(track, (bar + i) * 4 + off, length * clip, root + 12 * octave + semi, vel)

    def bass(self, bar: int, n: int, fig: str, root: int, reese: bool = True, vel: float = 1.0):
        """Sub and the bass above it: the same figure, the bass an octave up."""
        self.figure("sub", bar, n, fig, root, vel, 0.95)
        self.figure("lowline", bar, n, fig, root, vel, 0.95, 1)
        if reese:
            self.figure("reese", bar, n, fig, root, vel * 0.95, 0.95, 1)

    def reese_tone(self, bar: int, n: int, shape, step: float = 0.5):
        """Knob 1 (cutoff) of the Reese drawn by `shape(x)` with x 0..1 over the n bars."""
        a, b = bar * 4, (bar + n) * 4
        steps = int((b - a) / step)
        self.jump("reese", "geraet.k1", a, shape(0.0))
        for i in range(1, steps):
            self.point("reese", "geraet.k1", a + i * step, shape(i / steps))

    def drums(self, bar: int, n: int, kick: int = 0, ghosts: bool = False, rim: bool = False, gain: float = 1.0):
        for i in range(n):
            b = (bar + i) * 4
            for off, _ in M.grid(M.KICKS[kick][i % 2]):
                self.hit("drums", b + off, "bd:0", 0.95 * gain)
            for off, _ in M.grid(M.SNARE):
                self.hit("drums", b + off, "sd:2", 0.96 * gain)
                self.hit("drums", b + off, "sd:1", 0.6 * gain)
            if ghosts:
                for off, _ in M.grid(M.GHOSTS):
                    self.hit("drums", b + off, "sd:0", 0.2 * gain)
            if rim:
                for off, _ in M.grid(M.RIM):
                    self.hit("drums", b + off, "rim:0", 0.4 * gain)

    def half(self, bar: int, n: int, gain: float = 1.0):
        for i in range(n):
            b = (bar + i) * 4
            for off, _ in M.grid(M.HALF_KICK[i % 2]):
                self.hit("drums", b + off, "bd:0", 0.98 * gain)
            for off, _ in M.grid(M.HALF_SNARE):
                self.hit("drums", b + off, "sd:2", 0.95 * gain)
                self.hit("drums", b + off, "cp:2", 0.5 * gain)

    def march(self, bar: int, n: int, gain: float, gain_end: float | None = None):
        for i in range(n):
            b = (bar + i) * 4
            g = gain if gain_end is None else gain + (gain_end - gain) * i / max(1, n - 1)
            for s, v in enumerate(M.MARCH_VEL):
                self.hit("march", b + s / 4, "sd:1", v * g)
            for s in (0, 2):
                self.hit("march", b + s, "lt:1", 0.7 * g)
            if i % 4 == 3:
                for s in range(8):
                    self.hit("march", b + 3 + s / 8, "sd:1", 0.35 * g, 0.12)

    def hats(self, bar: int, n: int, oh: bool = True, sh: bool = False, rd: bool = False, gain: float = 1.0):
        for i in range(n):
            b = (bar + i) * 4
            if oh:
                for k, v in enumerate((0.26, 0.3, 0.26, 0.33)):
                    self.hit("hats", b + k + 0.5, "oh:1", v * gain)
            if sh:
                for s in range(16):
                    self.hit("hats", b + s / 4, "sh:1", (0.1, 0.04, 0.14, 0.05)[s % 4] * gain * 2.4, 0.12)
            if rd:
                for k in range(4):
                    self.hit("hats", b + k + 0.5, "rd:1", 0.3 * gain)

    def crash(self, bar: int, vel: float = 0.55):
        self.hit("hats", bar * 4, "cr:1", vel, 2.0)

    def fill(self, bar: int, kind: int):
        b = bar * 4
        if kind == 0:
            for i, v in enumerate((0.3, 0.4, 0.5, 0.6)):
                self.hit("march", b + 3 + i / 4, "sd:2", v)
        elif kind == 1:
            for i in range(8):
                self.hit("march", b + 2 + i / 8 * 2, "sd:1", 0.28 + i * 0.05, 0.12)
        elif kind == 2:
            for i, name in enumerate(("ht:1", "ht:1", "mt:1", "mt:1", "lt:1", "lt:1", "lt:1", "lt:1")):
                self.hit("march", b + 2 + i / 4, name, 0.55)
        else:
            for off, name in ((1.5, "sd:2"), (2.5, "sd:2"), (3.0, "sd:2"), (3.25, "sd:1"), (3.5, "sd:2"), (3.75, "sd:2")):
                self.hit("march", b + off, name, 0.45)

    def breaks(self, bar: int, n: int, name: str, wild: int, vel: float, seed: int, track: str | None = None):
        """Chopped break, eighth slices; `wild` 0 plays it straight, 1 and 2 swap eighths in from anywhere and stutter sixteenths."""
        kit, first = sounds.BREAK_SLICES[name]
        track = track or ("breaka" if kit == sounds.CHOP1 else "breakb")
        rng = random.Random(seed)
        bars = [list(range(i * 8, i * 8 + 8)) for i in range(4)]
        out = [bars[i % 4][:] for i in range(8)]
        for k in (1, 3, 5, 7) if wild < 2 else (1, 2, 3, 5, 6, 7):
            for _ in range(wild):
                i = rng.choice((0, 2, 4, 6))
                q = rng.choice((0, 2, 4, 6, 8, 12, 16, 18, 24, 28))
                out[k][i:i + 2] = [q, q + 1]
        for i in range(n):
            b = (bar + i) * 4
            slices = out[i % 8]
            for s, idx in enumerate(slices):
                stutter = wild > 1 and i % 4 == 3 and s >= 6 and rng.random() < 0.6
                for h in range(2 if stutter else 1):
                    self.note(track, b + s / 2 + h / 4, 0.25 if stutter else 0.5, first + idx, vel * (0.75 if h else 1.0))

    def dub(self, bar: int, n: int, root: int, which: int, vel: float = 0.9):
        hits = M.DUB_HITS[which % 3]
        for i in range(n):
            b = (bar + i) * 4
            for off, _ in M.grid(hits[i % 4]):
                for delay, share in ((0.0, 1.0), *M.DUB_ECHOES):
                    for c in M.DUB_CHORD:
                        self.note("dub", b + off + delay, 0.3, root + 24 + c, vel * share)

    def stab(self, bar: int, n: int, root: int, which: int, vel: float = 0.92):
        hits = M.STAB_HITS[which % 3]
        for i in range(n):
            for off, _ in M.grid(hits[i % 4]):
                for c in M.STAB_CHORD:
                    self.note("stab", (bar + i) * 4 + off, 0.4, root + 24 + c, vel)

    def pad(self, bar: int, n: int, root: int, vel: float = 0.7):
        for i in range(0, n, 2):
            for c in M.PAD_CHORDS[(i // 2) % 4]:
                self.note("pad", (bar + i) * 4, min(2, n - i) * 4 - 0.1, root + 24 + c, vel)

    def voice(self, bar: int, beat: float, name: str, vel: float = 0.9):
        self.hit("voice", bar * 4 + beat, name, vel, 2.0)

    def acid(self, bar: int, n: int, root: int, lines: str, vel: float = 0.8):
        bars = lines.split("|")
        for i in range(n):
            for s, tok in enumerate(bars[i % len(bars)].split()):
                if tok == ".":
                    continue
                semi = int(tok.strip("!^"))
                slide, accent = "^" in tok, "!" in tok
                self.note("acid", (bar + i) * 4 + s / 4, 0.32 if slide else 0.18, root + semi, 1.0 if accent else vel * 0.94)

    def rawline(self, bar: int, n: int, root: int, vel: float = 0.8):
        lines = (". . 0 . . 0 12! . . . 0! . . 0 . .", ". . 0 . . 0 12! . . . 0! . . 0 . 12!",
                 ". . 0 . . 0 12! . . . 0! . . 0 . .", ". . 0 . . 0 12! . 13! . 12! . 0! 12 15! 12!")
        for i in range(n):
            for s, tok in enumerate(lines[i % 4].split()):
                if tok != ".":
                    self.note("rawline", (bar + i) * 4 + s / 4, 0.2, root + 12 + int(tok.strip("!")), 1.0 if "!" in tok else vel)

    # --- hands --------------------------------------------------------------------------------------------------------------------
    def hand(self, bar: int, kind: str):
        """One movement over the last two bars of an eight bar phrase that ends with bar `bar + 1`."""
        a, b = bar * 4, (bar + 2) * 4
        if kind == "highpass":
            self.ride("g1", "insert.i1.b1/freq", a, b - 0.05, 30, 900)
            self.jump("g1", "insert.i1.b1/freq", b, 30)
        elif kind == "throw":
            for t in ("drums", "stab"):
                self.throw(t, "send.r2", a + 6, b, -7)
        elif kind == "filter":
            self.ride("reese", "geraet.k1", a, b - 0.5, 0.75, 0.12)
            self.jump("reese", "geraet.k1", b, 0.6)
        elif kind == "hall":
            for t in ("reese", "march", "breaka"):
                self.throw(t, "send.r1", a, a + 6, -6)
        elif kind == "pump":
            for k in range(8):
                self.jump("reese", "fader", a + k, TRACK_DB["reese"] - 14)
                self.jump("reese", "fader", a + k + 0.5, TRACK_DB["reese"])

    def hold(self, bar: int, root: int):
        """Four held bars in front of a section that has no eight bar build: the sub stops, the kick leaves after two bars, a short
        snare roll and the rising Reese carry it, the last beat stands."""
        self.march(bar, 2, 0.6, 0.75)
        for k in range(8):
            self.hit("drums", bar * 4 + k, "bd:0", 0.5 + k * 0.05)
        for i, (step, v) in enumerate(((0.25, 0.65), (0.125, 0.72))):
            b = (bar + 2 + i) * 4
            for k in range(int((3.0 if i else 4.0) / step)):
                self.hit("march", b + k * step, "sd:1", v * (0.7 + 0.3 * k * step / 4), step)
        for i in range(4):
            self.note("reese", (bar + i) * 4, 3.0 if i == 3 else 4.0, root + 12, 0.8 + i * 0.04)
        self.ride("reese", "geraet.k1", bar * 4, (bar + 4) * 4 - 1, 0.25, 0.95)
        self.jump("reese", "geraet.k1", (bar + 4) * 4, 0.6)
        self.ride("g1", "insert.i1.b1/freq", (bar + 2) * 4, (bar + 4) * 4 - 1, 30, 420)
        self.jump("g1", "insert.i1.b1/freq", (bar + 4) * 4, 30)
        self.voice(bar + 2, 2, "dont:0", 0.8)
        self.voice(bar + 3, 3, "dontbenice:0", 1.0)

    def build(self, bar: int, root: int):
        """Eight bars towards a drop: march, four on the floor growing, the snare roll doubles, the bass rises alone, the last beat holds."""
        self.march(bar, 4, 0.6, 0.9)
        for i in range(6):
            for k in range(4):
                self.hit("drums", (bar + i) * 4 + k, "bd:0", 0.42 + i * 0.08)
        for i, (step, v) in enumerate(((0.5, 0.45), (0.5, 0.55), (0.25, 0.65), (0.125, 0.72))):
            b = (bar + 4 + i) * 4
            end = 3.0 if i == 3 else 4.0
            for k in range(int(end / step)):
                self.hit("march", b + k * step, "sd:1", v * (0.7 + 0.3 * k * step / 4), step)
        for i in range(8):
            self.note("reese", (bar + i) * 4, 3.0 if i == 7 else 4.0, root + 12, 0.8 + i * 0.02)
        self.ride("reese", "geraet.k1", bar * 4, (bar + 8) * 4 - 1, 0.18, 0.95)
        self.jump("reese", "geraet.k1", (bar + 8) * 4, 0.6)
        self.ride("g1", "insert.i1.b1/freq", (bar + 4) * 4, (bar + 8) * 4 - 1, 30, 420)
        self.jump("g1", "insert.i1.b1/freq", (bar + 8) * 4, 30)
        for beat in (0, 2):
            self.voice(bar + 5, beat, "dont:0", 0.6)
        self.voice(bar + 6, 0, "dont:0", 0.75)
        self.voice(bar + 6, 2, "dont:0", 0.8)
        self.voice(bar + 7, 3, "dontbenice:0" if (bar // M.UNIT) % 2 else "dont:0", 1.0)


def _hands(a: Arrangement, start: int, rng: random.Random, kinds=("highpass", "throw", "filter", "hall", "pump")):
    picks = rng.sample(kinds, 3)
    for k, pos in enumerate((6, 14, 22)):
        a.hand(start + pos, picks[k])
        a.fill(start + pos + 1, (k + start // M.UNIT) % 4)


def _wave(lo: float, hi: float, cycles: float):
    return lambda x: lo + (hi - lo) * (0.5 - 0.5 * math.cos(2 * math.pi * cycles * x))


def compose() -> Arrangement:
    a = Arrangement()
    for t, sends in SENDS.items():
        for r, db in sends.items():
            a.base[(t, f"send.{r}")] = db
            a.jump(t, f"send.{r}", 0, db)
    a.base[("reese", "fader")] = TRACK_DB["reese"]
    a.jump("reese", "fader", 0, TRACK_DB["reese"])
    a.jump("g2", "fader", 0, TRACK_DB["bass_group"])   # the dub valley lifts the bass group (u_dub), the jungle drop takes it back
    a.jump("g1", "insert.i1.b1/freq", 0, 30)
    a.jump("reese", "geraet.k1", 0, _REESE["k1"])
    a.jump("acid", "geraet.cutoff", 0, 0.42)
    u = M.UNIT
    for i, (_, root) in enumerate(UNITS):
        s = i * u
        rng = random.Random(7000 + i)
        UNIT_PLAN[i](a, s, root, rng)
    return a


# --- the eighteen units ------------------------------------------------------------------------------------------------------------
def u_orders(a, s, root, rng):
    a.march(s, 8, 0.4, 0.75)
    a.march(s + 8, 8, 0.75)
    a.voice(s + 3, 3, "mbmarch:0")
    a.voice(s + 7, 2, "mbkeep:0")
    a.voice(s + 11, 0, "mbleft:0")
    a.voice(s + 11, 2, "mbright:0")
    a.voice(s + 15, 3, "mbwakeup:0")
    a.breaks(s + 8, 8, "jsa", 0, 0.5, 11)
    for k in range(8):
        a.note("reese", (s + 8 + k) * 4, 3.9, root + 12, 0.75)
    a.ride("reese", "geraet.k1", (s + 8) * 4, (s + 16) * 4, 0.15, 0.6)
    a.figure("sub", s + 8, 8, "0@16", root, 0.75, 0.98)
    a.drums(s + 16, 8, 0, gain=0.85)
    a.march(s + 16, 8, 0.45)
    a.bass(s + 16, 8, "dub", root)
    a.breaks(s + 16, 8, "jfa", 0, 0.62, 12)
    a.hats(s + 16, 8)
    a.crash(s + 16)
    a.hand(s + 14, "hall")
    a.hand(s + 22, "highpass")
    a.build(s + 24, root)


def u_drumfunk(a, s, root, rng):
    for k in range(3):   # the last eight bars are the build
        bar = s + k * 8
        a.breaks(bar, 8, "jfa", 2 if k else 1, 0.92, 20 + k)
        a.breaks(bar, 8, "jbt", 2, 0.5, 30 + k)
        a.drums(bar, 8, k % 3, ghosts=True, gain=0.8)
        if k % 2 == 0:
            a.crash(bar)
    a.bass(s, 24, "sparse", root, reese=False)
    a.figure("reese", s + 16, 8, "sparse", root, 0.85, 0.95, 1)
    a.reese_tone(s + 16, 8, lambda x: 0.3 + 0.5 * x)
    a.hats(s + 16, 8, oh=False, sh=True)
    a.voice(s + 7, 3, "dirty:0")
    a.voice(s + 15, 3, "mbmove:0")
    _hands(a, s, rng, ("highpass", "throw", "hall", "throw"))
    a.build(s + 24, root)
    a.bass(s + 24, 4, "sparse", root, reese=False)


def u_halftime(a, s, root, rng):
    a.crash(s, 0.7)
    a.voice(s, 0, "mblose:0")
    for k in range(4):
        bar = s + k * 8
        a.half(bar, 8)
        a.bass(bar, 8, "heavy" if k != 2 else "long", root)
        a.reese_tone(bar, 8, _wave(0.3, 0.92, (4, 8, 6, 12)[k]))
        a.stab(bar, 8, root, k)
        a.hats(bar, 8, oh=True, sh=k >= 2, rd=k == 3, gain=1.1)
        a.march(bar, 8, 0.45 if k < 3 else 0.55)
    a.breaks(s, 8, "tal", 0, 0.7, 39)
    a.breaks(s + 8, 8, "tal", 0, 0.8, 40)
    a.breaks(s + 16, 16, "tal", 1, 0.85, 41)
    a.dub(s + 16, 16, root, 0)
    a.figure("growl", s + 16, 16, "talk", root, 0.9, 0.9, 1)
    a.voice(s + 23, 2, "mbagain:0")
    _hands(a, s, rng, ("throw", "hall", "pump"))


def u_roller(a, s, root, rng):
    for k in range(4):
        bar = s + k * 8
        a.drums(bar, 8, 1, rim=k > 0)
        a.bass(bar, 8, "roll" if k != 2 else "gallop", root)
        a.reese_tone(bar, 8, _wave(0.55, 0.9, (2, 4, 1, 8)[k]))
        a.breaks(bar, 8, "jfb", 1 if k > 1 else 0, 0.82, 50 + k)
        a.hats(bar, 8, sh=k == 2, rd=k == 3)
        a.march(bar, 8, 0.24)
        a.crash(bar, 0.55 if k % 2 == 0 else 0.3)
        a.stab(bar, 8, root, k + 1, 0.8)
    a.breaks(s + 16, 16, "jfc", 1, 0.45, 55, "breakb")
    a.figure("growl", s + 8, 8, "answer", root, 0.9, 0.9, 1)
    a.figure("growl", s + 24, 8, "dense", root, 0.9, 0.9, 1)
    a.voice(s + 15, 3, "mbmarch:0")
    a.voice(s + 31, 3, "mbrun:0")
    _hands(a, s, rng)


def u_dub(a, s, root, rng):
    a.jump("g2", "fader", s * 4, TRACK_DB["bass_group"] + DUB_BASS_LIFT_DB)
    a.crash(s, 0.4)
    a.bass(s, 32, "deep", root, reese=False)
    a.pad(s, 32, root, 0.75)
    a.dub(s, 16, root, 1, 0.95)
    a.dub(s + 16, 16, root, 2, 0.95)
    for k in range(32):
        b = (s + k) * 4
        a.hit("drums", b, "bd:0", 0.95)
        if k >= 16:
            a.hit("drums", b + 2, "sd:2", 0.45)
        if k >= 8:
            for off, _ in M.grid(M.RIM):
                a.hit("drums", b + off, "rim:0", 0.36)
    a.hats(s + 8, 24, oh=False, sh=True, gain=0.6)
    a.march(s + 8, 24, 0.14, 0.3)
    a.breaks(s + 24, 8, "hall", 0, 0.5, 60)
    a.voice(s + 8, 0, "mbdown:0", 1.0)
    a.voice(s + 23, 2, "mbunder:0", 1.0)
    for pos in (6, 14, 22):
        for t in ("stab", "dub"):
            a.throw(t, "send.r2", (s + pos + 1) * 4, (s + pos + 2) * 4, -6)
    a.ride("pad", "geraet.k1", s * 4, (s + 32) * 4, 0.3, 0.7)


def u_breathe(a, s, root, rng):
    a.bass(s, 16, "deep", root, reese=False)
    a.pad(s, 16, root, 0.7)
    a.breaks(s, 8, "jfc", 0, 0.45, 61, "breaka")
    a.breaks(s + 8, 8, "jfc", 1, 0.55, 62, "breaka")
    a.drums(s + 8, 8, 0, rim=True, gain=0.6)
    a.figure("reese", s, 16, "deep", root, 0.7, 0.95, 1)
    a.reese_tone(s, 16, _wave(0.2, 0.45, 2))
    a.dub(s, 16, root, 0, 0.9)
    a.voice(s + 7, 0, "mbbreathe:0", 0.9)
    a.march(s + 16, 8, 0.5, 0.95)
    a.voice(s + 19, 3, "dont:0", 0.8)
    a.voice(s + 23, 3, "mbunder:0", 0.8)
    a.hand(s + 14, "highpass")
    a.build(s + 24, root)


def u_jungle(a, s, root, rng):
    a.jump("g2", "fader", s * 4, TRACK_DB["bass_group"])
    a.crash(s, 0.75)
    a.voice(s, 3, "dirty:0")
    for k in range(4):
        bar = s + k * 8
        a.bass(bar, 8, "jungle", root, reese=k >= 2)
        a.breaks(bar, 8, "jfa", 2, 0.95, 70 + k)
        a.breaks(bar, 8, "jfb", 2, 0.4 if k == 0 else 0.55, 75 + k)
        a.drums(bar, 8, k % 3, ghosts=k % 2 == 1, rim=k % 2 == 0, gain=0.82)
        a.hats(bar, 8, oh=True, sh=k >= 2)
        a.stab(bar, 8, root, k, 0.82)
        if k % 2 == 0:
            a.crash(bar)
    a.reese_tone(s + 16, 16, _wave(0.35, 0.7, 4))
    a.figure("growl", s + 16, 16, "talk", root, 0.85, 0.9, 1)
    a.dub(s, 32, root, 0, 0.9)
    a.voice(s + 15, 3, "mbmarch:0")
    _hands(a, s, rng, ("highpass", "throw", "hall"))


def u_jungle2(a, s, root, rng):
    for k in range(4):
        bar = s + k * 8
        a.bass(bar, 8, "jungle" if k % 2 == 0 else "stairs", root)
        a.reese_tone(bar, 8, _wave(0.3, 0.75, (2, 6, 4, 8)[k]))
        a.breaks(bar, 8, "jbt", 2, 0.95, 80 + k)
        a.breaks(bar, 8, "jfc", 1 + k % 2, 0.55, 85 + k, "breakb")
        a.drums(bar, 8, (k + 1) % 3, ghosts=True, gain=0.78)
        a.hats(bar, 8, oh=k % 2 == 0, rd=k >= 2)
        a.stab(bar, 8, root, k + 1, 0.85)
        a.march(bar, 8, 0.18 + k * 0.04)
    a.crash(s)
    a.voice(s + 7, 3, "mbmove:0")
    a.voice(s + 23, 2, "mbkeep:0")
    _hands(a, s, rng)


def u_jumpup(a, s, root, rng):
    a.crash(s, 0.75)
    a.voice(s, 0, "mbmove:0")
    for k in range(4):
        bar = s + k * 8
        a.bass(bar, 8, "hops", root)
        a.reese_tone(bar, 8, _wave(0.28, 0.95, (16, 32, 12, 24)[k]), 0.25)
        a.drums(bar, 8, 0, rim=k > 1)
        for i in range(8):
            for beat in (1, 3):
                a.hit("drums", (bar + i) * 4 + beat, "cp:2", 0.45)
        a.hats(bar, 8, sh=True)
        a.breaks(bar, 8, "jsa", 1, 0.62, 90 + k)
        a.breaks(bar, 8, "kel", 1, 0.66, 95 + k)
        if k % 2 == 0:
            a.crash(bar)
    a.figure("growl", s + 8, 8, "dense", root, 1.0, 0.8, 1)
    a.figure("growl", s + 24, 8, "talk", root, 1.0, 0.8, 1)
    a.voice(s + 15, 2, "mborder:0")
    _hands(a, s, rng, ("highpass", "throw", "pump"))


def u_jumpup2(a, s, root, rng):
    for k in range(3):
        bar = s + k * 8
        a.bass(bar, 8, "gallop" if k == 1 else "hops", root)
        a.reese_tone(bar, 8, _wave(0.32, 0.92, (24, 8, 32)[k]), 0.25)
        a.drums(bar, 8, 2, ghosts=k == 1)
        a.hats(bar, 8, sh=True, rd=k == 2)
        a.breaks(bar, 8, "jfb", 1, 0.72, 100 + k)
        a.breaks(bar, 8, "kel", 2, 0.5, 105 + k)
        a.rawline(bar, 8, root, 0.8)
        a.crash(bar, 0.45)
    a.stab(s, 24, root, 2, 0.8)
    a.voice(s + 7, 3, "dirty:0")
    a.voice(s + 15, 3, "mblose:0")
    a.hand(s + 6, "throw")
    a.hand(s + 14, "filter")
    a.hand(s + 22, "highpass")
    for bar, kind in ((7, 0), (15, 2), (23, 3)):
        a.fill(s + bar, kind)
    # pause: only the march, then the floor goes out and the break plays alone
    a.march(s + 24, 8, 0.6, 0.9)
    a.drums(s + 24, 4, 0, rim=True, gain=0.8)
    a.breaks(s + 28, 4, "jfb", 2, 0.8, 108)
    a.bass(s + 24, 4, "long", root)
    a.reese_tone(s + 24, 4, lambda x: 0.85 - 0.6 * x)
    a.voice(s + 31, 3, "mbbreathe:0")


def u_liquid(a, s, root, rng):
    a.crash(s, 0.5)
    for k in range(4):
        bar = s + k * 8
        a.bass(bar, 8, "deep" if k < 2 else "roll", root, reese=k >= 2)
        a.drums(bar, 8, k % 2, ghosts=k >= 1, gain=0.84)
        a.breaks(bar, 8, "hall", 0 if k < 2 else 1, 0.5, 110 + k)
        a.breaks(bar, 8, "jfa", 0, 0.34 + 0.06 * k, 115 + k)
        a.hats(bar, 8, oh=k < 2, sh=True, rd=k >= 2, gain=0.85)
        a.dub(bar, 8, root, k, 0.8)
    a.pad(s, 32, root, 0.8)
    a.reese_tone(s + 16, 16, _wave(0.2, 0.5, 4))
    a.voice(s + 8, 0, "mbbreathe:0", 0.8)
    a.ride("pad", "geraet.k1", s * 4, (s + 32) * 4, 0.45, 0.85)
    for pos in (6, 14, 22):
        a.fill(s + pos + 1, 1)
        a.throw("dub", "send.r2", (s + pos) * 4, (s + pos + 2) * 4, -6)


def u_comedown(a, s, root, rng):
    a.pad(s, 24, root, 0.75)
    a.bass(s, 16, "dub", root)
    a.reese_tone(s, 16, _wave(0.25, 0.6, 2))
    a.drums(s, 16, 1, rim=True, gain=0.82)
    a.breaks(s, 16, "jfc", 1, 0.55, 120, "breaka")
    a.breaks(s, 16, "jsa", 0, 0.4, 121)
    a.hats(s, 16, sh=True, gain=0.8)
    a.dub(s, 24, root, 2, 0.9)
    a.stab(s + 8, 8, root, 0, 0.7)
    a.voice(s + 7, 2, "mbdown:0")
    a.bass(s + 16, 8, "deep", root, reese=False)
    a.march(s + 16, 8, 0.3, 0.8)
    a.drums(s + 16, 8, 0, gain=0.6)
    a.hand(s + 6, "throw")
    a.hand(s + 14, "hall")
    a.hand(s + 22, "highpass")
    a.fill(s + 7, 1)
    a.build(s + 24, UNITS[12][1])


def u_techstep(a, s, root, rng):
    a.crash(s, 0.75)
    a.voice(s, 0, "mborder:0")
    acid = (". 0 0! 12! . 0 0! . . 0 12! . . 0 0! 12!|. 0 0! 12! . 0 0! . . 0 12! . . 0 0! 12!|"
            ". 0 0! 12! . 0 0! . . 0 12! . . 0 0! 12!|. 0 0! 12! . 0 0! . . 0 13! . . 12! 0! 12!")
    for k in range(4):
        bar, n = s + k * 8, 8 if k < 3 else 4
        a.bass(bar, n, "stomp", root)
        a.reese_tone(bar, n, _wave(0.45, 0.92, (8, 16, 6, 6)[k]), 0.25)
        a.drums(bar, n, 0 if k < 2 else 2, rim=False)
        a.march(bar, n, 0.42)
        a.hats(bar, n, rd=k > 1)
        a.breaks(bar, n, "jbt", 1, 0.5 if k == 0 else 0.62, 130 + k)
        a.breaks(bar, n, "tal", 1, 0.45, 135 + k)
        a.stab(bar, n, root, k)
        if k % 2 == 0:
            a.crash(bar)
    a.hold(s + 28, root)
    a.acid(s + 16, 16, root + 12, acid)
    a.ride("acid", "geraet.cutoff", (s + 16) * 4, (s + 32) * 4, 0.28, 0.66)
    a.figure("growl", s + 8, 8, "answer", root, 1.0, 0.9, 1)
    a.figure("growl", s + 24, 4, "talk", root, 1.0, 0.9, 1)
    a.voice(s + 15, 3, "mbmarch:0")
    _hands(a, s, rng, ("highpass", "throw", "hall", "pump"))


def u_aggro(a, s, root, rng):
    acid2 = ("0! . 12! 12^ 0 . 0! 12! . 0 12! . 0! 12^ 15! 12!|0! . 12! 12^ 0 . 0! 12! . 0 12! . 0! 12^ 13! 12!|"
             "0! . 12! 12^ 0 . 0! 12! . 0 12! . 0! 12^ 15! 12!|12! 12^ 0 12! 12^ 0 12! 12 13! 13^ 12 13! 15! 15! 12! 12!")
    a.crash(s, 0.75)
    for k in range(4):
        bar, n = s + k * 8, 8 if k < 3 else 4
        a.bass(bar, n, "hammer" if k % 2 == 0 else "gallop", root)
        a.reese_tone(bar, n, _wave(0.55, 0.95, (16, 8, 24, 16)[k]), 0.25)
        a.drums(bar, n, 2, ghosts=k % 2 == 1)
        for i in range(n):
            for beat in (1, 3):
                a.hit("drums", (bar + i) * 4 + beat, "cp:2", 0.5)
        a.breaks(bar, n, "kel", 2, 0.74, 140 + k)
        a.breaks(bar, n, "jbt", 2, 0.52, 145 + k)
        a.hats(bar, n, rd=True, sh=k >= 2)
        a.march(bar, n, 0.32)
        a.stab(bar, n, root, k + 1)
        a.crash(bar)
        if k < 3:
            a.voice(bar + 7, 3, ("dirty:0", "mborder:0", "dirty:0")[k])
    a.hold(s + 28, root)
    a.acid(s, 32, root + 12, acid2, 0.85)
    a.ride("acid", "geraet.cutoff", s * 4, (s + 16) * 4, 0.45, 0.7)
    a.ride("acid", "geraet.cutoff", (s + 16) * 4, (s + 32) * 4, 0.4, 0.78)
    _hands(a, s, rng, ("highpass", "throw", "pump", "hall"))


def u_neuro(a, s, root, rng):
    a.crash(s, 0.7)
    for k in range(4):
        bar = s + k * 8
        a.bass(bar, 8, "neuro", root)
        a.reese_tone(bar, 8, _wave(0.3, 0.98, (14, 22, 10, 28)[k]), 0.25)
        a.figure("growl", bar, 8, "neuro", root, 1.0, 0.85, 1)
        a.drums(bar, 8, 2, rim=True)
        a.breaks(bar, 8, "jfc", 1, 0.62, 150 + k, "breaka")
        a.breaks(bar, 8, "jsa", 1, 0.45, 155 + k)
        a.hats(bar, 8, oh=k % 2 == 0, rd=k % 2 == 1, sh=True)
        if k >= 2:
            a.rawline(bar, 8, root, 0.85)
        if k % 2 == 0:
            a.crash(bar)
    a.voice(s + 15, 2, "mblose:0")
    a.voice(s + 31, 3, "mbrun:0")
    _hands(a, s, rng)


def u_neuro2(a, s, root, rng):
    for k in range(2):
        bar = s + k * 8
        a.bass(bar, 8, "neuro" if k == 0 else "push", root)
        a.reese_tone(bar, 8, _wave(0.3, 0.95, (18, 26)[k]), 0.25)
        a.figure("growl", bar, 8, "neuro", root, 1.0, 0.85, 1)
        a.drums(bar, 8, k, ghosts=True)
        a.breaks(bar, 8, "jbt", 2, 0.7, 160 + k)
        a.breaks(bar, 8, "hall", 1, 0.4, 165 + k)
        a.hats(bar, 8, sh=True, rd=k == 1)
        a.rawline(bar, 8, root, 0.8)
        a.crash(bar, 0.5)
    a.half(s + 16, 8)
    a.bass(s + 16, 8, "heavy", root)
    a.reese_tone(s + 16, 8, _wave(0.35, 0.95, 5))
    a.dub(s + 16, 8, root, 1)
    a.stab(s + 16, 8, root, 1)
    a.breaks(s + 16, 8, "tal", 0, 0.6, 167)
    a.voice(s + 16, 0, "mbunder:0", 1.0)
    a.voice(s + 23, 2, "mbagain:0")
    a.hand(s + 6, "filter")
    a.hand(s + 14, "highpass")
    a.hand(s + 22, "throw")
    a.fill(s + 7, 1)
    a.fill(s + 15, 2)
    a.build(s + 24, UNITS[16][1])


def u_last(a, s, root, rng):
    acid = "0! . 12! 12^ 0 . 0! 12! . 0 12! . 0! 12^ 15! 12!|. 0 0! 12! . 0 0! . . 0 12! . . 0 0! 12!"
    a.voice(s, 0, "mbagain:0")
    for k in range(4):
        bar = s + k * 8
        a.bass(bar, 8, ("gallop", "roll", "gallop", "hammer")[k], root)
        a.reese_tone(bar, 8, _wave(0.55, 0.95, (4, 2, 8, 16)[k]), 0.25)
        a.drums(bar, 8, k % 3, ghosts=k % 2 == 1, rim=k % 2 == 0)
        a.breaks(bar, 8, ("jfa", "jfb", "jbt", "jfa")[k], 1 + k // 2, 0.84, 170 + k)
        a.breaks(bar, 8, ("jsa", "kel", "jsa", "tal")[k], 1, 0.46, 175 + k)
        a.hats(bar, 8, sh=k >= 1, rd=k >= 2)
        a.march(bar, 8, 0.3)
        a.stab(bar, 8, root, k)
        a.figure("growl", bar, 8, ("answer", "talk", "dense", "talk")[k], root, 0.95, 0.9, 1)
        a.crash(bar, 0.6)
    a.acid(s + 16, 16, root + 12, acid, 0.82)
    a.ride("acid", "geraet.cutoff", (s + 16) * 4, (s + 32) * 4, 0.4, 0.75)
    a.voice(s + 15, 3, "mbmarch:0")
    a.voice(s + 31, 3, "mbmove:0")
    _hands(a, s, rng)


def u_sunrise(a, s, root, rng):
    a.crash(s, 0.5)
    a.bass(s, 16, "roll", root)
    a.reese_tone(s, 24, lambda x: 0.8 - 0.6 * x)
    a.drums(s, 8, 1, rim=True)
    a.drums(s + 8, 8, 0, gain=0.9)
    a.breaks(s, 16, "jfa", 0, 0.7, 180)
    a.hats(s, 16, sh=True, gain=0.8)
    a.march(s, 16, 0.25, 0.4)
    a.pad(s + 8, 24, root, 0.8)
    a.dub(s + 8, 16, root, 1, 0.85)
    a.bass(s + 16, 8, "long", root)
    a.half(s + 16, 8, 0.85)
    a.march(s + 16, 8, 0.45)
    a.bass(s + 24, 4, "deep", root, reese=False)
    a.march(s + 24, 7, 0.55, 0.3)
    a.voice(s + 7, 2, "mbbreathe:0", 0.8)
    a.voice(s + 23, 0, "mbdown:0", 0.8)
    a.hit("drums", (s + 31) * 4, "bd:0", 0.9)
    a.hit("drums", (s + 31) * 4, "sd:2", 0.8)
    a.voice(s + 31, 2, "mbdismissed:0", 1.0)
    a.hand(s + 6, "hall")
    a.hand(s + 14, "throw")


UNIT_PLAN = (u_orders, u_drumfunk, u_halftime, u_roller, u_dub, u_breathe, u_jungle, u_jungle2, u_jumpup, u_jumpup2, u_liquid, u_comedown,
             u_techstep, u_aggro, u_neuro, u_neuro2, u_last, u_sunrise)


# --- the project -------------------------------------------------------------------------------------------------------------------
HALL = {"an": True, "decay": 0.62, "fahne": 0.66667, "groesse": 0.55, "highcut": 0.6, "pre": 0.04, "tief": 0.5658}
ECHO_WERTE = {"k1": 0.3, "k2": 0.6, "k3": 0.5, "k4": 0.5, "k5": 0.5, "k6": 0.5, "k7": 0.5, "k8": 0.5}


def _num(x):
    if isinstance(x, float) and x == int(x):
        return int(x)
    if isinstance(x, dict):
        return {k: _num(v) for k, v in x.items()}
    if isinstance(x, list):
        return [_num(v) for v in x]
    return x


def _one_voice(notes: list) -> list:
    """No two notes of one key overlap: the earlier one ends where the later one starts; equal starts keep the louder."""
    by_key: dict[int, dict[float, tuple]] = {}
    for n in notes:
        old = by_key.setdefault(n[2], {}).get(n[0])
        if old is None or n[3] > old[3]:
            by_key[n[2]][n[0]] = n
    out = []
    for starts in by_key.values():
        ordered = [starts[b] for b in sorted(starts)]
        for i, (beat, length, ton, vel) in enumerate(ordered):
            if i + 1 < len(ordered) and beat + length > ordered[i + 1][0]:
                length = round(ordered[i + 1][0] - beat, 4)
            out.append((beat, length, ton, vel))
    return sorted(out)


def _lanes(a: Arrangement, owner: str, counter: list) -> list:
    out = []
    for (t, ziel), points in sorted(a.lanes.items()):
        if t != owner:
            continue
        pts = []
        for beat in sorted(points):
            value, form = points[beat]
            p = {"beat": beat, "wert": value}
            if form:
                p["form"] = form
            pts.append(p)
        out.append({"id": f"a{counter[0]}", "ziel": ziel, "punkte": pts})
        counter[0] += 1
    return out


def build_project(a: Arrangement | None = None, parts: list[tuple[str, int]] | None = None, title: str = "Marschbefehl") -> dict:
    """The project of the composed arrangement; `parts` (name, bars) cuts it into named clips and markers (default: the units)."""
    a = a or compose()
    parts = parts or [(name, M.UNIT) for name, _ in UNITS]
    spans, start = [], 0
    for name, bars in parts:
        spans.append((name, start * M.BAR, (start + bars) * M.BAR))
        start += bars
    total = start * M.BAR
    lane_id, note_id, clip_id = [1], 1, 1
    tracks = []
    for nr, (key, name, colour, device, group) in enumerate(TRACKS, 1):
        notes = _one_voice(a.notes[key])
        clips = []
        for unit_name, lo, hi in spans:
            inside = []
            for beat, length, ton, vel in notes:
                if lo <= beat < hi:
                    inside.append({"id": f"n{note_id}", "beat": round(beat - lo, 4), "laenge": round(min(length, hi - beat), 4),
                                   "ton": ton, "vel": vel})
                    note_id += 1
            if inside:
                clips.append({"id": f"c{clip_id}", "art": "midi", "name": unit_name, "start_beat": lo, "laenge_beats": hi - lo,
                              "noten": inside})
                clip_id += 1
        s = {"id": f"s{nr}", "nr": nr, "name": name, "farbe": colour, "art": "instrument", "geraet": device,
             "fader_db": TRACK_DB[key], "pan": 0, "mute": False, "solo": False, "clips": clips}
        if group:
            s["ausgang"] = {"art": "gruppe", "id": group}
        if key in SENDS:
            s["sends"] = [{"id": r, "db": db} for r, db in SENDS[key].items()]
        lanes = _lanes(a, key, lane_id)
        if lanes:
            s["automation"] = lanes
        if key in LOW_CUT_HZ:
            slot = EQ_SLOT[key]
            bell = PRESENCE.get(key)
            s["inserts"] = [_eq(f"i{slot}", slot, LOW_CUT_HZ[key], ((0, *bell),) if bell else ())]
        tracks.append(s)
    groups = [
        {"id": "g1", "nr": 1, "name": "Drums", "farbe": "#e0563b", "fader_db": TRACK_DB["drum_group"], "pan": 0, "mute": False,
         "solo": False, "gefaltet": False, "inserts": [_eq("i1", 1, 30, DRUM_TONE), _comp("i8", 1)],
         "automation": _lanes(a, "g1", lane_id)},
        {"id": "g2", "nr": 2, "name": "Bass", "farbe": "#3b5fe0", "fader_db": TRACK_DB["bass_group"], "pan": 0, "mute": False,
         "solo": False, "gefaltet": False},
    ]
    markers = [{"id": f"m{i + 1}", "beat": lo, "name": name} for i, (name, lo, _) in enumerate(spans)]
    return {
        "format": "cypherdj-projekt/4", "name": title, "rev": 1, "wiedergabe_rev": 1, "tempo_bpm": M.BPM, "taktart": [4, 4],
        "loop": {"an": False, "von_beat": 0, "bis_beat": total},
        "metronom": {"an": False, "pegel_db": -12, "ziel": "master"},
        "spuren": tracks, "gruppen": groups,
        "returns": [
            {"id": "r1", "nr": 1, "name": "Hall", "farbe": "#3bc0e0", "fader_db": 0, "pan": 0, "mute": False, "solo": False, "hall": HALL},
            {"id": "r2", "nr": 2, "name": "Echo", "farbe": "#e03b9b", "fader_db": 0, "pan": 0, "mute": False, "solo": False,
             "hall": {**HALL, "an": False},
             "inserts": [{"id": "i7", "art": "bk", "graph": "fx-delay-sync", "slot": 1, "an": True, "werte": ECHO_WERTE}]},
        ],
        "master": {"fader_db": MASTER_DB},
        "marker": markers,
        "naechste_id": {"spur": len(tracks) + 1, "clip": clip_id, "gruppe": 3, "lane": lane_id[0], "return": 3, "insert": 10,
                        "marker": len(markers) + 1},
        "naechste_noten_id": note_id,
    }


# (type, frequency) of the eight EQ bands at rest, as insertVorgabe('eq') in model_types.ts gives them (a test compares)
_EQ_BANDS = ((3, 30), (1, 100), (0, 250), (0, 800), (0, 2500), (0, 6000), (2, 10000), (4, 18000))


def _eq(ident: str, slot: int, low_cut_hz: float, extra: tuple = ()) -> dict:
    """An EQ with its first band as a low cut; `extra` (type, Hz, dB) goes onto bands 2 upwards, every other band off."""
    values: dict = {"out": 0, "propq": 0}
    for i, (kind, rest) in enumerate(_EQ_BANDS, 1):
        values.update({f"b{i}/an": 0, f"b{i}/typ": kind, f"b{i}/freq": rest, f"b{i}/gain": 0, f"b{i}/q": 0.707, f"b{i}/steil": 0,
                       f"b{i}/platz": 0})
    values.update({"b1/an": 1, "b1/freq": low_cut_hz})
    for band, (kind, freq, gain) in enumerate(extra, 2):
        values.update({f"b{band}/an": 1, f"b{band}/typ": kind, f"b{band}/freq": freq, f"b{band}/gain": gain})
    return {"id": ident, "art": "eq", "slot": slot, "an": True, "werte": values}


# the compressor over the drum group, the parameters as insert_key.ts names them (glue and auto off are not written)
_COMP = {"schwelle": -20, "ratio": 3, "knie": 6, "attack": 12, "release": 90, "makeup": 3, "mix": 1, "schp": 90}


def _comp(ident: str, slot: int) -> dict:
    return {"id": ident, "art": "komp", "slot": slot, "an": True, "werte": dict(_COMP)}


def text() -> str:
    """The file as model.ts writes it: keys sorted deep, one space of indent, a final newline."""
    return json.dumps(_num(build_project()), indent=1, sort_keys=True, ensure_ascii=False) + "\n"


def main(argv: list[str] | None = None) -> int:
    argv = sys.argv[1:] if argv is None else argv
    if len(argv) != 1:
        print("usage: python3 -m starter.marschbefehl.arrangement <project.json>", file=sys.stderr)
        return 2
    Path(argv[0]).write_text(text())
    return 0


if __name__ == "__main__":
    sys.exit(main())
