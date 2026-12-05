#!/usr/bin/env python3
"""Builds the Channel Strip device `fx-kanalzug` (input gain, gate, compressor with de-esser and saturation, five band EQ, output
gain and a soft transformer stage) out of existing Baukasten blocks, with its front panel.

Run after changing the tables:  python3 build_channel_strip.py   (writes demos/ and paneele/, deterministic).

How the knobs reach blocks that have no port for them (read this before changing anything):
* A knob is a `regler` node. The FIRST `regler` of a number is the one the panel reads: it carries the physical range (dB, Hz, ms),
  so the readout is right. More `regler` nodes with the same number are free to map the same knob position to another range for
  the block that needs it (a linear gain from a dB knob: the same position on a geometric range between the two linear gains).
* The gate is the `kennlinie` block run as an upward expander on the key input: the audio path is turned down by 30 dB first, the
  detector listens to the untouched signal, and above the threshold the block lifts the path back to unity (gain 3 dB per dB over,
  at most 30 dB). The threshold knob is the block's `schwelle` input, so it moves while playing; the plain `gate` block has no input
  for it.
* The compressor is the `kennlinie` block too (slope `funktion` = 1 - 1/ratio): the ratio knob picks `funktion` from an
  eight point table (`wahl` in morph mode) over the knob position, so the ratio can be shown as a ratio.
* The de-esser splits the signal in three bands (`kreuz`), compresses the middle band with a `kennlinie` and adds the bands back.
* Every on/off switch is a three zone `wahl` (off, on, on: the 0.5 fill of an effect graph is "on"); a section is bypassed by a
  cross fade of the dry and the processed signal, so a switch never clicks.
"""
import json
import math
import pathlib

from build_modulation import graph, knob, panel, regler, schreibe

HIER = pathlib.Path(__file__).parent

# Constants of the gate (see the header): depth 30 dB, window 10 dB (f = -3), threshold knob = the 50 % point of the window.
GATE_TIEFE_DB = 30.0
GATE_STEIGUNG = -3.0
GATE_FENSTER_DB = GATE_TIEFE_DB / abs(GATE_STEIGUNG)   # 10 dB from closed to open
GATE_VERSATZ = GATE_FENSTER_DB / 2                      # the block's threshold sits 5 dB under the knob value

DE_BREITE = 1.6   # the de-ess band runs from the knob frequency / 1.6 to the knob frequency * 1.6

# EQ bands: (section id, label, type code of the `eq` block (1 bell, 2 low shelf, 3 high shelf), freq min, freq max, freq default, Q default)
BAENDER = [
    ("b1", "Band 1", 2, 20, 800, 100, 0.707),
    ("b2", "Band 2", 1, 100, 2000, 400, 1.0),
    ("b3", "Band 3", 1, 500, 8000, 2000, 1.0),
    ("b4", "Band 4", 1, 1000, 20000, 6000, 1.0),
    ("b5", "Band 5", 3, 5000, 20000, 10000, 0.707),
]

# Knob numbers
K_IN, K_POL = 1, 2
K_GATE, K_GTH, K_GREL = 3, 4, 5
K_COMP, K_CTH, K_CRATIO, K_CATT, K_CREL, K_CMAKE, K_SAT = 6, 7, 8, 9, 10, 11, 12
K_DEESS, K_DEFREQ = 13, 14
K_EQ = 15
def k_band(b):   # b = 0..4: on, freq, gain, Q
    return 16 + 4 * b
K_OUT, K_TRAFO = 36, 37

NAMEN = {K_IN: "Input gain", K_POL: "Invert phase", K_GATE: "Gate on", K_GTH: "Gate threshold", K_GREL: "Gate release",
         K_COMP: "Comp on", K_CTH: "Comp threshold", K_CRATIO: "Comp ratio", K_CATT: "Comp attack", K_CREL: "Comp release",
         K_CMAKE: "Comp makeup", K_SAT: "Saturate", K_DEESS: "De-ess on", K_DEFREQ: "De-ess freq", K_EQ: "EQ on",
         K_OUT: "Output gain", K_TRAFO: "Transformer"}
for _b, (_i, _t, *_r) in enumerate(BAENDER):
    NAMEN[k_band(_b)], NAMEN[k_band(_b) + 1] = f"{_t} on", f"{_t} freq"
    NAMEN[k_band(_b) + 2], NAMEN[k_band(_b) + 3] = f"{_t} gain", f"{_t} Q"


def ratio_tabelle():
    """The eight `funktion` values (slope 1 - 1/ratio) at eight equal steps of a geometric 1..20 ratio knob."""
    return [round(1.0 - 20.0 ** (-i / 7.0), 5) for i in range(8)]


class Bau:
    def __init__(self):
        self.kn = [{"id": "ein", "art": "eingang"}]
        self.ka = []

    def knoten(self, kid, art, **w):
        self.kn.append({"id": kid, "art": art, **w})
        return kid

    def kante(self, von, nach):
        self.ka.append({"von": von, "nach": nach})

    def regler(self, nr, kid, **w):
        self.kn.append(regler(nr, kid, **w))
        return f"{kid}.aus"

    def anzeige(self, nr, kid, **w):
        """the display `regler` of a knob whose block wants another range: it only carries the range the panel reads, so it feeds a
        multiplier whose output nothing reads (the translation folds it away); the block takes its value from another `regler`"""
        self.kn.append(regler(nr, kid, **w))
        self.knoten(f"{kid}_senke", "mul")
        self.kante(f"{kid}.aus", f"{kid}_senke.a")

    def schalter(self, nr, kid):
        """a switch knob as two signals: `<kid>_an` is 1 when on, `<kid>_aus` is 1 when off (zones off / on / on, 10 ms cross fade)"""
        for suffix, e in (("an", (0, 1, 1)), ("aus", (1, 0, 0))):
            self.knoten(f"{kid}_{suffix}", "wahl", n=3, e1=e[0], e2=e[1], e3=e[2], blende=10)
            self.regler_in(nr, f"{kid}_{suffix}.wahl")
        return f"{kid}_an.aus", f"{kid}_aus.aus"

    def regler_in(self, nr, ziel):
        """the knob `nr` (0..1 position) into `ziel`, through one shared 0..1 regler node per number"""
        kid = f"pos{nr}"
        if not any(k["id"] == kid for k in self.kn):
            self.kn.append(regler(nr, kid, min=0, max=1))
        self.kante(f"{kid}.aus", ziel)

    def mul(self, kid, a, b=None, **w):
        self.knoten(kid, "mul", **w)
        self.kante(a, f"{kid}.a")
        if b is not None:
            self.kante(b, f"{kid}.b")
        return f"{kid}.aus"

    def blende(self, kid, ein, nass, an, aus):
        """ein, nass: (left port, right port); out = ein * aus + nass * an per side; returns the two output ports"""
        out = []
        for s, c in enumerate("lr"):
            a = self.mul(f"{kid}_t{c}", ein[s], aus)
            b = self.mul(f"{kid}_w{c}", nass[s], an)
            self.knoten(f"{kid}_s{c}", "add")
            self.kante(a, f"{kid}_s{c}.a")
            self.kante(b, f"{kid}_s{c}.b")
            out.append(f"{kid}_s{c}.aus")
        return tuple(out)


def kanalzug():
    g = Bau()
    # ------------------------------------------------------------------------------------------------------------ input
    # input gain: the display regler is dB with 0 dB at the middle, the second is the matching linear gain (geometric halves)
    g.anzeige(K_IN, "gain_db", min=-60, max=12, mitte=0)
    gain_lin = g.regler(K_IN, "gain_lin", min=0.001, max=3.981072, log=1, mitte=1)
    # the invert switch is a plain sign: zones keep, keep, invert (so the 0.5 fill keeps the phase)
    g.knoten("pol", "wahl", n=3, e1=1, e2=1, e3=-1, blende=5)
    g.regler_in(K_POL, "pol.wahl")
    g.knoten("pol_g", "mul")
    g.kante(gain_lin, "pol_g.a")
    g.kante("pol.aus", "pol_g.b")
    eing = (g.mul("in_l", "ein.l", "pol_g.aus"), g.mul("in_r", "ein.r", "pol_g.aus"))

    # ------------------------------------------------------------------------------------------------------------ gate
    gate_an, gate_aus = g.schalter(K_GATE, "gate")
    g.regler(K_GTH, "gth", min=-55, max=0, mitte=-40)
    g.knoten("gth_blk", "add", b=-GATE_VERSATZ)   # the block's threshold sits under the knob value
    g.kante("gth.aus", "gth_blk.a")
    g.regler(K_GREL, "grel", min=5, max=500, log=1, mitte=100)
    dampf = 10 ** (-GATE_TIEFE_DB / 20)
    g.knoten("gate", "kennlinie", funktion=GATE_STEIGUNG, knie=0, attack=0.5, gain_max=GATE_TIEFE_DB, daempf_max=1, key=1)
    for s, c in enumerate("lr"):
        g.knoten(f"gate_vor_{c}", "mul", b=dampf)
        g.kante(eing[s], f"gate_vor_{c}.a")
        g.kante(f"gate_vor_{c}.aus", f"gate.{c}")
        g.kante(eing[s], f"gate.k{c}")
    g.kante("gth_blk.aus", "gate.schwelle")
    g.kante("grel.aus", "gate.release")
    nach_gate = g.blende("gate_mix", eing, ("gate.l", "gate.r"), gate_an, gate_aus)

    # ------------------------------------------------------------------------------------------------------------ compressor
    comp_an, comp_aus = g.schalter(K_COMP, "comp")
    g.regler(K_CTH, "cth", min=-60, max=0, mitte=-24)
    g.anzeige(K_CRATIO, "cratio", min=1, max=20, log=1)
    g.regler(K_CATT, "catt", min=0.1, max=50, log=1, mitte=10)
    g.regler(K_CREL, "crel", min=5, max=500, log=1, mitte=120)
    g.anzeige(K_CMAKE, "cmake_db", min=-24, max=24, mitte=0)
    make_lin = g.regler(K_CMAKE, "cmake_lin", min=0.0630957, max=15.848932, log=1, mitte=1)
    # the ratio knob (0..1 position) selects the slope from the table
    g.knoten("cslope", "wahl", n=8, modus=1, **{f"e{i + 1}": v for i, v in enumerate(ratio_tabelle())})
    g.regler_in(K_CRATIO, "cslope.wahl")
    g.knoten("comp", "kennlinie", knie=6, daempf_max=40, gain_max=0)
    g.kante("cslope.aus", "comp.funktion")
    g.kante("cth.aus", "comp.schwelle")
    g.kante("catt.aus", "comp.attack")
    g.kante("crel.aus", "comp.release")
    for s, c in enumerate("lr"):
        g.kante(nach_gate[s], f"comp.{c}")
    cm = tuple(g.mul(f"cmake_{c}", f"comp.{c}", make_lin) for c in "lr")

    # de-esser: three bands around the knob frequency, the middle one compressed
    de_an, de_aus = g.schalter(K_DEESS, "deess")
    g.regler(K_DEFREQ, "defreq", min=4000, max=9000)
    g.knoten("def1", "mul", b=1 / DE_BREITE)
    g.knoten("def2", "mul", b=DE_BREITE)
    g.kante("defreq.aus", "def1.a")
    g.kante("defreq.aus", "def2.a")
    g.knoten("deess", "kennlinie", funktion=0.9, schwelle=-38, knie=6, attack=0.5, release=30, daempf_max=18, gain_max=0)
    for s, c in enumerate("lr"):
        g.knoten(f"dx_{c}", "kreuz", baender=3)
        g.kante(cm[s], f"dx_{c}.x")
        g.kante("def1.aus", f"dx_{c}.fc1")
        g.kante("def2.aus", f"dx_{c}.fc2")
        g.kante(f"dx_{c}.mid", f"deess.{c}")
    ds = []
    for s, c in enumerate("lr"):
        g.knoten(f"dsum_{c}", "add")
        g.kante(f"dx_{c}.lo", f"dsum_{c}.a")
        g.kante(f"dx_{c}.hi", f"dsum_{c}.b")
        g.kante(f"deess.{c}", f"dsum_{c}.c")
        ds.append(f"dsum_{c}.aus")
    nach_de = g.blende("deess_mix", cm, tuple(ds), de_an, de_aus)

    # saturation after the make-up (and the de-esser): a soft ceiling under 0 dBFS
    sat_an, sat_aus = g.schalter(K_SAT, "sat")
    sat = []
    for s, c in enumerate("lr"):
        g.knoten(f"sat_{c}", "saett")
        g.kante(nach_de[s], f"sat_{c}.x")
        sat.append(f"sat_{c}.aus")
    nach_sat = g.blende("sat_mix", nach_de, tuple(sat), sat_an, sat_aus)
    nach_comp = g.blende("comp_mix", nach_gate, nach_sat, comp_an, comp_aus)

    # ------------------------------------------------------------------------------------------------------------ EQ
    eq_an, _ = g.schalter(K_EQ, "eqon")
    qa = {"id": "eqa", "art": "eq"}
    qb = {"id": "eqb", "art": "eq"}
    for b, (sid, titel, typ, f0, f1, fm, qm) in enumerate(BAENDER):
        nr = k_band(b)
        an, _aus = g.schalter(nr, f"b{b + 1}on")
        g.regler(nr + 1, f"f{b + 1}", min=f0, max=f1, log=1, mitte=fm)
        g.regler(nr + 2, f"g{b + 1}", min=-24, max=24, mitte=0)
        g.regler(nr + 3, f"q{b + 1}", min=0.5, max=18, log=1, mitte=qm)
        both = g.mul(f"bon{b + 1}", an, eq_an)
        gm = g.mul(f"bg{b + 1}", f"g{b + 1}.aus", both)
        ziel, i = (qa, b + 1) if b < 4 else (qb, 1)
        ziel[f"t{i}"] = typ
        g.kante(f"f{b + 1}.aus", f"{ziel['id']}.f{i}")
        g.kante(gm, f"{ziel['id']}.g{i}")
        g.kante(f"q{b + 1}.aus", f"{ziel['id']}.q{i}")
    g.kn += [qa, qb]
    for s, c in enumerate("lr"):
        g.kante(nach_comp[s], f"eqa.{c}")
        g.kante(f"eqa.{c}", f"eqb.{c}")

    # ------------------------------------------------------------------------------------------------------------ output
    g.anzeige(K_OUT, "out_db", min=-60, max=12, mitte=0)
    out_lin = g.regler(K_OUT, "out_lin", min=0.001, max=3.981072, log=1, mitte=1)
    trafo_an = g.regler(K_TRAFO, "trafo", min=0, max=1)
    trafo_aus = g.regler(K_TRAFO, "trafo_aus", min=1, max=0)
    # the transformer: a soft tanh curve entered 3 dB hot and brought back, blended in by the knob (0 = linear)
    zurueck = 10 ** (-3 / 20)
    pegel = tuple(g.mul(f"out_{c}", f"eqb.{c}", out_lin) for c in "lr")
    tr = []
    for s, c in enumerate("lr"):
        g.knoten(f"tr_{c}", "saett", antrieb=3)
        g.kante(pegel[s], f"tr_{c}.x")
        g.knoten(f"trz_{c}", "mul", b=zurueck)
        g.kante(f"tr_{c}.aus", f"trz_{c}.a")
        tr.append(f"trz_{c}.aus")
    fertig = g.blende("trafo_mix", pegel, tuple(tr), trafo_an, trafo_aus)
    g.knoten("aus", "ausgang")
    g.kante(fertig[0], "aus.l")
    g.kante(fertig[1], "aus.r")
    return graph("fx-kanalzug", NAMEN, g.kn, g.ka)


def schalter_knopf(cid, label, k, default):
    return {"id": cid, "type": "switch", "label": label, "bind": {"param": f"k{k}"}, "default": default}


def panel_kanalzug():
    sek = [
        {"id": "input", "title": "INPUT", "cols": 2, "controls": [
            knob("in_gain", "Gain", K_IN, "db"), schalter_knopf("in_pol", "Invert", K_POL, 0)]},
        {"id": "gate", "title": "GATE", "cols": 3, "controls": [
            schalter_knopf("g_on", "On", K_GATE, 0), knob("g_th", "Threshold", K_GTH, "db"), knob("g_rel", "Release", K_GREL, "ms")]},
        {"id": "comp", "title": "COMPRESSOR", "cols": 4, "controls": [
            schalter_knopf("c_on", "On", K_COMP, 1), knob("c_th", "Threshold", K_CTH, "db"),
            knob("c_ratio", "Ratio", K_CRATIO, "raw", unit=":1"), knob("c_make", "Makeup", K_CMAKE, "db"),
            knob("c_att", "Attack", K_CATT, "ms"), knob("c_rel", "Release", K_CREL, "ms"),
            schalter_knopf("c_sat", "Saturate", K_SAT, 0)]},
        {"id": "deess", "title": "DE-ESS", "cols": 2, "controls": [
            schalter_knopf("d_on", "On", K_DEESS, 0), knob("d_freq", "Freq", K_DEFREQ, "hz")]},
    ]
    eq = [{"id": "eq", "title": "EQ", "cols": 1, "controls": [schalter_knopf("e_on", "On", K_EQ, 1)]}]
    for b, (sid, titel, *_r) in enumerate(BAENDER):
        nr = k_band(b)
        eq.append({"id": sid, "title": titel.upper(), "cols": 1, "controls": [
            schalter_knopf(f"{sid}_on", "On", nr, 1), knob(f"{sid}_f", "Freq", nr + 1, "hz"),
            knob(f"{sid}_g", "Gain", nr + 2, "db"), knob(f"{sid}_q", "Q", nr + 3, "raw", einheitlos=True)]})
    aus = [{"id": "out", "title": "OUTPUT", "cols": 2, "controls": [
        knob("o_gain", "Gain", K_OUT, "db"), knob("o_trafo", "Transformer", K_TRAFO, "percent", default=0)]}]
    layout = [["input", "gate", "comp", "deess"], [s["id"] for s in eq], ["out"]]
    return panel("fx-kanalzug", "Channel Strip", layout, sek + eq + aus)


GERAETE = {"fx-kanalzug": (kanalzug, panel_kanalzug)}


def main():
    for name, (fg, fp) in GERAETE.items():
        g, p = fg(), fp()
        schreibe(HIER / "demos" / f"{name}.json", g)
        schreibe(HIER / "paneele" / f"{name}.json", p)
        print(f"wrote {name}: {len(g['knoten'])} nodes, {len(g['kanten'])} edges, {len(NAMEN)} knobs")


if __name__ == "__main__":
    main()
