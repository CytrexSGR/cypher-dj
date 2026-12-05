#!/usr/bin/env python3
"""Builds the Cypher Vast device `fx-hall-weit`: a very large reverb with a soft, long tail, built from existing blocks only, with its panel.

Structure (all existing node kinds, none added):
  input -> input gate (Kill, Freeze) -> pre-delay (`leitung`, 0..2000 ms) -> + loop return -> `fdn` (eight lines, wet only, own mix fixed at 1)
        -> `eq` (low shelf 350 Hz, high shelf 2 kHz, shared Q, 20 Hz high-pass) -+-> tap of the outer loop
                                                                         +-> `rueckwaerts` (reversed tail, blended by the negative half of Decay) -> wet
  outer loop: eq output -> gain (Feedback) -> `saett` (soft limit of the tail) -> `leitung` (about 15 ms, modulated by Mod rate / Mod depth) -> + loop return
  dry/wet: the shared `mischung` of build_modulation.py, so Kill and Freeze never touch the dry signal.

Knobs (the 12 of the rebuild document): Mix, Decay (bipolar: right half normal decay from dense to very long, left half blends in the reversed
tail), Size, Predelay, Low, High, Mod depth, Mod rate, Feedback, Resonance, Freeze, Kill. The ranges are chosen, not measured.

Run after changing the tables:  python3 build_reverb_weit.py   (writes demos/ and paneele/, deterministic).
"""
import math
import pathlib

from build_modulation import graph, knob, mischung, panel, regler, schreibe

HIER = pathlib.Path(__file__).parent

# Outer loop gain at Feedback 1 ("infinite"): just above the loss of the tail at 60 s, so the soft limit of the loop holds the tail (measured by
# tests/fx_hall_weit.rs, `MESS ... hold`)
HALT_FB = 0.024
# Level at which the loop limits the tail (peak of the loop signal)
SCHLEIFE_PEGEL = 0.01
# Base time of the loop delay in ms and its swing at Mod depth 1
SCHLEIFE_MS = 15.0
SCHLEIFE_HUB = 1.5
# the piece of a half-range that a `regler` with a middle value may not collapse to (the middle must lie strictly inside)
EPS = 1e-6


def schalter(cid, label, k, **w):
    return {"id": cid, "type": "switch", "label": label, "bind": {"param": f"k{k}"}, "default": 0, **w}


def hall_weit():
    namen = {1: "Mix", 2: "Decay", 3: "Size", 4: "Predelay", 5: "Low", 6: "High", 7: "Mod depth", 8: "Mod rate", 9: "Feedback",
             10: "Resonance", 11: "Freeze", 12: "Kill"}
    kn = [{"id": "ein", "art": "eingang"}, {"id": "aus", "art": "ausgang"},
          regler(1, "mix", min=0, max=1, mitte=0.35),
          # Decay is one bipolar knob read by four knob nodes (the first, gv, is the one the panel shows: -1 .. +1): gv also sets the window of the
          # reversed tail, dr is the decay of the right half (0.3 s at the middle, 40 s at the end, flat on the left), dl lengthens the decay on the
          # left half (x10 at the end) and inv is the reversed share (0 on the right half, 1 at the left end)
          regler(2, "gv", min=-1, max=1),
          regler(2, "dr", min=0.3, max=40, log=1, mitte=0.3 + EPS),
          regler(2, "dl", min=10, max=1, log=1, mitte=1 + EPS),
          regler(2, "inv", min=1, max=0, mitte=EPS),
          regler(3, "size", min=0.25, max=4, log=1, mitte=1),
          regler(4, "pre", min=0, max=2000, mitte=60),
          regler(5, "low", min=-24, max=6, mitte=0),
          regler(6, "high", min=-24, max=6, mitte=0),
          regler(7, "depth", min=0, max=1, mitte=0.3),
          regler(8, "rate", min=0, max=5, mitte=0.5),
          regler(9, "fb", min=0, max=1.1, mitte=0.5),
          regler(10, "res", min=0.5, max=2.5, mitte=0.707),
          regler(11, "freeze", min=0, max=1, mitte=EPS),
          regler(12, "kill", min=0, max=1, mitte=EPS)]
    kt = []

    # --- gates: input level (1 - kill) * (1 - freeze)
    kn += [{"id": "nk", "art": "mul", "b": -1}, {"id": "ik", "art": "add", "b": 1},
           {"id": "nf", "art": "mul", "b": -1}, {"id": "inf", "art": "add", "b": 1}, {"id": "ig", "art": "mul"}]
    kt += [{"von": "kill.aus", "nach": "nk.a"}, {"von": "nk.aus", "nach": "ik.a"},
           {"von": "freeze.aus", "nach": "nf.a"}, {"von": "nf.aus", "nach": "inf.a"},
           {"von": "ik.aus", "nach": "ig.a"}, {"von": "inf.aus", "nach": "ig.b"}]
    # Feedback: fe = Feedback while open, 1 ("infinite") while frozen. w6 = fe^6 pulls the decay from
    # the Decay value dd towards 60 s (a high power, so that the 0.5 fill of Feedback adds under 1 s and Decay stays the decay knob);
    # the outer loop gain go = HALT_FB * fe^6 only starts to matter near the top, where it replaces the last losses of the tail
    kn += [{"id": "dd", "art": "mul"}, {"id": "e1", "art": "mul"}, {"id": "fe", "art": "add"}, {"id": "w", "art": "mul"},
           {"id": "nw", "art": "mul", "b": -1}, {"id": "iw", "art": "add", "b": 1}, {"id": "t1", "art": "mul"}, {"id": "t2", "art": "mul", "b": 60},
           {"id": "de", "art": "add"}, {"id": "w4", "art": "mul"}, {"id": "w6", "art": "mul"}, {"id": "go", "art": "mul", "b": HALT_FB}]
    kt += [{"von": "dr.aus", "nach": "dd.a"}, {"von": "dl.aus", "nach": "dd.b"},
           {"von": "fb.aus", "nach": "e1.a"}, {"von": "inf.aus", "nach": "e1.b"}, {"von": "e1.aus", "nach": "fe.a"}, {"von": "freeze.aus", "nach": "fe.b"},
           {"von": "fe.aus", "nach": "w.a"}, {"von": "fe.aus", "nach": "w.b"},
           {"von": "w6.aus", "nach": "nw.a"}, {"von": "nw.aus", "nach": "iw.a"}, {"von": "dd.aus", "nach": "t1.a"}, {"von": "iw.aus", "nach": "t1.b"},
           {"von": "w6.aus", "nach": "t2.a"}, {"von": "t1.aus", "nach": "de.a"}, {"von": "t2.aus", "nach": "de.b"},
           {"von": "w.aus", "nach": "w4.a"}, {"von": "w.aus", "nach": "w4.b"}, {"von": "w4.aus", "nach": "w6.a"}, {"von": "w.aus", "nach": "w6.b"},
           {"von": "w6.aus", "nach": "go.a"}]
    # damping corner: 7 kHz, opening to 20 kHz towards the top of Feedback and while frozen (a held tail would otherwise lose its highs in seconds)
    kn += [{"id": "hm", "art": "mul", "b": 13000}, {"id": "hh", "art": "add", "b": 7000}]
    kt += [{"von": "w4.aus", "nach": "hm.a"}, {"von": "hm.aus", "nach": "hh.a"}, {"von": "hh.aus", "nach": "f.hoch"}]

    # --- the structure
    kn += [{"id": "f", "art": "fdn", "mix": 1.0, "pre": 0.0, "tief": 1.0},
           {"id": "q", "art": "eq", "t1": 2, "f1": 350.0, "t2": 3, "f2": 2000.0, "t3": 5, "f3": 20.0},
           {"id": "r", "art": "rueckwaerts", "fb": 0.0}]
    kt += [{"von": "de.aus", "nach": "f.decay"}, {"von": "size.aus", "nach": "f.groesse"}, {"von": "depth.aus", "nach": "f.mod"},
           {"von": "low.aus", "nach": "q.g1"}, {"von": "high.aus", "nach": "q.g2"}, {"von": "res.aus", "nach": "q.q1"}, {"von": "res.aus", "nach": "q.q2"},
           {"von": "f.l", "nach": "q.l"}, {"von": "f.r", "nach": "q.r"},
           {"von": "q.l", "nach": "r.l"}, {"von": "q.r", "nach": "r.r"}, {"von": "rw.aus", "nach": "r.zeit"}, {"von": "inv.aus", "nach": "r.mix"}]
    # window of the reversed tail: 1400 - 1100 * gv ms (300 ms at +1, 1400 at 0, 2500 at -1); only audible on the left half
    kn += [{"id": "rwm", "art": "mul", "b": -1100}, {"id": "rw", "art": "add", "b": 1400}]
    kt += [{"von": "gv.aus", "nach": "rwm.a"}, {"von": "rwm.aus", "nach": "rw.a"}]
    # loop modulation: the delay of the loop swings by Mod depth * SCHLEIFE_HUB ms at Mod rate (right side a quarter period behind)
    kn += [{"id": "hub", "art": "mul", "b": SCHLEIFE_HUB}]
    kt += [{"von": "depth.aus", "nach": "hub.a"}]
    for s, form in (("l", 0), ("r", 1)):
        kn += [{"id": f"gi{s}", "art": "mul"}, {"id": f"pd{s}", "art": "leitung", "max": 2000},
               {"id": f"si{s}", "art": "add"},
               {"id": f"fm{s}", "art": "mul"}, {"id": f"sa{s}", "art": "saett", "antrieb": round(-20 * math.log10(SCHLEIFE_PEGEL), 3)},
               {"id": f"sc{s}", "art": "mul", "b": SCHLEIFE_PEGEL},
               {"id": f"mo{s}", "art": "lfo", "form": form}, {"id": f"mm{s}", "art": "mul"}, {"id": f"lz{s}", "art": "add", "b": SCHLEIFE_MS},
               {"id": f"lp{s}", "art": "leitung", "max": 30}]
        kt += [{"von": f"ein.{s}", "nach": f"gi{s}.a"}, {"von": "ig.aus", "nach": f"gi{s}.b"},
               {"von": f"gi{s}.aus", "nach": f"pd{s}.x"}, {"von": "pre.aus", "nach": f"pd{s}.zeit"},
               {"von": f"pd{s}.aus", "nach": f"si{s}.a"}, {"von": f"lp{s}.aus", "nach": f"si{s}.b"},
               {"von": f"si{s}.aus", "nach": f"f.{s}"},
               {"von": f"q.{s}", "nach": f"fm{s}.a"}, {"von": "go.aus", "nach": f"fm{s}.b"},
               {"von": f"fm{s}.aus", "nach": f"sa{s}.x"}, {"von": f"sa{s}.aus", "nach": f"sc{s}.a"}, {"von": f"sc{s}.aus", "nach": f"lp{s}.x"},
               {"von": "rate.aus", "nach": f"mo{s}.rate"}, {"von": f"mo{s}.aus", "nach": f"mm{s}.a"}, {"von": "hub.aus", "nach": f"mm{s}.b"},
               {"von": f"mm{s}.aus", "nach": f"lz{s}.a"}, {"von": f"lz{s}.aus", "nach": f"lp{s}.zeit"}]
    # soft limit of the wet signal (tanh at half scale, twice back: linear below about 0.3, never above 2) so that the extremes of Feedback, Low and
    # High stay inside +-4 with the dry signal added
    for s in ("l", "r"):
        kn += [{"id": f"ol{s}", "art": "saett", "antrieb": -6.021}, {"id": f"ov{s}", "art": "mul", "b": 2}]
        kt += [{"von": f"r.{s}", "nach": f"ol{s}.x"}, {"von": f"ol{s}.aus", "nach": f"ov{s}.a"}]
    mischung(kn, kt, {"l": "ovl.aus", "r": "ovr.aus"})

    p = panel("fx-hall-weit", "Vast", [["raum", "ton", "fahne", "halt", "outsec"]], [
        {"id": "raum", "title": "ROOM", "cols": 3, "controls": [
            knob("decay", "Decay", 2, "raw", einheitlos=True, span=3), knob("size", "Size", 3, "raw", einheitlos=True), knob("pre", "Predelay", 4, "ms", span=2)]},
        {"id": "ton", "title": "TONE", "cols": 3, "controls": [
            knob("low", "Low", 5, "db"), knob("high", "High", 6, "db"), knob("res", "Resonance", 10, "raw", einheitlos=True)]},
        {"id": "fahne", "title": "TAIL", "cols": 3, "controls": [
            knob("depth", "Mod depth", 7, "percent"), knob("rate", "Mod rate", 8, "hz"), knob("fb", "Feedback", 9, "raw", einheitlos=True)]},
        {"id": "halt", "title": "HOLD", "cols": 1, "controls": [schalter("freeze", "Freeze", 11), schalter("kill", "Kill", 12)]},
        {"id": "outsec", "title": "OUT", "cols": 1, "controls": [knob("mix", "Mix", 1, "percent")]},
    ])
    return graph("fx-hall-weit", namen, kn, kt), p


GERAETE = {"fx-hall-weit": hall_weit}


def main():
    for name, fn in GERAETE.items():
        g, p = fn()
        schreibe(HIER / "demos" / f"{name}.json", g)
        schreibe(HIER / "paneele" / f"{name}.json", p)
        print(f"wrote {name}: {len(g['knoten'])} nodes, {len(g['kanten'])} edges")


if __name__ == "__main__":
    main()
