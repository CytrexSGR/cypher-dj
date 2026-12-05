#!/usr/bin/env python3
"""Builds the Time Align device `fx-zeitausgleich`: a stereo delay line that moves a track forward or back in time, with its front panel.

The line is one `leitung` per side (fractional read, 4-point Lagrange). A fixed lead of 492 samples (10.25 ms at 48 kHz, a whole number of
samples, exactly representable as a 32-bit float) sits in the line: the offset knobs add to it, so a negative offset is a shorter delay than the
lead, and an offset of 0 is the input delayed by the lead, sample for sample. The engine does not report this lead as latency of the graph
(only limiter, falter, labor and faltung do), so the host cannot compensate it by itself. A negative offset is therefore only relative: every
other track of the pair needs its own Time Align at offset 0 (the same lead), or it stays 10.25 ms apart. The device document says so.

Offsets (all signed, all start at 0, all add up):
    k1 Coarse    -10.1 .. +10.1 ms
    k2 Fine      -100 .. +100 us         (a sixty-fourth of a sample is 0.326 us at 48 kHz)
    k4 Time      -10.1 .. +10.1 ms       (a second way to type the same value)
    k5 Samples   -484.8 .. +484.8        (at 48 kHz: 10.1 ms; the graph counts in ms, so at another rate the same number is another time)
    k6 Distance  -3.3 .. +3.3 m          (sound at 343 m/s: 9.62 ms)
    k3 Invert    0 / 1                   polarity, applied after the delay (factor +1 .. -1)

Run after changing the tables:  python3 build_zeitausgleich.py   (writes demos/ and paneele/, deterministic).
"""
import pathlib

from build_modulation import graph, knob, panel, regler, schreibe

HIER = pathlib.Path(__file__).parent
NAME = "fx-zeitausgleich"
VORLAUF_MS = 10.25          # 492 samples at 48 kHz
GRENZE_MS = 10.1            # range of one coarse knob (the source: +-10.1 ms)
SCHALL = 343.0              # m/s, the speed of sound of the source (8 ft = 7.11 ms)
MAX_MS = 52                 # line length: lead + the five offsets at their maxima (10.25 + 10.1 + 0.1 + 10.1 + 10.1 + 9.62 = 50.3 ms)


def zeitausgleich():
    namen = {1: "Coarse", 2: "Fine", 3: "Invert", 4: "Time", 5: "Samples", 6: "Distance"}
    kn = [{"id": "ein", "art": "eingang"},
          regler(1, "coarse", min=-GRENZE_MS, max=GRENZE_MS, mitte=0),
          regler(2, "fine", min=-100, max=100, mitte=0),
          # polarity: a plain sign in three zones (keep, keep, invert), so that the 0.5 fill keeps the phase and passes the signal
          regler(3, "invert", min=0, max=1),
          {"id": "pol", "art": "wahl", "n": 3, "e1": 1, "e2": 1, "e3": -1, "blende": 5},
          regler(4, "time", min=-GRENZE_MS, max=GRENZE_MS, mitte=0),
          regler(5, "samples", min=-484.8, max=484.8, mitte=0),
          regler(6, "distance", min=-3.3, max=3.3, mitte=0),
          {"id": "fm", "art": "mul", "b": 0.001},                              # us -> ms
          {"id": "sm", "art": "mul", "b": round(1000 / 48000, 9)},              # samples at 48 kHz -> ms
          {"id": "dm", "art": "mul", "b": round(1000 / SCHALL, 9)},             # m -> ms
          {"id": "s1", "art": "add"},                                           # coarse + fine + time + samples
          {"id": "s2", "art": "add", "c": VORLAUF_MS},                          # + distance + lead
          {"id": "ll", "art": "leitung", "max": MAX_MS, "glatt": 10}, {"id": "lr", "art": "leitung", "max": MAX_MS, "glatt": 10},
          {"id": "pl", "art": "mul"}, {"id": "pr", "art": "mul"},
          {"id": "aus", "art": "ausgang"}]
    kt = [{"von": "fine.aus", "nach": "fm.a"}, {"von": "samples.aus", "nach": "sm.a"}, {"von": "distance.aus", "nach": "dm.a"},
          {"von": "coarse.aus", "nach": "s1.a"}, {"von": "fm.aus", "nach": "s1.b"}, {"von": "time.aus", "nach": "s1.c"}, {"von": "sm.aus", "nach": "s1.d"},
          {"von": "s1.aus", "nach": "s2.a"}, {"von": "dm.aus", "nach": "s2.b"},
          {"von": "ein.l", "nach": "ll.x"}, {"von": "ein.r", "nach": "lr.x"},
          {"von": "s2.aus", "nach": "ll.zeit"}, {"von": "s2.aus", "nach": "lr.zeit"},
          {"von": "ll.aus", "nach": "pl.a"}, {"von": "lr.aus", "nach": "pr.a"},
          {"von": "invert.aus", "nach": "pol.wahl"}, {"von": "pol.aus", "nach": "pl.b"}, {"von": "pol.aus", "nach": "pr.b"},
          {"von": "pl.aus", "nach": "aus.l"}, {"von": "pr.aus", "nach": "aus.r"}]
    return namen, kn, kt


def panel_bauen():
    sek = [
        {"id": "adjust", "title": "ADJUST", "cols": 2, "controls": [
            knob("coarse", "Coarse", 1, "ms", default=0.5),
            knob("fine", "Fine", 2, "raw", unit="us", default=0.5)]},
        {"id": "entry", "title": "OTHER UNITS", "cols": 3, "controls": [
            knob("time", "Time", 4, "ms", default=0.5),
            knob("samples", "Samples", 5, "raw", unit="smp", default=0.5),
            knob("distance", "Distance", 6, "raw", unit="m", default=0.5)]},
        {"id": "polar", "title": "POLARITY", "cols": 1, "controls": [
            {"id": "invert", "type": "switch", "label": "Invert", "bind": {"param": "k3"}, "default": 0}]},
    ]
    return panel(NAME, "Time Align", [["adjust", "entry", "polar"]], sek)


def main():
    namen, kn, kt = zeitausgleich()
    g = graph(NAME, namen, kn, kt)
    schreibe(HIER / "demos" / f"{NAME}.json", g)
    schreibe(HIER / "paneele" / f"{NAME}.json", panel_bauen())
    print(f"wrote {NAME}: {len(g['knoten'])} nodes, {len(g['kanten'])} edges")


if __name__ == "__main__":
    main()
