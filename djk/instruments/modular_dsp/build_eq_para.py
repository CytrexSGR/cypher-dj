#!/usr/bin/env python3
"""Builds the Four Band EQ device `fx-eq-para` on two `eq` blocks (type 63), with its front panel.

Signal path: low cut, low bell, mid bell, high bell (block `a`, bands 1..4), multi bell, high cut (block `b`, bands 1 and 2). The cuts are the
`eq` band types high-pass and low-pass at 12 dB/oct. Every bell has a frequency, a width and a gain knob; the cuts have a frequency knob.
The EQ in/out switch multiplies the four gain knobs, so with the switch out the bells sit at 0 dB and only the cuts act.

The width knob is the Q of the bell, laid out so its ends are the ends of the document (1/4 octave = Q 5.76 at knob 0, 2 octaves = Q 0.667 at
knob 1) and its middle is one octave (Q 1.414). Q and octaves are related by 1/Q = 2 sinh(ln 2 / 2 x octaves); each knob half is geometric in Q,
which follows that curve within 1 percent.

Run after changing the tables:  python3 build_eq_para.py   (writes demos/ and paneele/, deterministic).
"""
import math
import pathlib

from build_modulation import graph, knob, panel, regler, schreibe

HIER = pathlib.Path(__file__).parent
NAME = "fx-eq-para"
ENG = round(1 / (2 * math.sinh(math.log(2) / 2 * 0.25)), 4)    # Q of a bell a quarter octave wide
BREIT = round(1 / (2 * math.sinh(math.log(2) / 2 * 2.0)), 4)   # Q of a bell two octaves wide
EINE = round(1 / (2 * math.sinh(math.log(2) / 2 * 1.0)), 4)    # Q of a bell one octave wide


def pos(lo, hi, v):
    """knob position of `v` on a geometric range lo..hi (no `mitte`)"""
    return round(math.log(v / lo) / math.log(hi / lo), 6)


# (knob nr, regler id, name, panel label, regler values, panel format)
# Where the document gives no start value the ones of its screenshot preset are taken (cuts at the ends, bells at 60 Hz, 1 kHz, 8 kHz and 2 kHz,
# every gain 0 dB). Ranges not in the manual are chosen, not measured (see the device document).
K = [
    (1, "lowcut", "Low cut", "Freq", dict(min=12, max=1000, log=1), "hz"),
    (2, "lowf", "Low freq", "Freq", dict(min=20, max=500, log=1), "hz"),
    (3, "loww", "Low width", "Width", dict(min=ENG, max=BREIT, log=1, mitte=EINE), "q"),
    (4, "lowg", "Low gain", "Gain", dict(min=-15, max=15), "db"),
    (5, "midf", "Mid freq", "Freq", dict(min=180, max=3600, log=1), "hz"),
    (6, "midw", "Mid width", "Width", dict(min=ENG, max=BREIT, log=1, mitte=EINE), "q"),
    (7, "midg", "Mid gain", "Gain", dict(min=-15, max=15), "db"),
    (8, "highf", "High freq", "Freq", dict(min=800, max=16000, log=1), "hz"),
    (9, "highw", "High width", "Width", dict(min=ENG, max=BREIT, log=1, mitte=EINE), "q"),
    (10, "highg", "High gain", "Gain", dict(min=-15, max=15), "db"),
    (11, "multif", "Multi freq", "Freq", dict(min=12, max=20000, log=1), "hz"),
    (12, "multiw", "Multi width", "Width", dict(min=ENG, max=BREIT, log=1, mitte=EINE), "q"),
    (13, "multig", "Multi gain", "Gain", dict(min=-15, max=15), "db"),
    (14, "highcut", "High cut", "Freq", dict(min=400, max=20000, log=1), "hz"),
    (15, "io", "EQ in", "EQ", dict(min=0, max=1, rastet=1), "switch"),
]
KN = {k[1]: k for k in K}
# The start values live in the PANEL (the `default` of each control), not in the graph: an effect graph keeps the 0.5 fill, because an insert
# stage of a project stores a knob at 0.5 as absent. Knob positions; the other knobs start at 0.5.
START = {"lowcut": pos(12, 1000, 20), "lowf": pos(20, 500, 60), "midf": pos(180, 3600, 1000), "highf": pos(800, 16000, 8000),
         "multif": pos(12, 20000, 2000), "highcut": 1}


def eq_para():
    namen = {nr: name for nr, _, name, _, _, _ in K}
    kn = [{"id": "ein", "art": "eingang"},
          # block a: low cut (high-pass, band 1) and the low, mid and high bells (bands 2..4); block b: the multi bell and the high cut (low-pass)
          {"id": "a", "art": "eq", "t1": 5, "s1": 0, "t2": 1, "t3": 1, "t4": 1},
          {"id": "b", "art": "eq", "t1": 1, "t2": 6, "s2": 0},
          *[regler(nr, kid, **w) for nr, kid, _, _, w, _ in K],
          {"id": "aus", "art": "ausgang"}]
    kt = [{"von": "ein.l", "nach": "a.l"}, {"von": "ein.r", "nach": "a.r"},
          {"von": "a.l", "nach": "b.l"}, {"von": "a.r", "nach": "b.r"},
          {"von": "b.l", "nach": "aus.l"}, {"von": "b.r", "nach": "aus.r"}]

    def draht(regler_id, block, port):
        kt.append({"von": f"{regler_id}.aus", "nach": f"{block}.{port}"})

    draht("lowcut", "a", "f1")
    draht("highcut", "b", "f2")
    # the four bells: (block, band, frequency knob, width knob, gain knob)
    for block, band, f, w, g in [("a", 2, "lowf", "loww", "lowg"), ("a", 3, "midf", "midw", "midg"),
                                 ("a", 4, "highf", "highw", "highg"), ("b", 1, "multif", "multiw", "multig")]:
        draht(f, block, f"f{band}")
        draht(w, block, f"q{band}")
        # the switch scales the gain knob: out = 0 dB, the bell passes the signal unchanged
        m = f"sw_{g}"
        kn.append({"id": m, "art": "mul"})
        kt += [{"von": f"{g}.aus", "nach": f"{m}.a"}, {"von": "io.aus", "nach": f"{m}.b"}, {"von": f"{m}.aus", "nach": f"{block}.g{band}"}]

    def steuerung(kid):
        nr, _, name, label, w, fmt = KN[kid]
        d = START.get(kid, 0.5)
        if fmt == "switch":
            return {"id": kid, "type": "switch", "label": "EQ in", "bind": {"param": f"k{nr}"}, "default": 1}
        if fmt == "q":
            return knob(kid, label, nr, "raw", unit="Q", default=d)
        return knob(kid, label, nr, fmt, default=d)

    def band(sid, titel, kids):
        return {"id": sid, "title": titel, "cols": len(kids), "controls": [steuerung(k) for k in kids]}

    sek = [band("lowcut", "LOW CUT", ["lowcut"]),
           band("low", "LOW BAND", ["lowf", "loww", "lowg"]),
           band("mid", "MID BAND", ["midf", "midw", "midg"]),
           band("high", "HIGH BAND", ["highf", "highw", "highg"]),
           band("multi", "MULTI BAND", ["multif", "multiw", "multig"]),
           band("highcut", "HIGH CUT", ["highcut"]),
           band("io", "BANDS", ["io"])]
    p = panel(NAME, "Four Band EQ", [["lowcut", "low", "mid", "high", "multi", "highcut"], ["io"]], sek)
    return graph(NAME, namen, kn, kt), p


GERAETE = {NAME: eq_para}


def main():
    for name, fn in GERAETE.items():
        g, p = fn()
        schreibe(HIER / "demos" / f"{name}.json", g)
        schreibe(HIER / "paneele" / f"{name}.json", p)
        print(f"wrote {name}: {len(g['knoten'])} nodes, {len(g['kanten'])} edges")


if __name__ == "__main__":
    main()
