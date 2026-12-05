#!/usr/bin/env python3
"""Builds the Cypher Nine Rooms device `fx-hall-typen`: one reverb engine with nine room characters and a small channel strip around it (two delay
lines, compressor, four equalisers, lo-fi), built from existing blocks only, with its panel.

Structure (all existing node kinds, none added), per side s in l, r:
  input -> Input gain (dB) -> [compressor, Pre position] -> Pre-EQ (fixed low cut) -+-> two delay lines (`leitung`, loop through a fixed Delay-EQ)
                                                                                    |      Delay Position Pre: the echoes are added to the reverb input,
                                                                                    |                     Post: added to the reverb return, Off: silent
                                                                                    +-> pre-delay (`leitung`, 0..2000 ms) -+-> `multitap` (early reflections)
                                                                                                                           +-> `fdn` (late tail, wet only)
  early * Early Level + late * Tail Level -> Reverb-EQ (fixed shelves) -> + Post echoes -> Post-EQ (low shelf, bell, high shelf, knobs)
  -> Lo-Fi (crossfade to a bit and rate reduced copy) -> [compressor, Post position] -> soft limit (wet signal only)
  out: (dry * (1 - Mix) + wet * Mix) * Output gain; nothing nonlinear sits on the dry path, so Mix 0 at Input and Output 0 dB is the input

The nine rooms are nine parameter sets of one structure, picked by two controls: Type (Hall, Chamber, Room, Plate, Ambience) and Variant (1, 2; Ambience
has one): the size factor, the damping corner and the low band decay of the network, the line modulation, the number and the span of the early
reflections, the level offsets of early and late part and a built-in tail delay (removed with Predelay On off). All tables are in `TYPEN` below.
Room Size glides: the Size knob goes through six one-pole smoothers (0 .. 20 s) and the Glide knob morphs between them, so moving Room Size moves
the line lengths of the network and the tail shifts in pitch while it moves. Mod Depth / Mod Rate swing the size by up to 6 %.

Knobs: the 31 of the rebuild document without Comp Knee (the compressor block takes its knee as a fixed value), plus its four switch controls and the
Variant selector: 35 in all. The ranges are chosen, not measured; the document gives none for most of them. Run after changing the tables:
python3 build_reverb_types.py   (writes demos/ and paneele/, deterministic).
"""
import pathlib

from build_modulation import graph, knob, panel, regler, schreibe

HIER = pathlib.Path(__file__).parent

# semitones per dB: 12 * log2(10) / 20, so `transponiere` (hz 1) is a gain of 10^(dB/20)
DB_ZU_ST = 1.9931535
# semitones per decade: 12 * log2(10), so `transponiere` (hz a) is a * 10^x for x in decades
DEKADE_ST = 39.863137
EPS = 1e-6
# the network decays about 15 % faster than its `decay` input says when measured the Schroeder way (tests/fx_hall_typen.rs), see fx-hall-stereoraum
DECAY_EICH = 1.17
# the six smoothing times of the Glide morph (s), the knob positions 0, .2, .4, .6, .8, 1 of Glide 0 .. 20 s with its middle value at 2 s
GLEITZEITEN = [0.0, 0.8, 1.6, 5.6, 12.8, 20.0]
# size swing at Mod Depth 1 (fraction of the line lengths) and the share of Mod Depth that goes to the line modulation of the network
GROESSE_HUB = 0.06
MOD_ANTEIL = 0.4

# the nine rooms. Per parameter: [Hall, Chamber, Room, Plate, Ambience] for Variant 1, then [Hall, Chamber, Room, Plate] for Variant 2.
# sz: size factor; hoch: damping corner of the network (Hz); tief: low band decay factor; mod: line modulation 0..1; taps: early reflections at
# Diffusion 0.5 before scaling; laenge: span of the early reflections (ms); er / spaet: level offset of early and late part (dB); eingebaut: built-in
# tail delay (ms, gone with Predelay On off); dk: calibration of the decay time
TYPEN = {
    "sz":        ([1.30, 0.90, 0.55, 0.80, 0.35], [1.60, 1.10, 0.70, 0.70]),
    "hoch":      ([5000.0, 4500.0, 3500.0, 12000.0, 7000.0], [4000.0, 5500.0, 6000.0, 9000.0]),
    "tief":      ([1.10, 1.00, 0.80, 0.70, 0.60], [1.30, 1.20, 0.90, 0.80]),
    "mod":       ([0.25, 0.20, 0.10, 0.50, 0.10], [0.35, 0.30, 0.15, 0.60]),
    "taps":      ([12.0, 10.0, 8.0, 24.0, 10.0], [16.0, 14.0, 6.0, 28.0]),
    "laenge":    ([85.0, 60.0, 35.0, 25.0, 30.0], [110.0, 75.0, 45.0, 20.0]),
    "er":        ([-8.0, -6.0, -3.0, -14.0, 4.0], [-10.0, -8.0, -2.0, -16.0]),
    "spaet":     ([0.0, -1.0, -3.0, 0.0, -7.0], [0.0, -1.0, -2.0, 0.0]),
    "eingebaut": ([20.0, 12.0, 6.0, 0.0, 0.0], [30.0, 18.0, 8.0, 4.0]),
    # decay factor: the room's damping shortens the measured RT60, the factor puts it back on the Decay knob (tests/fx_hall_typen.rs)
    "dk":        ([1.05, 1.07, 1.25, 1.10, 1.30], [1.00, 1.00, 1.10, 1.10]),
}
FAMILIEN = ["Hall", "Chamber", "Room", "Plate", "Ambience"]


def schalter(cid, label, k, **w):
    return {"id": cid, "type": "switch", "label": label, "bind": {"param": f"k{k}"}, "default": 0, **w}


def wahl_steuerung(cid, label, k, optionen, **w):
    return {"id": cid, "type": "selector", "label": label, "bind": {"param": f"k{k}"}, "options": optionen, **w}


class Bau:
    """Collects nodes and edges."""

    def __init__(self):
        self.kn, self.kt = [], []

    def n(self, *knoten):
        self.kn.extend(knoten)

    def e(self, von, nach):
        self.kt.append({"von": von, "nach": nach})

    def mul(self, kid, a, b=None, wert=None):
        """`kid` = a * b (both ports) or a * wert."""
        self.n({"id": kid, "art": "mul"} if wert is None else {"id": kid, "art": "mul", "b": wert})
        self.e(a, f"{kid}.a")
        if b is not None:
            self.e(b, f"{kid}.b")
        return f"{kid}.aus"

    def add(self, kid, a, b=None, wert=None):
        self.n({"id": kid, "art": "add"} if wert is None else {"id": kid, "art": "add", "b": wert})
        self.e(a, f"{kid}.a")
        if b is not None:
            self.e(b, f"{kid}.b")
        return f"{kid}.aus"

    def db_gain(self, kid, quelle, aus_unten=None):
        """Linear gain of a dB value. With `aus_unten` (a dB value, the bottom of the knob) the gain is exactly 0 there:
        (10^(dB/20) - lo) / (1 - lo)."""
        self.mul(f"{kid}st", quelle, wert=DB_ZU_ST)
        self.n({"id": kid, "art": "transponiere", "hz": 1})
        self.e(f"{kid}st.aus", f"{kid}.st")
        if aus_unten is None:
            return f"{kid}.aus"
        lo = 10 ** (aus_unten / 20)
        t = self.add(f"{kid}o", f"{kid}.aus", wert=-lo)
        return self.mul(f"{kid}n", t, wert=1 / (1 - lo))

    def tabelle(self, name, blende=150):
        """The two-stage lookup of one row of TYPEN: Type picks the family (5 positions) in two selectors, Variant picks between them.
        Returns the port of the value. The first four family values are shared with Variant 2 only for Ambience (one node)."""
        a, b = TYPEN[name]
        ids_a, ids_b = [], []
        for i, v in enumerate(a):
            self.n({"id": f"{name}a{i}", "art": "konst", "wert": v})
            ids_a.append(f"{name}a{i}")
        for i, v in enumerate(b):
            self.n({"id": f"{name}b{i}", "art": "konst", "wert": v})
            ids_b.append(f"{name}b{i}")
        ids_b.append(ids_a[4])   # Ambience has no second variant
        for suffix, ids in (("a", ids_a), ("b", ids_b)):
            self.n({"id": f"{name}{suffix}", "art": "wahl", "n": 5, "blende": blende})
            for i, k in enumerate(ids):
                self.e(f"{k}.aus", f"{name}{suffix}.e{i + 1}")
            self.e("fam.aus", f"{name}{suffix}.wahl")
        self.n({"id": f"{name}v", "art": "wahl", "n": 2, "blende": blende})
        self.e(f"{name}a.aus", f"{name}v.e1")
        self.e(f"{name}b.aus", f"{name}v.e2")
        self.e("var.aus", f"{name}v.wahl")
        return f"{name}v.aus"

    def drei(self, kid, e1, e2, e3, wahl, blende=30):
        """Three-way selector (knob positions 0, 0.5, 1 are the zones Pre, Off, Post)."""
        self.n({"id": kid, "art": "wahl", "n": 3, "blende": blende})
        for i, q in enumerate((e1, e2, e3)):
            self.e(q, f"{kid}.e{i + 1}")
        self.e(wahl, f"{kid}.wahl")
        return f"{kid}.aus"


def hall_typen():
    namen = {1: "Type", 2: "Variant", 3: "Decay", 4: "Room Size", 5: "Glide", 6: "Mod Depth", 7: "Mod Rate", 8: "Lo-Fi", 9: "Predelay",
             10: "Diffusion", 11: "Early Level", 12: "Tail Level", 13: "Mix", 14: "Input", 15: "Output", 16: "Delay Left", 17: "Delay Right",
             18: "Delay Level", 19: "Delay Feedback", 20: "Delay Position", 21: "Comp Position", 22: "Comp Threshold", 23: "Comp Ratio",
             24: "Comp Attack", 25: "Comp Release", 26: "Comp Gain", 27: "EQ Low Gain", 28: "EQ Low Freq", 29: "EQ Mid Gain",
             30: "EQ Mid Freq", 31: "EQ Mid Q", 32: "EQ High Gain", 33: "EQ High Freq", 34: "Predelay On", 35: "Diffusion On"}
    b = Bau()
    b.n({"id": "ein", "art": "eingang"}, {"id": "aus", "art": "ausgang"},
        regler(1, "fam", min=0, max=1),
        regler(2, "var", min=0, max=1, mitte=EPS),
        regler(3, "decay", min=0.2, max=30, log=1, mitte=2),
        regler(4, "size", min=0, max=1, mitte=0.5),
        # Glide is read twice: seconds for the panel (the first node) and the plain knob position for the morph over the smoothers
        regler(5, "gl", min=0, max=1),
        regler(6, "mdep", min=0, max=1, mitte=0.3),
        regler(7, "mrate", min=0.02, max=5, log=1, mitte=0.5),
        regler(8, "lofi", min=0, max=1, mitte=EPS),
        regler(9, "pre", min=0, max=2000, mitte=20),
        regler(10, "dif", min=0, max=1, mitte=0.5),
        regler(11, "egk", min=-60, max=6, mitte=-6),
        regler(12, "tgk", min=-60, max=6, mitte=0),
        regler(13, "mix", min=0, max=1, mitte=0.3),
        regler(14, "inp", min=-24, max=6, mitte=0),
        regler(15, "out", min=-24, max=6, mitte=0),
        regler(16, "dtl", min=0, max=1000),
        regler(17, "dtr", min=0, max=1000),
        regler(18, "dlv", min=-60, max=0, mitte=-12),
        regler(19, "dfb", min=-0.9, max=0.9),
        regler(20, "dpos", min=0, max=1),
        regler(21, "cpos", min=0, max=1),
        regler(22, "cth", min=-60, max=0, mitte=-18),
        # Ratio is read twice: R for the panel (the first node) and 1 / R for the slope of the compressor (the same knob position, inverted range)
        regler(23, "crat", min=1, max=100, log=1, mitte=4),
        regler(23, "cinv", min=1, max=0.01, log=1, mitte=0.25),
        regler(24, "cat", min=0.1, max=200, log=1, mitte=10),
        regler(25, "crel", min=5, max=2000, log=1, mitte=120),
        regler(26, "cg", min=-12, max=12, mitte=0),
        regler(27, "lg", min=-18, max=18, mitte=0),
        regler(28, "lf", min=20, max=1000, log=1, mitte=120),
        regler(29, "mg", min=-18, max=18, mitte=0),
        regler(30, "mf", min=200, max=8000, log=1, mitte=1000),
        regler(31, "mq", min=0.2, max=10, log=1, mitte=1),
        regler(32, "hg", min=-18, max=18, mitte=0),
        regler(33, "hf", min=1000, max=16000, log=1, mitte=6000),
        # the two switches that are on at the start: the middle value sits just below 1 (the panel switch sets 0 or 1)
        regler(34, "pdon", min=0, max=1, mitte=1 - EPS),
        regler(35, "dfon", min=0, max=1, mitte=1 - EPS))
    b.n({"id": "nul", "art": "konst", "wert": 0.0})

    gi = b.db_gain("gi", "inp.aus")
    go = b.db_gain("go", "out.aus")
    eg = b.db_gain("eg", "egk.aus", -60)
    tg = b.db_gain("tg", "tgk.aus", -60)
    dg = b.db_gain("dg", "dlv.aus", -60)
    cg = b.db_gain("cgn", "cg.aus")

    # --- the nine rooms: one lookup per row of TYPEN
    t = {name: b.tabelle(name) for name in TYPEN}
    ter = b.db_gain("ter", t["er"])
    tsp = b.db_gain("tsp", t["spaet"])

    # --- Room Size and Glide: size 0..1 -> six smoothers -> morph by the Glide knob -> 0.3 * 10^size, times the size factor of the room
    b.n({"id": "gw", "art": "wahl", "n": 6, "modus": 1, "norm": 1})
    # the smoothers hold the distance from the middle size (0.5), so a freshly loaded device sits at its start size at once and only later moves glide
    szm = b.add("szm", "size.aus", wert=-0.5)
    for i, z in enumerate(GLEITZEITEN):
        b.n({"id": f"gz{i}", "art": "glatt", "zeit": z})
        b.e(szm, f"gz{i}.x")
        b.e(f"gz{i}.aus", f"gw.e{i + 1}")
    b.e("gl.aus", "gw.wahl")
    gwp = b.add("gwp", "gw.aus", wert=0.5)
    b.mul("gst", gwp, wert=DEKADE_ST)
    b.n({"id": "gs", "art": "transponiere", "hz": 0.3})
    b.e("gst.aus", "gs.st")
    gr = b.mul("gr", "gs.aus", t["sz"])
    # the size swings by Mod Depth * 6 % at Mod Rate
    b.n({"id": "mlfo", "art": "lfo", "form": 0})
    b.e("mrate.aus", "mlfo.rate")
    sw = b.mul("sw1", "mlfo.aus", "mdep.aus")
    sw = b.mul("sw2", sw, wert=GROESSE_HUB)
    sw = b.add("sw3", sw, wert=1)
    gf = b.mul("gf", gr, sw)

    # --- tail parameters: line modulation (Mod Depth plus the room's own, zero with Diffusion On off), decay, built-in delay (zero with Predelay On off)
    md = b.mul("md1", "mdep.aus", wert=MOD_ANTEIL)
    md = b.add("md2", md, t["mod"])
    md = b.mul("md3", md, "dfon.aus")
    dc = b.mul("dc0", "decay.aus", wert=DECAY_EICH)
    dc = b.mul("dc", dc, t["dk"])
    bi = b.mul("bi", t["eingebaut"], "pdon.aus")
    pe = b.mul("pe", "pre.aus", "pdon.aus")
    # early reflections: taps = room taps * (0.4 + 1.2 Diffusion), 3 with Diffusion On off
    tp = b.mul("tp1", "dif.aus", wert=1.2)
    tp = b.add("tp2", tp, wert=0.4)
    tp = b.mul("tp3", tp, t["taps"])
    tp = b.add("tp4", tp, wert=-3)
    tp = b.mul("tp5", tp, "dfon.aus")
    tp = b.add("tp6", tp, wert=3)
    egain = b.mul("egain", eg, ter)
    tgain = b.mul("tgain", tg, tsp)

    # --- compressor curve: slope 1 - 1/R = (R - 1) / R, from the ratio knob (shown) and its twin on the same number that runs 1 .. 0.01 (1 / R)
    r1 = b.add("cr1", "crat.aus", wert=-1)
    cf = b.mul("cf", r1, "cinv.aus")

    # --- the stages of the signal
    b.n({"id": "q_pre", "art": "eq", "t1": 5, "f1": 60.0},
        {"id": "q_del", "art": "eq", "t1": 5, "f1": 150.0, "t2": 6, "f2": 5000.0},
        {"id": "q_rev", "art": "eq", "t1": 2, "f1": 250.0, "g1": -2.0, "t2": 3, "f2": 6000.0, "g2": -3.0},
        {"id": "q_pos", "art": "eq", "t1": 2, "t2": 1, "t3": 3},
        {"id": "f", "art": "fdn", "mix": 1.0, "pre": 0.0},
        {"id": "mt", "art": "multitap", "spread": 0.3, "taper": -0.5, "breite": 1.0, "fb": 0.0, "mix": 1.0, "max": 200.0})
    for nm in ("cp", "cq"):
        b.n({"id": nm, "art": "kennlinie", "knie": 6.0, "daempf_max": 40.0, "gain_max": 0.0})
        b.e(cf, f"{nm}.funktion")
        b.e("cth.aus", f"{nm}.schwelle")
        b.e("cat.aus", f"{nm}.attack")
        b.e("crel.aus", f"{nm}.release")
    b.e(dc, "f.decay")
    b.e(gf, "f.groesse")
    b.e(t["hoch"], "f.hoch")
    b.e(t["tief"], "f.tief")
    b.e(md, "f.mod")
    b.e(bi, "f.pre")
    b.e(tp, "mt.taps")
    b.e(t["laenge"], "mt.laenge")
    # Post-EQ: low shelf, bell with Q, high shelf
    for pre_, (f_, g_, q_) in (("1", ("lf", "lg", None)), ("2", ("mf", "mg", "mq")), ("3", ("hf", "hg", None))):
        b.e(f"{f_}.aus", f"q_pos.f{pre_}")
        b.e(f"{g_}.aus", f"q_pos.g{pre_}")
        if q_:
            b.e(f"{q_}.aus", f"q_pos.q{pre_}")
    # Lo-Fi: the share is Lo-Fi, bits 14 .. 6, rate 48 kHz .. 8 kHz
    nl = b.mul("nl", "lofi.aus", wert=-1)
    il = b.add("il", nl, wert=1)
    lb = b.mul("lb1", "lofi.aus", wert=-8)
    lb = b.add("lb2", lb, wert=14)
    lr = b.mul("lr1", "lofi.aus", wert=-31.0196)   # 12 * log2(6) semitones: 48 kHz / 6 = 8 kHz at Lo-Fi 1
    b.n({"id": "lr2", "art": "transponiere", "hz": 48000.0})
    b.e(lr, "lr2.st")
    # mix
    nmx = b.mul("nmx", "mix.aus", wert=-1)
    imx = b.add("imx", nmx, wert=1)

    for s in ("l", "r"):
        xi = b.mul(f"xi{s}", f"ein.{s}", gi)
        # compressor, Pre position (zone 0 of the Comp Position selector; the middle zone is Off)
        b.e(xi, f"cp.{s}")
        c1 = b.mul(f"c1{s}", f"cp.{s}", cg)
        a = b.drei(f"ap{s}", c1, xi, xi, "cpos.aus")
        b.e(a, f"q_pre.{s}")
        a = f"q_pre.{s}"
        # delay line: the loop runs through the leitung and the fixed Delay-EQ; negative Feedback turns the polarity of every repeat
        b.n({"id": f"ds{s}", "art": "add"}, {"id": f"dly{s}", "art": "leitung", "max": 1000, "glatt": 80})
        b.e(a, f"ds{s}.a")
        b.e(f"dfm{s}.aus", f"ds{s}.b")
        b.e(f"ds{s}.aus", f"dly{s}.x")
        b.e("dtl.aus" if s == "l" else "dtr.aus", f"dly{s}.zeit")
        b.e(f"dly{s}.aus", f"q_del.{s}")
        b.mul(f"dfm{s}", f"q_del.{s}", "dfb.aus")
        d = b.mul(f"d{s}", f"q_del.{s}", dg)
        dpre = b.drei(f"dpr{s}", d, "nul.aus", "nul.aus", "dpos.aus")
        dpost = b.drei(f"dpo{s}", "nul.aus", "nul.aus", d, "dpos.aus")
        # reverb: pre-delay, then early reflections and tail side by side
        rin = b.add(f"rin{s}", a, dpre)
        b.n({"id": f"pd{s}", "art": "leitung", "max": 2000, "glatt": 60})
        b.e(rin, f"pd{s}.x")
        b.e(pe, f"pd{s}.zeit")
        b.e(f"pd{s}.aus", f"mt.{s}")
        b.e(f"pd{s}.aus", f"f.{s}")
        npd = b.mul(f"npd{s}", f"pd{s}.aus", wert=-1)
        er = b.add(f"er{s}", f"mt.{s}", npd)
        em = b.mul(f"em{s}", er, egain)
        sm = b.mul(f"sm{s}", f"f.{s}", tgain)
        wr = b.add(f"wr{s}", em, sm)
        b.e(wr, f"q_rev.{s}")
        su = b.add(f"su{s}", f"q_rev.{s}", dpost)
        b.e(su, f"q_pos.{s}")
        # Lo-Fi: crossfade to a bit and rate reduced copy
        b.n({"id": f"kr{s}", "art": "krume"})
        b.e(f"q_pos.{s}", f"kr{s}.x")
        b.e(lb, f"kr{s}.bits")
        b.e("lr2.aus", f"kr{s}.rate")
        lo1 = b.mul(f"lo1{s}", f"q_pos.{s}", il)
        lo2 = b.mul(f"lo2{s}", f"kr{s}.aus", "lofi.aus")
        lf = b.add(f"lf{s}", lo1, lo2)
        # compressor, Post position (zone 2)
        b.e(lf, f"cq.{s}")
        c2 = b.mul(f"c2{s}", f"cq.{s}", cg)
        wp = b.drei(f"wp{s}", lf, lf, c2, "cpos.aus")
        # soft limit of the wet signal (tanh at half scale, twice back: linear below about 0.3, never above 2), so that the knob ends stay inside +-4
        b.n({"id": f"ol{s}", "art": "saett", "antrieb": -6.021})
        b.e(wp, f"ol{s}.x")
        wet = b.mul(f"ov{s}", f"ol{s}.aus", wert=2)
        # mix and output gain
        dr = b.mul(f"dr{s}", xi, imx)
        nw = b.mul(f"nw{s}", wet, "mix.aus")
        o = b.add(f"o{s}", dr, nw)
        b.e(b.mul(f"oo{s}", o, go), f"aus.{s}")

    p = panel("fx-hall-typen", "Nine Rooms", [["typ", "raum", "mod"], ["echo", "komp", "ton", "pegel"]], [
        {"id": "typ", "title": "TYPE", "cols": 2, "controls": [
            wahl_steuerung("fam", "Type", 1, FAMILIEN, default=2, span=2),
            wahl_steuerung("var", "Variant", 2, ["1", "2"], default=0, span=2)]},
        {"id": "raum", "title": "ROOM", "cols": 3, "controls": [
            knob("decay", "Decay", 3, "raw", unit="s"), knob("size", "Room Size", 4, "percent"), knob("gl", "Glide", 5, "percent"),
            knob("pre", "Predelay", 9, "ms"), knob("dif", "Diffusion", 10, "percent"), knob("egk", "Early Level", 11, "db"),
            knob("tgk", "Tail Level", 12, "db"),
            schalter("pdon", "Predelay On", 34, default=1), schalter("dfon", "Diffusion On", 35, default=1)]},
        {"id": "mod", "title": "MOTION", "cols": 3, "controls": [
            knob("mdep", "Mod Depth", 6, "percent"), knob("mrate", "Mod Rate", 7, "hz"), knob("lofi", "Lo-Fi", 8, "percent")]},
        {"id": "echo", "title": "DELAY", "cols": 3, "controls": [
            knob("dtl", "Delay Left", 16, "ms"), knob("dtr", "Delay Right", 17, "ms"), knob("dlv", "Delay Level", 18, "db"),
            knob("dfb", "Delay Feedback", 19, "percent", span=2),
            wahl_steuerung("dpos", "Delay Position", 20, ["Pre", "Off", "Post"], default=1, span=3)]},
        {"id": "komp", "title": "COMPRESSOR", "cols": 3, "controls": [
            knob("cth", "Comp Threshold", 22, "db"), knob("crat", "Comp Ratio", 23, "raw", unit=":1"), knob("cg", "Comp Gain", 26, "db"),
            knob("cat", "Comp Attack", 24, "ms"), knob("crel", "Comp Release", 25, "ms"),
            wahl_steuerung("cpos", "Comp Position", 21, ["Pre", "Off", "Post"], default=1, span=3)]},
        {"id": "ton", "title": "EQ", "cols": 3, "controls": [
            knob("lg", "EQ Low Gain", 27, "db"), knob("lf", "EQ Low Freq", 28, "hz"), knob("mq", "EQ Mid Q", 31, "raw", einheitlos=True),
            knob("mg", "EQ Mid Gain", 29, "db"), knob("mf", "EQ Mid Freq", 30, "hz"), knob("hg", "EQ High Gain", 32, "db"),
            knob("hf", "EQ High Freq", 33, "hz")]},
        {"id": "pegel", "title": "LEVELS", "cols": 1, "controls": [
            knob("inp", "Input", 14, "db"), knob("mix", "Mix", 13, "percent"), knob("out", "Output", 15, "db")]},
    ])
    return graph("fx-hall-typen", namen, b.kn, b.kt), p


GERAETE = {"fx-hall-typen": hall_typen}


def main():
    for name, fn in GERAETE.items():
        g, p = fn()
        schreibe(HIER / "demos" / f"{name}.json", g)
        schreibe(HIER / "paneele" / f"{name}.json", p)
        print(f"wrote {name}: {len(g['knoten'])} nodes, {len(g['kanten'])} edges")


if __name__ == "__main__":
    main()
