#!/usr/bin/env python3
"""Builds the Classic Flanger device `fx-flanger-klassik` from existing blocks, with its front panel.

Signal flow per side: input trim -> Low Cut (a 2-pole high-pass, in the delay branch only) -> two modulated delay lines in series.
The first line is the Aux tap (Shallow), the second one the Main tap (Deep, twice the delay); Main is turned by 180 degrees. Mode picks
the output: Shallow = Aux, Deep = Main, Wide = Main on the left and Aux on the right. Feedback returns the tapped (non-inverted) signal to
the input of the first line (Feedback Inv flips its sign). Depth is the signed level of the dry signal added to the wet one:
out = (wet * (1 - Feedback^2) + Depth * dry) * (1 - Depth^2 / 2), so Depth 0 is the delayed signal alone (a pure delay), +100 % adds the dry
signal, -100 % subtracts it, and the comb peaks stay near 0 dB.

One sweep position p (0 = longest delay, 1 = shortest) moves both lines: p = Manual + Oscillator * (lfo / 2) + Envelope * e. The delay of
the Aux line is 8 ms * 2^(-p * 54 / 12) (8 ms down to 0.35 ms at p = 1; the range is chosen, not measured). The lines hold 8 ms each, so
the sweep stops at the long end when the sum goes below 0 and runs on to shorter times above 1.
Oscillator: a triangle, free (Rate) or locked to the host beat (Sync and Division, 1/8 to 16 bars); Retrig holds the free one at its start
value while it is on. Envelope: a peak follower of the mono input (attack 5 ms, Release knob): e = 1 - 2^(-4 * level / threshold), loud = short.
Bounce: the sweep position passes a 20 Hz two-pole filter whose high-pass output (the second derivative of the position, zero on a straight
slope) is subtracted with a gain of 3 and the Bounce amount, so the position overshoots and rings after every change of slope; at 0 it is exact.
Input and Output are gains in dB (a `transponiere` block turns dB into a factor: 2^(dB * 12 / 6.0206 / 12)).

Run after changing the tables:  python3 build_flanger.py   (writes demos/ and paneele/, deterministic).
"""
import math
import pathlib

from build_modulation import graph, knob, panel, regler, schreibe, wahl_steuerung

HIER = pathlib.Path(__file__).parent
NAME = "fx-flanger-klassik"

LANGSAM_MS = 8.0      # delay of the Aux line at p = 0
BEREICH_ST = 54.0     # delay range in semitones (4.5 octaves): 0.35 ms at p = 1
BOUNCE_GAIN = 3.0
BOUNCE_HZ = 20.0
BOUNCE_RESO = 0.5
DB_ST = 12.0 / (20.0 * math.log10(2.0))   # semitones of `transponiere` per dB: 2^(st / 12) = 10^(dB / 20)
TEILER = ["1/8", "1/4", "1/2", "1 bar", "2 bars", "4 bars", "8 bars", "16 bars"]
TAKT_BEATS = [0.5, 1, 2, 4, 8, 16, 32, 64]   # beats per period of the synced lfo (a quarter note is one beat)
TEILER_VORGABE = 2    # 1/2

NAMEN = {1: "Depth", 2: "Manual", 3: "Rate", 4: "Sync", 5: "Division", 6: "Feedback", 7: "Feedback Inv", 8: "Threshold", 9: "Release",
         10: "Bounce", 11: "Low Cut", 12: "Input", 13: "Output", 14: "Mode", 15: "Retrig", 16: "Envelope", 17: "Oscillator"}


def baue():
    kn = [{"id": "ein", "art": "eingang"},
          regler(1, "depth", min=-1, max=1),
          regler(2, "manual", min=0, max=1),
          regler(3, "rate", min=0.01, max=20, log=1, mitte=0.5),
          regler(4, "sync", min=0, max=1),
          regler(5, "div", min=0, max=1),
          regler(6, "feedback", min=0, max=0.95),
          regler(7, "fbinv", min=0, max=1),
          regler(8, "thr", min=-30, max=0, mitte=-18),
          regler(9, "rel", min=10, max=10000, log=1, mitte=300),
          regler(10, "bounce", min=0, max=1),
          regler(11, "lowcut", min=20, max=2000, log=1),
          regler(12, "inp", min=-60, max=12, mitte=0),
          regler(13, "outp", min=-60, max=12, mitte=0),
          regler(14, "mode", min=0, max=1),
          regler(15, "retrig", min=0, max=1),
          regler(16, "envsw", min=0, max=1),
          regler(17, "oscsw", min=0, max=1),
          {"id": "aus", "art": "ausgang"},
          {"id": "eins", "art": "konst", "wert": 1}, {"id": "meins", "art": "konst", "wert": -1}]
    kt = []

    # input and output gain in dB -> factor
    for k, regler_id in (("gi", "inp"), ("go", "outp")):
        kn += [{"id": f"{k}s", "art": "mul", "b": DB_ST}, {"id": k, "art": "transponiere", "hz": 1}]
        kt += [{"von": f"{regler_id}.aus", "nach": f"{k}s.a"}, {"von": f"{k}s.aus", "nach": f"{k}.st"}]
    for s in ("l", "r"):
        kn.append({"id": f"ig{s}", "art": "mul"})
        kt += [{"von": f"ein.{s}", "nach": f"ig{s}.a"}, {"von": "gi.aus", "nach": f"ig{s}.b"}]

    # sweep source Oscillator: a triangle lfo, free (Rate, Retrig holds it at its start) or one of eight beat-locked ones, then Free / Synced
    kn += [{"id": "rf", "art": "lfo", "form": 1, "neustart": 1}, {"id": "rw", "art": "wahl", "n": 8, "blende": 50},
           {"id": "sy", "art": "wahl", "n": 2, "blende": 50}, {"id": "oh", "art": "mul", "b": 0.5}, {"id": "ot", "art": "mul"}]
    kt += [{"von": "rate.aus", "nach": "rf.rate"}, {"von": "retrig.aus", "nach": "rf.trig"}, {"von": "div.aus", "nach": "rw.wahl"}]
    for i, t in enumerate(TAKT_BEATS):
        kn.append({"id": f"rs{i}", "art": "lfo", "form": 1, "takt": t})
        kt.append({"von": f"rs{i}.aus", "nach": f"rw.e{i + 1}"})
    kt += [{"von": "rf.aus", "nach": "sy.e1"}, {"von": "rw.aus", "nach": "sy.e2"}, {"von": "sync.aus", "nach": "sy.wahl"},
           {"von": "sy.aus", "nach": "oh.a"}, {"von": "oh.aus", "nach": "ot.a"}, {"von": "oscsw.aus", "nach": "ot.b"}]

    # sweep source Envelope: peak follower (attack 5 ms, Release knob) of the mono sum after the input trim, level / threshold,
    # e = 1 - 2^(-4 x): linear near zero, 0.94 at the threshold, saturating towards 1
    kn += [{"id": "dm", "art": "add"}, {"id": "dh", "art": "mul", "b": 0.5}, {"id": "fo", "art": "folger", "an": 5},
           {"id": "ts", "art": "mul", "b": -DB_ST}, {"id": "tl", "art": "transponiere", "hz": 1}, {"id": "en", "art": "mul"},
           {"id": "es", "art": "mul", "b": -48}, {"id": "ex", "art": "transponiere", "hz": 1}, {"id": "ne", "art": "mul", "b": -1},
           {"id": "ue", "art": "add", "b": 1}, {"id": "et", "art": "mul"}]
    kt += [{"von": "igl.aus", "nach": "dm.a"}, {"von": "igr.aus", "nach": "dm.b"}, {"von": "dm.aus", "nach": "dh.a"},
           {"von": "dh.aus", "nach": "fo.x"}, {"von": "rel.aus", "nach": "fo.ab"},
           {"von": "thr.aus", "nach": "ts.a"}, {"von": "ts.aus", "nach": "tl.st"},
           {"von": "fo.aus", "nach": "en.a"}, {"von": "tl.aus", "nach": "en.b"},
           {"von": "en.aus", "nach": "es.a"}, {"von": "es.aus", "nach": "ex.st"}, {"von": "ex.aus", "nach": "ne.a"}, {"von": "ne.aus", "nach": "ue.a"},
           {"von": "ue.aus", "nach": "et.a"}, {"von": "envsw.aus", "nach": "et.b"}]

    # the sweep position p = Manual + Oscillator + Envelope; Bounce adds the ringing of a 20 Hz two-pole filter (its high-pass output)
    kn += [{"id": "p", "art": "add"}, {"id": "bs", "art": "svf", "cutoff": BOUNCE_HZ, "reso": BOUNCE_RESO}, {"id": "bh", "art": "mul"},
           {"id": "bg", "art": "mul", "b": -BOUNCE_GAIN}, {"id": "pb", "art": "add"}]
    kt += [{"von": "manual.aus", "nach": "p.a"}, {"von": "ot.aus", "nach": "p.b"}, {"von": "et.aus", "nach": "p.c"},
           {"von": "p.aus", "nach": "bs.x"}, {"von": "bs.hp", "nach": "bh.a"}, {"von": "bounce.aus", "nach": "bh.b"},
           {"von": "bh.aus", "nach": "bg.a"}, {"von": "p.aus", "nach": "pb.a"}, {"von": "bg.aus", "nach": "pb.b"}]

    # the delay of the Aux line in ms: 8 ms * 2^(-p * 54 / 12); both lines of a side use it, so Main is twice Aux
    kn += [{"id": "ds", "art": "mul", "b": -BEREICH_ST}, {"id": "dt", "art": "transponiere", "hz": LANGSAM_MS}]
    kt += [{"von": "pb.aus", "nach": "ds.a"}, {"von": "ds.aus", "nach": "dt.st"}]

    # the wet level follows 1 - feedback^2 (as in fx-flanger-sync), the signed feedback gain, and the output scale 1 - depth^2 / 2
    kn += [{"id": "fq", "art": "mul"}, {"id": "nfq", "art": "mul", "b": -1}, {"id": "pg", "art": "add", "b": 1},
           {"id": "ng", "art": "mul", "b": -2}, {"id": "sg", "art": "add", "b": 1}, {"id": "fbs", "art": "mul"},
           {"id": "dd", "art": "mul"}, {"id": "nd", "art": "mul", "b": -0.5}, {"id": "nrm", "art": "add", "b": 1}]
    kt += [{"von": "feedback.aus", "nach": "fq.a"}, {"von": "feedback.aus", "nach": "fq.b"}, {"von": "fq.aus", "nach": "nfq.a"}, {"von": "nfq.aus", "nach": "pg.a"},
           {"von": "fbinv.aus", "nach": "ng.a"}, {"von": "ng.aus", "nach": "sg.a"}, {"von": "feedback.aus", "nach": "fbs.a"}, {"von": "sg.aus", "nach": "fbs.b"},
           {"von": "depth.aus", "nach": "dd.a"}, {"von": "depth.aus", "nach": "dd.b"}, {"von": "dd.aus", "nach": "nd.a"}, {"von": "nd.aus", "nach": "nrm.a"}]

    for s in ("l", "r"):
        # Low Cut in the delay branch only, the dry signal goes round it; the feedback joins after it
        kn += [{"id": f"hp{s}", "art": "svf", "reso": 0}, {"id": f"in{s}", "art": "add"}, {"id": f"fb{s}", "art": "mul"}]
        kt += [{"von": f"ig{s}.aus", "nach": f"hp{s}.x"}, {"von": "lowcut.aus", "nach": f"hp{s}.cutoff"},
               {"von": f"hp{s}.hp", "nach": f"in{s}.a"}, {"von": f"fb{s}.aus", "nach": f"in{s}.b"}]
        # the two lines in series: Aux after the first, Main after the second; the loop closes through the line input (one sample late)
        kn += [{"id": f"a{s}", "art": "leitung", "max": LANGSAM_MS, "glatt": 4}, {"id": f"b{s}", "art": "leitung", "max": LANGSAM_MS, "glatt": 4}]
        kt += [{"von": f"in{s}.aus", "nach": f"a{s}.x"}, {"von": "dt.aus", "nach": f"a{s}.zeit"},
               {"von": f"a{s}.aus", "nach": f"b{s}.x"}, {"von": "dt.aus", "nach": f"b{s}.zeit"}]
        # Mode: the tapped signal (Shallow Aux, Deep Main, Wide Main left and Aux right) and its polarity (Main is inverted)
        kn += [{"id": f"tp{s}", "art": "wahl", "n": 3, "blende": 20}, {"id": f"po{s}", "art": "wahl", "n": 3, "blende": 20}]
        kt += [{"von": f"a{s}.aus", "nach": f"tp{s}.e1"}, {"von": f"b{s}.aus", "nach": f"tp{s}.e2"}, {"von": f"b{s}.aus" if s == "l" else f"a{s}.aus", "nach": f"tp{s}.e3"},
               {"von": "mode.aus", "nach": f"tp{s}.wahl"},
               {"von": "eins.aus", "nach": f"po{s}.e1"}, {"von": "meins.aus", "nach": f"po{s}.e2"}, {"von": "meins.aus" if s == "l" else "eins.aus", "nach": f"po{s}.e3"},
               {"von": "mode.aus", "nach": f"po{s}.wahl"}]
        kt += [{"von": f"tp{s}.aus", "nach": f"fb{s}.a"}, {"von": "fbs.aus", "nach": f"fb{s}.b"}]
        # wet = tap * polarity * (1 - fb^2); dry = input * Depth; out = (wet + dry) * scale * Output
        kn += [{"id": f"tw{s}", "art": "mul"}, {"id": f"wt{s}", "art": "mul"}, {"id": f"dr{s}", "art": "mul"}, {"id": f"su{s}", "art": "add"},
               {"id": f"sn{s}", "art": "mul"}, {"id": f"o{s}", "art": "mul"}]
        kt += [{"von": f"tp{s}.aus", "nach": f"tw{s}.a"}, {"von": f"po{s}.aus", "nach": f"tw{s}.b"},
               {"von": f"tw{s}.aus", "nach": f"wt{s}.a"}, {"von": "pg.aus", "nach": f"wt{s}.b"},
               {"von": f"ig{s}.aus", "nach": f"dr{s}.a"}, {"von": "depth.aus", "nach": f"dr{s}.b"},
               {"von": f"wt{s}.aus", "nach": f"su{s}.a"}, {"von": f"dr{s}.aus", "nach": f"su{s}.b"},
               {"von": f"su{s}.aus", "nach": f"sn{s}.a"}, {"von": "nrm.aus", "nach": f"sn{s}.b"},
               {"von": f"sn{s}.aus", "nach": f"o{s}.a"}, {"von": "go.aus", "nach": f"o{s}.b"}, {"von": f"o{s}.aus", "nach": f"aus.{s}"}]

    wirkt_osc = {"ueber": ["oscsw", 0.5]}
    frei = {"alle": [{"ueber": ["oscsw", 0.5]}, {"unter": ["sync", 0.5]}]}
    p = panel(NAME, "Classic Flanger", [["sweepsec", "oscsec", "envsec"], ["flangesec", "levelsec"]], [
        {"id": "sweepsec", "title": "SWEEP", "cols": 2, "controls": [knob("manual", "Manual", 2, "percent"), knob("bounce", "Bounce", 10, "percent", default=0)]},
        {"id": "oscsec", "title": "OSCILLATOR", "cols": 2, "controls": [
            {"id": "oscsw", "type": "switch", "label": "Oscillator", "bind": {"param": "k17"}, "default": 1},
            {"id": "sync", "type": "switch", "label": "Sync", "bind": {"param": "k4"}, "default": 0, "wirkt": wirkt_osc,
             "wirkt_text": "Oscillator is off: switch it on"},
            knob("rate", "Rate", 3, "hz", wirkt=frei, wirkt_text="Needs Oscillator on and Sync off"),
            wahl_steuerung("div", "Division", 5, TEILER, default=TEILER_VORGABE,
                           wirkt={"alle": [{"ueber": ["oscsw", 0.5]}, {"ueber": ["sync", 0.5]}]}, wirkt_text="Needs Oscillator on and Sync on"),
            {"id": "retrig", "type": "switch", "label": "Retrig", "bind": {"param": "k15"}, "default": 0, "wirkt": frei,
             "wirkt_text": "Needs Oscillator on and Sync off"}]},
        {"id": "envsec", "title": "ENVELOPE", "cols": 2, "controls": [
            {"id": "envsw", "type": "switch", "label": "Envelope", "bind": {"param": "k16"}, "default": 0, "span": 2},
            knob("thr", "Threshold", 8, "db", wirkt={"ueber": ["envsw", 0.5]}, wirkt_text="Envelope is off: switch it on"),
            knob("rel", "Release", 9, "ms", wirkt={"ueber": ["envsw", 0.5]}, wirkt_text="Envelope is off: switch it on")]},
        {"id": "flangesec", "title": "FLANGER", "cols": 3, "controls": [
            knob("depth", "Depth", 1, "percent", default=1), knob("feedback", "Feedback", 6, "percent", default=0.3),
            {"id": "fbinv", "type": "switch", "label": "Feedback Inv", "bind": {"param": "k7"}, "default": 0,
             "wirkt": {"ueber": ["feedback", 0.01]}, "wirkt_text": "Feedback is at zero: raise it"},
            knob("lowcut", "Low Cut", 11, "hz", default=0),
            wahl_steuerung("mode", "Mode", 14, ["Shallow", "Deep", "Wide"], default=1, span=2)]},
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
