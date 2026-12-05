#!/usr/bin/env python3
"""Builds the Cypher Raw Shifter `fx-pitch-roh`: a mono pitch shifter in a delay loop, left raw on purpose (two heads, no splice search,
a short fixed window), with its front panel. Built from existing blocks only: `tonhoehe`, `leitung`, `wahl`, `lfo`, `saett`.

Signal flow:  in (mono sum) -> Input gain -> + feedback -> shifter -> delay (16 steps of 7.5 ms) -> out, the delay output returns through
a saturator and the Feedback gain to the shifter input, so every round trip shifts again. Mix blends the input (both sides) with the wet signal.
Control selects what moves the pitch: Manual (the Pitch knob), Both, or Sweep (a slow up-down shift of +-Sweep cent, 0.2 Hz).
Run after changing the tables:  python3 build_pitch_roh.py   (writes demos/ and paneele/, deterministic).
Ranges are chosen, not measured, except Pitch (-12..+12 st is the ratio 0.5..2.0) and Delay (0..112.5 ms in 7.5 ms steps).
"""
import pathlib

from build_modulation import graph, knob, mischung, panel, regler, schreibe, wahl_steuerung

HIER = pathlib.Path(__file__).parent
DB_ZU_ST = 1.9931535      # semitones per dB: `transponiere` (hz 1) is then a gain of 10^(dB/20)
SCHRITT = 7.5             # ms per delay step
FENSTER = 50              # ms, the fixed window of the shifter (the block default; 440 Hz and 450 Hz fill a whole number of cycles per half window)


def konst(kid, wert):
    return {"id": kid, "art": "konst", "wert": wert}


def pitch_roh():
    namen = {1: "Input", 2: "Pitch", 3: "Sweep", 4: "Delay", 5: "Feedback", 6: "Mix", 7: "Control"}
    kn = [{"id": "ein", "art": "eingang"},
          regler(1, "input", min=-24, max=12, mitte=0), regler(2, "pitch", min=-12, max=12), regler(3, "sweep", min=0, max=50),
          regler(4, "delay", min=0, max=15 * SCHRITT, mitte=8 * SCHRITT), regler(5, "feedback", min=0, max=0.99, mitte=0.35),
          regler(6, "mix", min=0, max=1), regler(7, "control", min=0, max=1), {"id": "aus", "art": "ausgang"}]
    kt = []
    # mono sum, input gain (dB -> linear gain)
    kn += [{"id": "ms", "art": "add"}, {"id": "mo", "art": "mul", "b": 0.5}, {"id": "idb", "art": "mul", "b": DB_ZU_ST},
           {"id": "ig", "art": "transponiere", "hz": 1}, {"id": "lv", "art": "mul"}]
    kt += [{"von": "ein.l", "nach": "ms.a"}, {"von": "ein.r", "nach": "ms.b"}, {"von": "ms.aus", "nach": "mo.a"},
           {"von": "input.aus", "nach": "idb.a"}, {"von": "idb.aus", "nach": "ig.st"},
           {"von": "mo.aus", "nach": "lv.a"}, {"von": "ig.aus", "nach": "lv.b"}]
    # Control: Manual passes the Pitch knob, Sweep the slow shift, Both the two
    kn += [{"id": "gm", "art": "wahl", "n": 3, "blende": 20}, {"id": "gs", "art": "wahl", "n": 3, "blende": 20},
           konst("k0", 0.0), konst("k1", 1.0)]
    kt += [{"von": "k1.aus", "nach": "gm.e1"}, {"von": "k1.aus", "nach": "gm.e2"}, {"von": "k0.aus", "nach": "gm.e3"}, {"von": "control.aus", "nach": "gm.wahl"},
           {"von": "k0.aus", "nach": "gs.e1"}, {"von": "k1.aus", "nach": "gs.e2"}, {"von": "k1.aus", "nach": "gs.e3"}, {"von": "control.aus", "nach": "gs.wahl"}]
    kn += [{"id": "st", "art": "mul"}, {"id": "lfo", "art": "lfo", "rate": 0.2, "form": 0}, {"id": "sw", "art": "mul"}, {"id": "ct", "art": "mul"}]
    kt += [{"von": "pitch.aus", "nach": "st.a"}, {"von": "gm.aus", "nach": "st.b"},
           {"von": "lfo.aus", "nach": "sw.a"}, {"von": "sweep.aus", "nach": "sw.b"}, {"von": "sw.aus", "nach": "ct.a"}, {"von": "gs.aus", "nach": "ct.b"}]
    # the 16 delay steps: t = (Delay + half a step) / 16 steps; the high bit picks 0 or 60 ms, the low three bits one of 8 values
    kn += [{"id": "dp", "art": "add", "b": SCHRITT / 2}, {"id": "dt", "art": "mul", "b": 1 / (16 * SCHRITT)},
           {"id": "hw", "art": "wahl", "n": 2, "blende": 0}, konst("h0", 0.0), konst("h1", 8 * SCHRITT),
           {"id": "d2", "art": "mul", "b": 2}, {"id": "hn", "art": "mul", "b": -1 / (8 * SCHRITT)}, {"id": "du", "art": "add"},
           {"id": "lw", "art": "wahl", "n": 8, "blende": 0}, {"id": "ds", "art": "add"}]
    kt += [{"von": "delay.aus", "nach": "dp.a"}, {"von": "dp.aus", "nach": "dt.a"},
           {"von": "h0.aus", "nach": "hw.e1"}, {"von": "h1.aus", "nach": "hw.e2"}, {"von": "dt.aus", "nach": "hw.wahl"},
           {"von": "dt.aus", "nach": "d2.a"}, {"von": "hw.aus", "nach": "hn.a"}, {"von": "d2.aus", "nach": "du.a"}, {"von": "hn.aus", "nach": "du.b"},
           {"von": "du.aus", "nach": "lw.wahl"}, {"von": "hw.aus", "nach": "ds.a"}, {"von": "lw.aus", "nach": "ds.b"}]
    for j in range(8):
        kn.append(konst(f"l{j}", j * SCHRITT))
        kt.append({"von": f"l{j}.aus", "nach": f"lw.e{j + 1}"})
    # the loop: shifter -> delay -> saturator -> Feedback gain -> back to the shifter input
    kn += [{"id": "sum", "art": "add"}, {"id": "t", "art": "tonhoehe", "koepfe": 2, "deglitch": 0, "fenster": FENSTER, "mix": 1},
           {"id": "le", "art": "leitung", "max": 120, "glatt": 15}, {"id": "sa", "art": "saett"}, {"id": "fb", "art": "mul"}]
    kt += [{"von": "lv.aus", "nach": "sum.a"}, {"von": "fb.aus", "nach": "sum.b"}, {"von": "sum.aus", "nach": "t.x"},
           {"von": "st.aus", "nach": "t.st"}, {"von": "ct.aus", "nach": "t.cent"},
           {"von": "t.aus", "nach": "le.x"}, {"von": "ds.aus", "nach": "le.zeit"},
           {"von": "le.aus", "nach": "sa.x"}, {"von": "sa.aus", "nach": "fb.a"}, {"von": "feedback.aus", "nach": "fb.b"}]
    mischung(kn, kt, {"l": "le.aus", "r": "le.aus"})
    p = panel("fx-pitch-roh", "Raw Shifter", [["inp", "shift", "loop", "outsec"]], [
        {"id": "inp", "title": "IN", "cols": 1, "controls": [knob("input", "Input", 1, "db")]},
        {"id": "shift", "title": "SHIFT", "cols": 2, "controls": [
            wahl_steuerung("control", "Control", 7, ["Manual", "Both", "Sweep"], default=0, span=2),
            knob("pitch", "Pitch", 2, "raw", unit="st", wirkt={"ist": ["control", [0, 1]]}, wirkt_text="Control is Sweep: pick Manual or Both"),
            knob("sweep", "Sweep", 3, "raw", unit="cent", wirkt={"ist": ["control", [1, 2]]}, wirkt_text="Control is Manual: pick Both or Sweep")]},
        {"id": "loop", "title": "DELAY", "cols": 2, "controls": [knob("delay", "Delay", 4, "ms"), knob("feedback", "Feedback", 5, "percent")]},
        {"id": "outsec", "title": "OUT", "cols": 1, "controls": [knob("mix", "Mix", 6, "percent")]},
    ])
    return graph("fx-pitch-roh", namen, kn, kt), p


GERAETE = {"fx-pitch-roh": pitch_roh}


def main():
    for name, fn in GERAETE.items():
        g, p = fn()
        schreibe(HIER / "demos" / f"{name}.json", g)
        schreibe(HIER / "paneele" / f"{name}.json", p)
        print(f"wrote {name}: {len(g['knoten'])} nodes, {len(g['kanten'])} edges")


if __name__ == "__main__":
    main()
