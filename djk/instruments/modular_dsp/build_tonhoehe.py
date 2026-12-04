#!/usr/bin/env python3
"""Builds the Cypher Pitch devices from the `tonhoehe` pitch-shifter block (and existing blocks), each with a front panel:
`fx-micropitch` (two detuned voices and a short delay on one side), `fx-harmonizer` (one pitch knob, delay and feedback, H910 style),
`fx-shimmer` (reverb into an octave shifter, fed back through a `leitung`).

Run after changing the tables:  python3 build_tonhoehe.py   (writes demos/ and paneele/, deterministic).
Knob ranges: the pitch knobs are in semitones (the block's unit); -12..+12 st is the ratio range 0.5..2.0 of the harmonizer.
"""
import pathlib

from build_modulation import graph, knob, mischung, panel, regler, schreibe

HIER = pathlib.Path(__file__).parent


def st_knob(cid, label, k, **w):
    return knob(cid, label, k, "raw", unit="st", **w)


def cent_knob(cid, label, k, **w):
    return knob(cid, label, k, "raw", unit="cent", **w)


# ------------------------------------------------------------------------------------------------------------------- fx-micropitch
def micropitch():
    """Left side one voice -Detune, right side one voice +Detune (cent), a slow wobble on both (the block's `cent` input is modulated),
    and a Delay that offsets the right side only (Haas widening). The block's own `mix` input is the dry/wet mix: the dry path inside the
    block is the input delayed by half a window, so dry and wet stay time aligned (no comb from the latency)."""
    namen = {1: "Detune", 2: "Delay", 3: "Window", 4: "Wobble", 5: "Mix"}
    kn = [{"id": "ein", "art": "eingang"},
          regler(1, "detune", min=0, max=50, mitte=12), regler(2, "delay", min=0, max=30, mitte=8),
          regler(3, "window", min=10, max=100, mitte=30), regler(4, "wobble", min=0, max=10, mitte=2),
          regler(5, "mix", min=0, max=1), {"id": "aus", "art": "ausgang"},
          {"id": "lfo", "art": "lfo", "rate": 0.4, "form": 0},
          {"id": "wob", "art": "mul"}, {"id": "nwob", "art": "mul", "b": -1}, {"id": "nde", "art": "mul", "b": -1},
          {"id": "cl", "art": "add"}, {"id": "cr", "art": "add"},
          {"id": "vl", "art": "tonhoehe", "koepfe": 2, "deglitch": 1}, {"id": "vr", "art": "tonhoehe", "koepfe": 2, "deglitch": 1},
          {"id": "hz", "art": "leitung", "max": 40}]
    kt = [{"von": "lfo.aus", "nach": "wob.a"}, {"von": "wobble.aus", "nach": "wob.b"}, {"von": "wob.aus", "nach": "nwob.a"},
          {"von": "detune.aus", "nach": "nde.a"},
          {"von": "nde.aus", "nach": "cl.a"}, {"von": "wob.aus", "nach": "cl.b"},
          {"von": "detune.aus", "nach": "cr.a"}, {"von": "nwob.aus", "nach": "cr.b"},
          {"von": "ein.l", "nach": "vl.x"}, {"von": "cl.aus", "nach": "vl.cent"}, {"von": "window.aus", "nach": "vl.fenster"}, {"von": "mix.aus", "nach": "vl.mix"},
          {"von": "ein.r", "nach": "hz.x"}, {"von": "delay.aus", "nach": "hz.zeit"},
          {"von": "hz.aus", "nach": "vr.x"}, {"von": "cr.aus", "nach": "vr.cent"}, {"von": "window.aus", "nach": "vr.fenster"}, {"von": "mix.aus", "nach": "vr.mix"},
          {"von": "vl.aus", "nach": "aus.l"}, {"von": "vr.aus", "nach": "aus.r"}]
    p = panel("fx-micropitch", "Cypher MicroPitch", [["voice", "outsec"]], [
        {"id": "voice", "title": "VOICES", "cols": 2, "controls": [
            cent_knob("detune", "Detune", 1), knob("delay", "Delay", 2, "ms"),
            knob("window", "Window", 3, "ms"), cent_knob("wobble", "Wobble", 4)]},
        {"id": "outsec", "title": "OUT", "cols": 1, "controls": [knob("mix", "Mix", 5, "percent")]},
    ])
    return graph("fx-micropitch", namen, kn, kt), p


# ------------------------------------------------------------------------------------------------------------------- fx-harmonizer
def harmonizer():
    """H910 style: the mono sum is shifted, the shifted voice goes through the delay and back (Feedback) so repeats climb or fall by the
    interval again. The loop closes through the `leitung` (its input edge reads the sample before)."""
    namen = {1: "Pitch", 2: "Fine", 3: "Window", 4: "Delay", 5: "Feedback", 6: "Mix"}
    kn = [{"id": "ein", "art": "eingang"},
          regler(1, "pitch", min=-12, max=12), regler(2, "fine", min=-100, max=100), regler(3, "window", min=10, max=200, mitte=50),
          regler(4, "delay", min=1, max=600, log=1, mitte=40), regler(5, "feedback", min=0, max=0.9, mitte=0.3), regler(6, "mix", min=0, max=1),
          {"id": "aus", "art": "ausgang"},
          {"id": "ms", "art": "add"}, {"id": "mo", "art": "mul", "b": 0.5},
          {"id": "sum", "art": "add"}, {"id": "t", "art": "tonhoehe", "koepfe": 2, "deglitch": 1},
          {"id": "le", "art": "leitung", "max": 600, "glatt": 80}, {"id": "fb", "art": "mul"}]
    kt = [{"von": "ein.l", "nach": "ms.a"}, {"von": "ein.r", "nach": "ms.b"}, {"von": "ms.aus", "nach": "mo.a"},
          {"von": "mo.aus", "nach": "sum.a"}, {"von": "fb.aus", "nach": "sum.b"},
          {"von": "sum.aus", "nach": "t.x"}, {"von": "pitch.aus", "nach": "t.st"}, {"von": "fine.aus", "nach": "t.cent"}, {"von": "window.aus", "nach": "t.fenster"},
          {"von": "t.aus", "nach": "le.x"}, {"von": "delay.aus", "nach": "le.zeit"},
          {"von": "le.aus", "nach": "fb.a"}, {"von": "feedback.aus", "nach": "fb.b"}]
    mischung(kn, kt, {"l": "le.aus", "r": "le.aus"})
    p = panel("fx-harmonizer", "Cypher Harmonizer", [["interval", "loop", "outsec"]], [
        {"id": "interval", "title": "INTERVAL", "cols": 2, "controls": [
            st_knob("pitch", "Pitch", 1), cent_knob("fine", "Fine", 2), knob("window", "Window", 3, "ms", span=2)]},
        {"id": "loop", "title": "DELAY", "cols": 2, "controls": [knob("delay", "Delay", 4, "ms"), knob("feedback", "Feedback", 5, "percent")]},
        {"id": "outsec", "title": "OUT", "cols": 1, "controls": [knob("mix", "Mix", 6, "percent")]},
    ])
    return graph("fx-harmonizer", namen, kn, kt), p


# ---------------------------------------------------------------------------------------------------------------------- fx-shimmer
def shimmer():
    """Mono sum -> reverb; the reverb's left output is shifted (default +12 st), damped by a low-pass and fed back to the reverb input
    through a 1 ms `leitung` (the cycle's delay edge). Feedback 0 is a plain reverb; each round trip adds one more octave of tail."""
    namen = {1: "Shift", 2: "Feedback", 3: "Window", 4: "Damp", 5: "Mix"}
    kn = [{"id": "ein", "art": "eingang"},
          regler(1, "shift", min=-12, max=24, mitte=12), regler(2, "feedback", min=0, max=0.95, mitte=0.45),
          regler(3, "window", min=20, max=200, mitte=80), regler(4, "damp", min=1000, max=16000, log=1, mitte=5000), regler(5, "mix", min=0, max=1),
          {"id": "aus", "art": "ausgang"},
          {"id": "ms", "art": "add"}, {"id": "mo", "art": "mul", "b": 0.5},
          {"id": "sum", "art": "add"}, {"id": "hall", "art": "hall", "decay": 4.0, "mix": 1, "pre": 0},
          {"id": "t", "art": "tonhoehe", "koepfe": 4, "deglitch": 1},
          {"id": "tp", "art": "svf", "pole": 2}, {"id": "fb", "art": "mul"}, {"id": "le", "art": "leitung", "zeit": 1, "max": 4}]
    kt = [{"von": "ein.l", "nach": "ms.a"}, {"von": "ein.r", "nach": "ms.b"}, {"von": "ms.aus", "nach": "mo.a"},
          {"von": "mo.aus", "nach": "sum.a"}, {"von": "le.aus", "nach": "sum.b"}, {"von": "sum.aus", "nach": "hall.x"},
          {"von": "hall.l", "nach": "t.x"}, {"von": "shift.aus", "nach": "t.st"}, {"von": "window.aus", "nach": "t.fenster"},
          {"von": "t.aus", "nach": "tp.x"}, {"von": "damp.aus", "nach": "tp.cutoff"},
          {"von": "tp.tp", "nach": "fb.a"}, {"von": "feedback.aus", "nach": "fb.b"}, {"von": "fb.aus", "nach": "le.x"}]
    mischung(kn, kt, {"l": "hall.l", "r": "hall.r"})
    p = panel("fx-shimmer", "Cypher Shimmer", [["shim", "outsec"]], [
        {"id": "shim", "title": "SHIMMER", "cols": 2, "controls": [
            st_knob("shift", "Shift", 1), knob("feedback", "Feedback", 2, "percent"),
            knob("window", "Window", 3, "ms"), knob("damp", "Damp", 4, "hz")]},
        {"id": "outsec", "title": "OUT", "cols": 1, "controls": [knob("mix", "Mix", 5, "percent")]},
    ])
    return graph("fx-shimmer", namen, kn, kt), p


GERAETE = {"fx-micropitch": micropitch, "fx-harmonizer": harmonizer, "fx-shimmer": shimmer}


def main():
    for name, fn in GERAETE.items():
        g, p = fn()
        schreibe(HIER / "demos" / f"{name}.json", g)
        schreibe(HIER / "paneele" / f"{name}.json", p)
        print(f"wrote {name}: {len(g['knoten'])} nodes, {len(g['kanten'])} edges")


if __name__ == "__main__":
    main()
