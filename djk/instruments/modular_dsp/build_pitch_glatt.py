#!/usr/bin/env python3
"""Builds the Cypher Smooth Shifter `fx-pitch-glatt`: a de-glitched pitch shifter with a main and a tap delay output, two feedbacks with a
shelf EQ in the way back, seven modes and a 400 ms repeat, with its front panel. Existing blocks only: `tonhoehe` (two copies, splice search
off and on), `leitung`, `wahl`, `eq`, `saett`, `rueckwaerts`, `sh`, `lfo`, `transponiere`, `glatt`.

Signal flow:  in (mono sum) -> Input gain -> Repeat loop (a 400 ms line that holds the last 400 ms) + feedback -> shifter (Algorithm picks
simple or splice search) -> [reverse] -> main delay -> Main level -> out.  The same pre-shifter signal also feeds the tap delay (Tap Delay) ->
Tap level -> out.  Feedback = main delay out * Feedback + tap delay out * Tap Feedback -> low and high shelf (FB Low, FB High) -> saturator ->
back to the shifter input.  Mix blends the input (both sides) with the wet sum.
Mode (k2) picks what the other knobs mean, one row of a lookup table per setting:
  Pitch    shifter at Pitch (st), no delay step              Micro    Pitch scaled by 1/10 (+-12 st shown = +1.2 / -1.2 st, ratio 1.07 / 0.93)
  Extend   shifter at Pitch, window = the Delay step         Delay    shifter at Pitch plus the Delay step (a grid of 6.25 ms)
  Random   no shift, Delay step plus 0..25 ms drifting at a rate set by Pitch
  Flange   no shift, Delay step plus 0..10 ms swept by a sine at a rate set by Pitch
  Reverse  shifter at Pitch, then the last Delay-step milliseconds played backward
Run after changing the tables:  python3 build_pitch_glatt.py   (writes demos/ and paneele/, deterministic).
Ranges are chosen, not measured, except Pitch (-24..+12 st is the ratio 0.25..2.0), Delay (0..393.75 ms in 6.25 ms steps), Feedback (0..1).
"""
import pathlib

from build_modulation import graph, knob, mischung, panel, regler, schreibe, wahl_steuerung

HIER = pathlib.Path(__file__).parent
DB_ZU_ST = 1.9931535      # semitones per dB: `transponiere` (hz 1) is then a gain of 10^(dB/20)
SCHRITT = 6.25            # ms per delay step
MODI = ["Pitch", "Micro", "Extend", "Delay", "Random", "Flange", "Reverse"]
# per mode (index as MODI): factor on the Pitch knob for the shifter, 1 if the Delay step is added to the main delay, amplitude (half range, ms)
# of the modulation, 0 none; the source of the modulation is picked below (Random: the sh, Flange: the lfo)
TAB_ST = [1.0, 0.1, 1.0, 1.0, 0.0, 0.0, 1.0]
TAB_RASTER = [0.0, 0.0, 0.0, 1.0, 1.0, 1.0, 0.0]
TAB_MOD = [0.0, 0.0, 0.0, 0.0, 12.5, 5.0, 0.0]
EQ_TIEF, EQ_HOCH = 250.0, 4000.0      # corners of the feedback shelves (Hz), chosen


def konst(kid, wert):
    return {"id": kid, "art": "konst", "wert": wert}


def tabelle(kn, kt, kid, eintraege):
    """A `wahl` with one entry per mode: floats become a `konst`, strings are signal ports. The Mode knob picks the row."""
    kn.append({"id": kid, "art": "wahl", "n": len(eintraege), "blende": 20})
    for i, e in enumerate(eintraege):
        if isinstance(e, str):
            kt.append({"von": e, "nach": f"{kid}.e{i + 1}"})
        else:
            cid = f"{kid}c{i + 1}"
            kn.append(konst(cid, e))
            kt.append({"von": f"{cid}.aus", "nach": f"{kid}.e{i + 1}"})
    kt.append({"von": "mode.aus", "nach": f"{kid}.wahl"})


def pitch_glatt():
    namen = {1: "Pitch", 2: "Mode", 3: "Algorithm", 4: "Delay", 5: "Tap Delay", 6: "Out Delay", 7: "Feedback", 8: "Tap Feedback", 9: "FB Low",
             10: "FB High", 11: "Tap Level", 12: "Mix", 13: "Level", 14: "Input", 15: "Repeat"}
    kn = [{"id": "ein", "art": "eingang"},
          regler(1, "pitch", min=-24, max=12), regler(2, "mode", min=0, max=1), regler(3, "algorithm", min=0, max=1),
          regler(4, "delay", min=0, max=64 * SCHRITT - SCHRITT, mitte=6 * SCHRITT), regler(5, "tapdelay", min=0, max=393.75, mitte=100),
          regler(6, "outdelay", min=0, max=393.75, mitte=50), regler(7, "feedback", min=0, max=1, mitte=0.35),
          regler(8, "tapfeedback", min=0, max=1, mitte=0.35), regler(9, "fblow", min=-12, max=12, mitte=0), regler(10, "fbhigh", min=-12, max=12, mitte=0),
          regler(11, "taplevel", min=-60, max=0, mitte=-12), regler(12, "mix", min=0, max=1), regler(13, "level", min=-60, max=0, mitte=-6),
          regler(14, "input", min=-24, max=3, mitte=0), regler(15, "repeat", min=0, max=1), {"id": "aus", "art": "ausgang"}]
    kt = []
    # mono sum and Input gain (dB -> linear gain)
    kn += [{"id": "ms", "art": "add"}, {"id": "mo", "art": "mul", "b": 0.5}, {"id": "idb", "art": "mul", "b": DB_ZU_ST},
           {"id": "ig", "art": "transponiere", "hz": 1}, {"id": "lv", "art": "mul"}]
    kt += [{"von": "ein.l", "nach": "ms.a"}, {"von": "ein.r", "nach": "ms.b"}, {"von": "ms.aus", "nach": "mo.a"},
           {"von": "input.aus", "nach": "idb.a"}, {"von": "idb.aus", "nach": "ig.st"}, {"von": "mo.aus", "nach": "lv.a"}, {"von": "ig.aus", "nach": "lv.b"}]
    # Repeat: a 400 ms line holds what it has heard. rg (smoothed 0/1) closes the line on itself and shuts the input; open, the line is only
    # written, so the path in front of the shifter has no delay. rl.x is the shifter's source xr, so closed it plays its own last 400 ms.
    kn += [{"id": "rg", "art": "glatt", "zeit": 0.02}, {"id": "rn", "art": "mul", "b": -1}, {"id": "ri", "art": "add", "b": 1}, {"id": "xin", "art": "mul"},
           {"id": "rl", "art": "leitung", "zeit": 400, "max": 400, "glatt": 0}, {"id": "rf", "art": "mul"}, {"id": "xr", "art": "add"}]
    kt += [{"von": "repeat.aus", "nach": "rg.x"}, {"von": "rg.aus", "nach": "rn.a"}, {"von": "rn.aus", "nach": "ri.a"},
           {"von": "lv.aus", "nach": "xin.a"}, {"von": "ri.aus", "nach": "xin.b"},
           {"von": "xr.aus", "nach": "rl.x"}, {"von": "rl.aus", "nach": "rf.a"}, {"von": "rg.aus", "nach": "rf.b"},
           {"von": "xin.aus", "nach": "xr.a"}, {"von": "rf.aus", "nach": "xr.b"}]
    # the 64 delay steps of 6.25 ms: t = (Delay + half a step) / 64 steps; the high digit picks 0, 50 .. 350 ms, the low digit one of 8 values
    kn += [{"id": "dp", "art": "add", "b": SCHRITT / 2}, {"id": "dt", "art": "mul", "b": 1 / (64 * SCHRITT)},
           {"id": "hw", "art": "wahl", "n": 8, "blende": 0}, {"id": "d8", "art": "mul", "b": 8}, {"id": "hn", "art": "mul", "b": -1 / (8 * SCHRITT)},
           {"id": "du", "art": "add"}, {"id": "lw", "art": "wahl", "n": 8, "blende": 0}, {"id": "ds", "art": "add"}]
    kt += [{"von": "delay.aus", "nach": "dp.a"}, {"von": "dp.aus", "nach": "dt.a"}, {"von": "dt.aus", "nach": "hw.wahl"},
           {"von": "dt.aus", "nach": "d8.a"}, {"von": "hw.aus", "nach": "hn.a"}, {"von": "d8.aus", "nach": "du.a"}, {"von": "hn.aus", "nach": "du.b"},
           {"von": "du.aus", "nach": "lw.wahl"}, {"von": "hw.aus", "nach": "ds.a"}, {"von": "lw.aus", "nach": "ds.b"}]
    for j in range(8):
        kn += [konst(f"h{j}", j * 8 * SCHRITT), konst(f"l{j}", j * SCHRITT)]
        kt += [{"von": f"h{j}.aus", "nach": f"hw.e{j + 1}"}, {"von": f"l{j}.aus", "nach": f"lw.e{j + 1}"}]
    # the modulation sources: Random = a sample and hold gliding to a new value every period (rate and glide from Pitch: one value at 10 Hz and
    # 100 ms for 0 st, twice as fast per octave), Flange = a sine at 0.8 Hz * 2^(1.5 * Pitch / 12)
    kn += [{"id": "pn", "art": "mul", "b": -1}, {"id": "rr", "art": "transponiere", "hz": 10}, {"id": "rgl", "art": "transponiere", "hz": 100},
           {"id": "zf", "art": "sh"}, {"id": "p15", "art": "mul", "b": 1.5}, {"id": "fr", "art": "transponiere", "hz": 0.8},
           {"id": "lfo", "art": "lfo", "form": 0}]
    kt += [{"von": "pitch.aus", "nach": "pn.a"}, {"von": "pitch.aus", "nach": "rr.st"}, {"von": "pn.aus", "nach": "rgl.st"},
           {"von": "rr.aus", "nach": "zf.rate"}, {"von": "rgl.aus", "nach": "zf.glatt"},
           {"von": "pitch.aus", "nach": "p15.a"}, {"von": "p15.aus", "nach": "fr.st"}, {"von": "fr.aus", "nach": "lfo.rate"}]
    # per-mode tables (rows in the order of MODI)
    tabelle(kn, kt, "fst", TAB_ST)
    tabelle(kn, kt, "fra", TAB_RASTER)
    tabelle(kn, kt, "fma", TAB_MOD)
    tabelle(kn, kt, "fms", [0.0, 0.0, 0.0, 0.0, "zf.aus", "lfo.aus", 0.0])
    tabelle(kn, kt, "ffe", [50.0, 50.0, "ds.aus", 50.0, 50.0, 50.0, 50.0])
    # the feedback loop: both delay outputs, scaled, through the shelves and the saturator, back in front of the shifter
    kn += [{"id": "sum", "art": "add"}, {"id": "st", "art": "mul"}]
    kt += [{"von": "pitch.aus", "nach": "st.a"}, {"von": "fst.aus", "nach": "st.b"}]
    kn += [{"id": "ta", "art": "tonhoehe", "koepfe": 2, "deglitch": 0, "mix": 1}, {"id": "tb", "art": "tonhoehe", "koepfe": 2, "deglitch": 1, "mix": 1},
           {"id": "alg", "art": "wahl", "n": 2, "blende": 20}]
    kt += [{"von": "sum.aus", "nach": "ta.x"}, {"von": "st.aus", "nach": "ta.st"}, {"von": "ffe.aus", "nach": "ta.fenster"},
           {"von": "sum.aus", "nach": "tb.x"}, {"von": "st.aus", "nach": "tb.st"}, {"von": "ffe.aus", "nach": "tb.fenster"},
           {"von": "ta.aus", "nach": "alg.e1"}, {"von": "tb.aus", "nach": "alg.e2"}, {"von": "algorithm.aus", "nach": "alg.wahl"}]
    # Reverse mode plays the shifter output backward in segments of the Delay step (20 ms at the least), the others pass it
    kn += [{"id": "rv", "art": "rueckwaerts", "zeit": 100, "fb": 0, "mix": 1, "max": 400}]
    kt += [{"von": "alg.aus", "nach": "rv.x"}, {"von": "ds.aus", "nach": "rv.zeit"}]
    tabelle(kn, kt, "fqu", ["alg.aus", "alg.aus", "alg.aus", "alg.aus", "alg.aus", "alg.aus", "rv.l"])
    # main delay = Out Delay + (Delay step in the modes that use it) + the modulation; the tap delay reads the signal in front of the shifter
    kn += [{"id": "gm", "art": "mul"}, {"id": "m1", "art": "add", "b": 1}, {"id": "mm", "art": "mul"}, {"id": "zt", "art": "add"},
           {"id": "lm", "art": "leitung", "max": 800, "glatt": 15}, {"id": "ld", "art": "leitung", "max": 400, "glatt": 15}]
    kt += [{"von": "ds.aus", "nach": "gm.a"}, {"von": "fra.aus", "nach": "gm.b"}, {"von": "fms.aus", "nach": "m1.a"},
           {"von": "m1.aus", "nach": "mm.a"}, {"von": "fma.aus", "nach": "mm.b"},
           {"von": "outdelay.aus", "nach": "zt.a"}, {"von": "gm.aus", "nach": "zt.b"}, {"von": "mm.aus", "nach": "zt.c"},
           {"von": "fqu.aus", "nach": "lm.x"}, {"von": "zt.aus", "nach": "lm.zeit"},
           {"von": "sum.aus", "nach": "ld.x"}, {"von": "tapdelay.aus", "nach": "ld.zeit"}]
    # feedback: shelves (the `eq` node, band 1 low shelf, band 2 high shelf) and the saturator; its output closes the loop through the lines
    kn += [{"id": "fm", "art": "mul"}, {"id": "fd", "art": "mul"}, {"id": "fs", "art": "add"},
           {"id": "eq", "art": "eq", "t1": 2, "f1": EQ_TIEF, "t2": 3, "f2": EQ_HOCH}, {"id": "sa", "art": "saett"}]
    kt += [{"von": "lm.aus", "nach": "fm.a"}, {"von": "feedback.aus", "nach": "fm.b"},
           {"von": "ld.aus", "nach": "fd.a"}, {"von": "tapfeedback.aus", "nach": "fd.b"}, {"von": "fm.aus", "nach": "fs.a"}, {"von": "fd.aus", "nach": "fs.b"},
           {"von": "fs.aus", "nach": "eq.x"}, {"von": "fblow.aus", "nach": "eq.g1"}, {"von": "fbhigh.aus", "nach": "eq.g2"},
           {"von": "eq.l", "nach": "sa.x"}, {"von": "xr.aus", "nach": "sum.a"}, {"von": "sa.aus", "nach": "sum.b"}]
    # levels (dB -> gain) and the wet sum
    kn += [{"id": "mdb", "art": "mul", "b": DB_ZU_ST}, {"id": "mg", "art": "transponiere", "hz": 1},
           {"id": "tdb", "art": "mul", "b": DB_ZU_ST}, {"id": "tg", "art": "transponiere", "hz": 1},
           {"id": "wm", "art": "mul"}, {"id": "wt", "art": "mul"}, {"id": "ws", "art": "add"}]
    kt += [{"von": "level.aus", "nach": "mdb.a"}, {"von": "mdb.aus", "nach": "mg.st"}, {"von": "taplevel.aus", "nach": "tdb.a"}, {"von": "tdb.aus", "nach": "tg.st"},
           {"von": "lm.aus", "nach": "wm.a"}, {"von": "mg.aus", "nach": "wm.b"}, {"von": "ld.aus", "nach": "wt.a"}, {"von": "tg.aus", "nach": "wt.b"},
           {"von": "wm.aus", "nach": "ws.a"}, {"von": "wt.aus", "nach": "ws.b"}]
    mischung(kn, kt, {"l": "ws.aus", "r": "ws.aus"})
    p = panel("fx-pitch-glatt", "Smooth Shifter", [["inp", "shift", "delays"], ["fbsec", "outsec"]], [
        {"id": "inp", "title": "IN", "cols": 1, "controls": [
            knob("input", "Input", 14, "db"), wahl_steuerung("repeat", "Repeat", 15, ["Off", "On"], default=0)]},
        {"id": "shift", "title": "SHIFT", "cols": 2, "controls": [
            wahl_steuerung("mode", "Mode", 2, MODI, default=0, span=2),
            knob("pitch", "Pitch", 1, "raw", unit="st", default=2 / 3),
            wahl_steuerung("algorithm", "Algorithm", 3, ["Simple", "Smooth"], default=1)]},
        {"id": "delays", "title": "DELAY", "cols": 3, "controls": [
            knob("delay", "Delay", 4, "ms", default=0.05, wirkt={"ist": ["mode", [2, 3, 4, 5, 6]]}, wirkt_text="Mode is Pitch or Micro: pick Extend, Delay, Random, Flange or Reverse"),
            knob("tapdelay", "Tap Delay", 5, "ms", default=0.25), knob("outdelay", "Out Delay", 6, "ms", default=0)]},
        {"id": "fbsec", "title": "FEEDBACK", "cols": 4, "controls": [
            knob("feedback", "Feedback", 7, "percent", default=0), knob("tapfeedback", "Tap Feedback", 8, "percent", default=0),
            knob("fblow", "FB Low", 9, "raw", unit="dB"), knob("fbhigh", "FB High", 10, "raw", unit="dB")]},
        {"id": "outsec", "title": "OUT", "cols": 3, "controls": [
            knob("taplevel", "Tap Level", 11, "db", default=0), knob("level", "Level", 13, "db", default=1), knob("mix", "Mix", 12, "percent", default=1)]},
    ])
    return graph("fx-pitch-glatt", namen, kn, kt), p


GERAETE = {"fx-pitch-glatt": pitch_glatt}


def main():
    for name, fn in GERAETE.items():
        g, p = fn()
        schreibe(HIER / "demos" / f"{name}.json", g)
        schreibe(HIER / "paneele" / f"{name}.json", p)
        print(f"wrote {name}: {len(g['knoten'])} nodes, {len(g['kanten'])} edges")


if __name__ == "__main__":
    main()
