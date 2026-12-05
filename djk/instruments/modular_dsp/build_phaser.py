#!/usr/bin/env python3
"""Builds the Classic Phaser device `fx-phaser-klassik` from existing blocks, with its front panel.

Signal flow per side: input trim -> eight first-order all-pass sections (four `allpass` nodes of order 2) -> the output of the chain is
tapped after six sections (Shallow, three notches) or eight (Deep, four notches); Wide puts Deep on the left and Shallow on the right.
Feedback returns the tapped output to the chain input (one sample late, the closing edge of the loop). Depth is the level of the dry signal
added to the wet one: 0 = the phase-shifted signal alone (an all-pass, flat), 1 = dry + wet (+6 dB at most, deep notches).

One sweep variable u (0 = lowest, 1 = highest) moves all sections: fc = 100 Hz * 2^(u * 72 / 12) (the range is chosen, not measured).
Three sources, picked by the Source knob: Manual (u = 1 - Manual), Oscillator (a sine lfo, Free or locked to the host beat through the
rate section of build_modulation.py), Envelope (a peak follower of the mono input: u = 1 - 2^(-2 * level / threshold), loud = high).
Age spreads the section corners apart by a slow per-section random drift (`drift` blocks, up to +-8 st at Age 1); at 0 all sections match.
Input and Output are gains in dB (a `transponiere` block turns dB into a factor: 2^(dB * 12 / 6.0206 / 12)).

Run after changing the tables:  python3 build_phaser.py   (writes demos/ and paneele/, deterministic).
"""
import math
import pathlib

from build_modulation import graph, knob, panel, ratenteil, regler, schreibe, wahl_steuerung

HIER = pathlib.Path(__file__).parent
NAME = "fx-phaser-klassik"

LOW_HZ = 100.0       # sweep floor (u = 0)
RANGE_ST = 72.0      # sweep range in semitones (u = 1 is 6.4 kHz)
AGE_ST = 8.0         # section corner spread at Age 1, plus and minus, in semitones
DB_ST = 12.0 / (20.0 * math.log10(2.0))   # semitones of `transponiere` per dB: 2^(st / 12) = 10^(dB / 20)
STUFEN = 8           # first-order sections per side (Deep)

NAMEN = {1: "Depth", 2: "Source", 3: "Manual", 4: "Rate", 5: "Sync", 6: "Retrig", 7: "Threshold", 8: "Release",
         9: "Feedback", 10: "Age", 11: "Mode", 12: "Input", 13: "Output"}


def verz(von, nach):
    """the feedback edge that closes a loop: one sample late"""
    return {"von": von, "nach": nach, "verzoegerung": 1}


def baue():
    kn = [{"id": "ein", "art": "eingang"},
          regler(1, "depth", min=0, max=1),
          regler(2, "src", min=0, max=1),
          regler(3, "manual", min=0, max=1),
          regler(4, "rate", min=0.01, max=20, log=1, mitte=0.5),
          regler(5, "modus", min=0, max=1),
          regler(6, "retrig", min=0, max=1),
          regler(7, "thr", min=-30, max=0, mitte=-18),
          regler(8, "rel", min=10, max=10000, log=1, mitte=300),
          regler(9, "feedback", min=0, max=0.95, mitte=0.4),
          regler(10, "age", min=0, max=1, mitte=0.25),
          regler(11, "mode", min=0, max=1),
          regler(12, "inp", min=-60, max=12, mitte=0),
          regler(13, "outp", min=-60, max=12, mitte=0),
          {"id": "aus", "art": "ausgang"},
          {"id": "eins", "art": "konst", "wert": 1}, {"id": "lo", "art": "konst", "wert": LOW_HZ}]
    kt = []

    # input and output gain in dB -> factor
    for k, regler_id in (("gi", "inp"), ("go", "outp")):
        kn += [{"id": f"{k}s", "art": "mul", "b": DB_ST}, {"id": k, "art": "transponiere"}]
        kt += [{"von": f"{regler_id}.aus", "nach": f"{k}s.a"}, {"von": "eins.aus", "nach": f"{k}.hz"}, {"von": f"{k}s.aus", "nach": f"{k}.st"}]
    for s in ("l", "r"):
        kn.append({"id": f"ig{s}", "art": "mul"})
        kt += [{"von": f"ein.{s}", "nach": f"ig{s}.a"}, {"von": "gi.aus", "nach": f"ig{s}.b"}]

    # sweep source 1, Manual: u = 1 - Manual (0 % = notches at the highest position)
    kn += [{"id": "mn", "art": "mul", "b": -1}, {"id": "um", "art": "add", "b": 1}]
    kt += [{"von": "manual.aus", "nach": "mn.a"}, {"von": "mn.aus", "nach": "um.a"}]

    # sweep source 2, Oscillator: the shared rate section (Free plus seven note values), u = (lfo + 1) / 2; Retrig parks the free lfo at
    # its start value while it is on (the lfo `neustart` holds the phase at 0 while its `trig` is above 0.5); the synced lfos follow the beat
    rk, rt, m = ratenteil("r")
    for n in rk:
        if n["id"] == "rf":
            n["neustart"] = 1
    kn += rk
    kt += rt + [{"von": "retrig.aus", "nach": "rf.trig"}]
    kn += [{"id": "uh", "art": "mul", "b": 0.5}, {"id": "uo", "art": "add", "b": 0.5}]
    kt += [{"von": m, "nach": "uh.a"}, {"von": "uh.aus", "nach": "uo.a"}]

    # sweep source 3, Envelope: peak follower (attack 5 ms, Release knob) of the mono sum after the input trim, level / threshold, then
    # u = 1 - 2^(-2 x): linear near zero, saturating towards 1 (a level at the threshold gives 0.75)
    kn += [{"id": "dm", "art": "add"}, {"id": "dh", "art": "mul", "b": 0.5}, {"id": "fo", "art": "folger", "an": 5},
           {"id": "ts", "art": "mul", "b": -DB_ST}, {"id": "tl", "art": "transponiere"}, {"id": "en", "art": "mul"},
           {"id": "es", "art": "mul", "b": -24}, {"id": "ex", "art": "transponiere"}, {"id": "ne", "art": "mul", "b": -1}, {"id": "ue", "art": "add", "b": 1}]
    kt += [{"von": "igl.aus", "nach": "dm.a"}, {"von": "igr.aus", "nach": "dm.b"}, {"von": "dm.aus", "nach": "dh.a"},
           {"von": "dh.aus", "nach": "fo.x"}, {"von": "rel.aus", "nach": "fo.ab"},
           {"von": "thr.aus", "nach": "ts.a"}, {"von": "eins.aus", "nach": "tl.hz"}, {"von": "ts.aus", "nach": "tl.st"},
           {"von": "fo.aus", "nach": "en.a"}, {"von": "tl.aus", "nach": "en.b"},
           {"von": "en.aus", "nach": "es.a"}, {"von": "eins.aus", "nach": "ex.hz"}, {"von": "es.aus", "nach": "ex.st"},
           {"von": "ex.aus", "nach": "ne.a"}, {"von": "ne.aus", "nach": "ue.a"}]

    # the source selector (Manual, Oscillator, Envelope) and the sweep in semitones above the floor
    kn += [{"id": "qw", "art": "wahl", "n": 3, "blende": 20}, {"id": "us", "art": "mul", "b": RANGE_ST}, {"id": "as", "art": "mul", "b": AGE_ST}]
    kt += [{"von": "um.aus", "nach": "qw.e1"}, {"von": "uo.aus", "nach": "qw.e2"}, {"von": "ue.aus", "nach": "qw.e3"}, {"von": "src.aus", "nach": "qw.wahl"},
           {"von": "qw.aus", "nach": "us.a"}, {"von": "age.aus", "nach": "as.a"}]

    # the wet level follows 1 - feedback^2 (as in fx-phaser-sync): the resonant peaks of the loop stay below 1 + feedback
    kn += [{"id": "fq", "art": "mul"}, {"id": "nfq", "art": "mul", "b": -1}, {"id": "pg", "art": "add", "b": 1}]
    kt += [{"von": "feedback.aus", "nach": "fq.a"}, {"von": "feedback.aus", "nach": "fq.b"}, {"von": "fq.aus", "nach": "nfq.a"}, {"von": "nfq.aus", "nach": "pg.a"}]

    for si, s in enumerate(("l", "r")):
        # the corner of each of the eight sections: floor * 2^((u * range + Age * drift_i) / 12), every section its own drift
        for i in range(STUFEN):
            kn += [{"id": f"d{s}{i}", "art": "drift", "saat": 1 + i + STUFEN * si, "rate": 0.25}, {"id": f"dg{s}{i}", "art": "mul"},
                   {"id": f"st{s}{i}", "art": "add"}, {"id": f"f{s}{i}", "art": "transponiere"}]
            kt += [{"von": f"d{s}{i}.aus", "nach": f"dg{s}{i}.a"}, {"von": "as.aus", "nach": f"dg{s}{i}.b"},
                   {"von": "us.aus", "nach": f"st{s}{i}.a"}, {"von": f"dg{s}{i}.aus", "nach": f"st{s}{i}.b"},
                   {"von": "lo.aus", "nach": f"f{s}{i}.hz"}, {"von": f"st{s}{i}.aus", "nach": f"f{s}{i}.st"}]
        # the chain: input trim + feedback -> four nodes of two sections each
        kn += [{"id": f"in{s}", "art": "add"}, {"id": f"fb{s}", "art": "mul"}]
        kt += [{"von": f"ig{s}.aus", "nach": f"in{s}.a"}]
        vor = f"in{s}.aus"
        for j in range(STUFEN // 2):
            kn.append({"id": f"ap{s}{j}", "art": "allpass", "ordnung": 2})
            kt += [{"von": vor, "nach": f"ap{s}{j}.x"}, {"von": f"f{s}{2 * j}.aus", "nach": f"ap{s}{j}.fc"}, {"von": f"f{s}{2 * j + 1}.aus", "nach": f"ap{s}{j}.fc2"}]
            vor = f"ap{s}{j}.aus"
        # Mode: Shallow = after six sections, Deep = after eight, Wide = left Deep, right Shallow
        kn.append({"id": f"w{s}", "art": "wahl", "n": 3, "blende": 20})
        flach, tief = f"ap{s}2.aus", f"ap{s}3.aus"
        kt += [{"von": flach, "nach": f"w{s}.e1"}, {"von": tief, "nach": f"w{s}.e2"}, {"von": tief if s == "l" else flach, "nach": f"w{s}.e3"},
               {"von": "mode.aus", "nach": f"w{s}.wahl"}]
        # feedback from the tapped output (the closing edge is one sample late), wet level, dry level, sum, output gain
        kt += [{"von": f"w{s}.aus", "nach": f"fb{s}.a"}, {"von": "feedback.aus", "nach": f"fb{s}.b"}, verz(f"fb{s}.aus", f"in{s}.b")]
        kn += [{"id": f"wt{s}", "art": "mul"}, {"id": f"dr{s}", "art": "mul"}, {"id": f"su{s}", "art": "add"}, {"id": f"o{s}", "art": "mul"}]
        kt += [{"von": f"w{s}.aus", "nach": f"wt{s}.a"}, {"von": "pg.aus", "nach": f"wt{s}.b"},
               {"von": f"ig{s}.aus", "nach": f"dr{s}.a"}, {"von": "depth.aus", "nach": f"dr{s}.b"},
               {"von": f"wt{s}.aus", "nach": f"su{s}.a"}, {"von": f"dr{s}.aus", "nach": f"su{s}.b"},
               {"von": f"su{s}.aus", "nach": f"o{s}.a"}, {"von": "go.aus", "nach": f"o{s}.b"}, {"von": f"o{s}.aus", "nach": f"aus.{s}"}]

    p = panel(NAME, "Classic Phaser", [["srcsec", "oscsec", "envsec"], ["tonesec", "levelsec"]], [
        {"id": "srcsec", "title": "SOURCE", "cols": 2, "controls": [
            wahl_steuerung("src", "Source", 2, ["Manual", "Oscillator", "Envelope"], default=1, span=2),
            knob("manual", "Manual", 3, "percent", wirkt={"ist": ["src", [0]]}, wirkt_text="Source is not Manual: pick Manual", span=2)]},
        {"id": "oscsec", "title": "OSCILLATOR", "cols": 2, "controls": [
            wahl_steuerung("sync", "Sync", 5, ["Free", "1/16", "1/8", "1/4", "1/2", "1 bar", "2 bars", "4 bars"], default=0, span=2,
                           wirkt={"ist": ["src", [1]]}, wirkt_text="Source is not Oscillator: pick Oscillator"),
            knob("rate", "Rate", 4, "hz", wirkt={"alle": [{"ist": ["src", [1]]}, {"ist": ["sync", [0]]}]},
                 wirkt_text="Needs Source Oscillator and Sync Free"),
            {"id": "retrig", "type": "switch", "label": "Retrig", "bind": {"param": "k6"}, "default": 0,
             "wirkt": {"alle": [{"ist": ["src", [1]]}, {"ist": ["sync", [0]]}]}, "wirkt_text": "Needs Source Oscillator and Sync Free"}]},
        {"id": "envsec", "title": "ENVELOPE", "cols": 2, "controls": [
            knob("thr", "Threshold", 7, "db", wirkt={"ist": ["src", [2]]}, wirkt_text="Source is not Envelope: pick Envelope"),
            knob("rel", "Release", 8, "ms", wirkt={"ist": ["src", [2]]}, wirkt_text="Source is not Envelope: pick Envelope")]},
        {"id": "tonesec", "title": "PHASER", "cols": 3, "controls": [
            knob("depth", "Depth", 1, "percent"), knob("feedback", "Feedback", 9, "percent"), knob("age", "Age", 10, "percent"),
            wahl_steuerung("mode", "Mode", 11, ["Shallow", "Deep", "Wide"], default=1, span=3)]},
        {"id": "levelsec", "title": "LEVEL", "cols": 2, "controls": [knob("inp", "Input", 12, "db"), knob("outp", "Output", 13, "db")]},
    ])
    return graph(NAME, NAMEN, kn, kt), p


def main():
    g, p = baue()
    schreibe(HIER / "demos" / f"{NAME}.json", g)
    schreibe(HIER / "paneele" / f"{NAME}.json", p)
    print(f"wrote {NAME}: {len(g['knoten'])} nodes, {len(g['kanten'])} edges")


if __name__ == "__main__":
    main()
