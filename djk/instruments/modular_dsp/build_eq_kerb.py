#!/usr/bin/env python3
"""Builds the Notch Set device `fx-eq-kerb` on four `eq` blocks (type 63) and a few arithmetic nodes, with its front panel.

Signal path: low cut (high-pass), notch/peak band 1, notch/peak band 2, high cut (low-pass). The cuts are the `eq` band types high-pass and
low-pass at 36 dB/oct (the product page's value of the source document; the band engine has 12, 24, 36 and 48, not 18).

A notch/peak band is one `eq` block with a single notch band (`t1` 4: full depth at the centre, width 1/Q between the -3 dB points) and a
blend of the band's input x and its notch output N:

    y = r * x + (1 - r) * N

r is the gain at the centre: below 1 a notch of 20 log10(r) dB, above 1 a peak (x - N is a band-pass of unity gain at the centre, so y = x +
(r - 1) * (x - N) boosts the centre by 20 log10(r) dB and leaves the rest alone). r = 1 passes the band bit-exactly (the sum is x * 1 + N * 0).
One knob carries the depth as a share t of its travel; two `mul` nodes give it its two laws, in semitones of a `transponiere` node
(2^(st/12) = 10^(dB/20)): notch r = 10^(-150 t / 20), peak r = 10^(+15 t / 20). The type knob picks one with the weights
`ty` and `1 - ty` (two `regler` nodes of one number, the second one inverted); the in/out switch scales 1 - r. Knob smoothing of the host glides
all of them, so switching does not click. The fine tuning is `transponiere` with its cents input on the frequency knob.

The width knob is the Q of the notch laid out for the three steps of the panel selector (Q 18, 10 and 2 at the positions 0, 0.5 and 1; the band
engine stops at Q 18, so the narrowest step is 5.6 percent, not 5).

Run after changing the tables:  python3 build_eq_kerb.py   (writes demos/ and paneele/, deterministic).
"""
import math
import pathlib

from build_modulation import graph, knob, panel, regler, schreibe, wahl_steuerung

HIER = pathlib.Path(__file__).parent
NAME = "fx-eq-kerb"
KERBE_DB = 150.0    # depth at the end of the knob travel in notch mode
SPITZE_DB = 15.0    # boost at the end of the knob travel in peak mode (chosen, not measured: two peaks at the top of the range stack to 30 dB)
ST_JE_DB = 12 * math.log2(10) / 20      # semitones of a transponiere node per dB: 2^(st/12) = 10^(dB/20)
BREITEN = ["5.6 %", "10 %", "50 %"]     # width steps: Q 18, 10, 2 (width = 1/Q of the centre between the -3 dB points)
Q_ENG, Q_MITTE, Q_BREIT = 18, 10, 2
TIEFE_START = 0.08  # a 12 dB notch at the start (chosen): every knob of the band acts on the first play


def pos(lo, hi, v):
    """knob position of `v` on a geometric range lo..hi (no `mitte`)"""
    return round(math.log(v / lo) / math.log(hi / lo), 6)


# (knob nr, name) of the 14 knobs. Where the document gives no start value the ones of its screenshot preset are taken (low cut at the bottom,
# bands at 575 Hz and 3.8 kHz, depth 0, high cut at the top). Ranges not in the manual are chosen, not measured (see the device document).
HOCH, TIEF = 1, 2
START_F = {1: 575.0, 2: 3800.0}


def band_namen(b):
    return {3 + 6 * (b - 1): f"Band {b} freq", 4 + 6 * (b - 1): f"Band {b} fine", 5 + 6 * (b - 1): f"Band {b} depth",
            6 + 6 * (b - 1): f"Band {b} width", 7 + 6 * (b - 1): f"Band {b} type", 8 + 6 * (b - 1): f"Band {b} in"}


def eq_kerb():
    namen = {HOCH: "High cut", TIEF: "Low cut", **band_namen(1), **band_namen(2)}
    kn = [{"id": "ein", "art": "eingang"},
          {"id": "hp", "art": "eq", "t1": 5, "s1": 2},
          {"id": "lp", "art": "eq", "t1": 6, "s1": 2},
          {"id": "eins", "art": "konst", "wert": 1}, {"id": "minus", "art": "konst", "wert": -1},
          {"id": "stn", "art": "konst", "wert": round(-ST_JE_DB * KERBE_DB, 4)}, {"id": "stp", "art": "konst", "wert": round(ST_JE_DB * SPITZE_DB, 4)},
          regler(TIEF, "lowcut", min=12, max=1000, log=1),
          regler(HOCH, "highcut", min=400, max=20000, log=1)]
    kt = []

    def draht(von, nach):
        kt.append({"von": von, "nach": nach})

    # the low cut first; `vor` names the two outputs of the stage before
    draht("ein.l", "hp.l"); draht("ein.r", "hp.r"); draht("lowcut.aus", "hp.f1")
    vor = {"l": "hp.l", "r": "hp.r"}
    for b in (1, 2):
        o = 6 * (b - 1)
        p = f"b{b}"
        kn += [
            regler(3 + o, f"{p}f", min=20, max=20000, log=1),
            regler(4 + o, f"{p}fein", min=-100, max=100),
            # the depth knob is a share t of the travel (0 .. 1, shown as percent); the two laws in semitones of a transponiere node
            regler(5 + o, f"{p}tiefe", min=0, max=1),
            {"id": f"{p}dn", "art": "mul"}, {"id": f"{p}dp", "art": "mul"},
            regler(6 + o, f"{p}q", min=Q_ENG, max=Q_BREIT, log=1, mitte=Q_MITTE),
            regler(7 + o, f"{p}ty", min=0, max=1),
            regler(7 + o, f"{p}tyn", min=1, max=0),
            regler(8 + o, f"{p}sw", min=0, max=1),
            {"id": f"{p}fm", "art": "transponiere"},
            {"id": f"{p}n", "art": "eq", "t1": 4},
            {"id": f"{p}rn", "art": "transponiere"}, {"id": f"{p}rp", "art": "transponiere"},
            {"id": f"{p}a1", "art": "mul"}, {"id": f"{p}a2", "art": "mul"}, {"id": f"{p}r", "art": "add"},
            {"id": f"{p}mr", "art": "mul"}, {"id": f"{p}omr", "art": "add"},
            {"id": f"{p}ome", "art": "mul"}, {"id": f"{p}me", "art": "mul"}, {"id": f"{p}re", "art": "add"},
        ]
        # the centre frequency: frequency knob, fine tuning in cents
        draht(f"{p}f.aus", f"{p}fm.hz"); draht(f"{p}fein.aus", f"{p}fm.cent"); draht(f"{p}fm.aus", f"{p}n.f1")
        draht(f"{p}q.aus", f"{p}n.q1")
        # r = gain at the centre: notch law weighted by 1 - type, peak law weighted by type
        draht(f"{p}tiefe.aus", f"{p}dn.a"); draht("stn.aus", f"{p}dn.b")
        draht(f"{p}tiefe.aus", f"{p}dp.a"); draht("stp.aus", f"{p}dp.b")
        draht("eins.aus", f"{p}rn.hz"); draht(f"{p}dn.aus", f"{p}rn.st")
        draht("eins.aus", f"{p}rp.hz"); draht(f"{p}dp.aus", f"{p}rp.st")
        draht(f"{p}rn.aus", f"{p}a1.a"); draht(f"{p}tyn.aus", f"{p}a1.b")
        draht(f"{p}rp.aus", f"{p}a2.a"); draht(f"{p}ty.aus", f"{p}a2.b")
        draht(f"{p}a1.aus", f"{p}r.a"); draht(f"{p}a2.aus", f"{p}r.b")
        # 1 - r, scaled by the in/out switch, and the r that follows from it
        draht(f"{p}r.aus", f"{p}mr.a"); draht("minus.aus", f"{p}mr.b")
        draht("eins.aus", f"{p}omr.a"); draht(f"{p}mr.aus", f"{p}omr.b")
        draht(f"{p}omr.aus", f"{p}ome.a"); draht(f"{p}sw.aus", f"{p}ome.b")
        draht(f"{p}ome.aus", f"{p}me.a"); draht("minus.aus", f"{p}me.b")
        draht("eins.aus", f"{p}re.a"); draht(f"{p}me.aus", f"{p}re.b")
        for c in ("l", "r"):
            kn += [{"id": f"{p}x{c}", "art": "mul"}, {"id": f"{p}w{c}", "art": "mul"}, {"id": f"{p}y{c}", "art": "add"}]
            draht(vor[c], f"{p}n.{c}")
            draht(vor[c], f"{p}x{c}.a"); draht(f"{p}re.aus", f"{p}x{c}.b")
            draht(f"{p}n.{c}", f"{p}w{c}.a"); draht(f"{p}ome.aus", f"{p}w{c}.b")
            draht(f"{p}x{c}.aus", f"{p}y{c}.a"); draht(f"{p}w{c}.aus", f"{p}y{c}.b")
        vor = {c: f"{p}y{c}.aus" for c in ("l", "r")}
    draht(vor["l"], "lp.l"); draht(vor["r"], "lp.r"); draht("highcut.aus", "lp.f1")
    kn.append({"id": "aus", "art": "ausgang"})
    draht("lp.l", "aus.l"); draht("lp.r", "aus.r")
    return namen, kn, kt


def panel_bauen():
    def band(b):
        o = 6 * (b - 1)
        sid = f"b{b}"
        return {"id": sid, "title": f"BAND {b}", "cols": 3, "controls": [
            knob(f"{sid}_f", "Freq", 3 + o, "hz", default=pos(20, 20000, START_F[b])),
            knob(f"{sid}_fine", "Fine", 4 + o, "raw", unit="ct", default=0.5),
            knob(f"{sid}_depth", "Depth", 5 + o, "percent", default=TIEFE_START),
            wahl_steuerung(f"{sid}_width", "Width", 6 + o, BREITEN, default=1, span=2),
            {"id": f"{sid}_in", "type": "switch", "label": "In", "bind": {"param": f"k{8 + o}"}, "default": 1},
            wahl_steuerung(f"{sid}_type", "Type", 7 + o, ["Notch", "Peak"], default=0, span=3),
        ]}

    sek = [{"id": "lowcut", "title": "LOW CUT", "cols": 1, "controls": [knob("lowcut", "Freq", TIEF, "hz", default=pos(12, 1000, 20))]},
           band(1), band(2),
           {"id": "highcut", "title": "HIGH CUT", "cols": 1, "controls": [knob("highcut", "Freq", HOCH, "hz", default=1)]}]
    return panel(NAME, "Notch Set", [["lowcut", "b1", "b2", "highcut"]], sek)


def main():
    namen, kn, kt = eq_kerb()
    g = graph(NAME, namen, kn, kt)
    schreibe(HIER / "demos" / f"{NAME}.json", g)
    schreibe(HIER / "paneele" / f"{NAME}.json", panel_bauen())
    print(f"wrote {NAME}: {len(g['knoten'])} nodes, {len(g['kanten'])} edges")


if __name__ == "__main__":
    main()
