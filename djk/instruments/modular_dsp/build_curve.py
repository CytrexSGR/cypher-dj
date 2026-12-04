#!/usr/bin/env python3
"""Builds the Cypher Kennlinie device on the Baukasten block `kennlinie` (appended after takt), with its front panel: `fx-kennlinie`.

One `kennlinie` node between the effect input and output; every knob is a `regler` node on one input of the block, so the slope, the
threshold, the detector times and the two limits move while playing. The block has no mix: the Function knob blends from expansion through
constant gain to compression and reversal. Function 0 passes the input bit-exactly.
Run after changing the tables:  python3 build_curve.py   (writes demos/ and paneele/, deterministic).
"""
import pathlib

from build_modulation import graph, knob, panel, regler, schreibe

HIER = pathlib.Path(__file__).parent


def kennlinie():
    """Knob 0.5 is a live curve: Function +0.5 (a gentle 2:1), Threshold -20 dB, Attack 5 ms, Release 100 ms, Atten limit 30 dB, Gain
    limit 12 dB. Function 0 sits at knob 0.4286. The knee (6 dB) and the key stay at the node's defaults."""
    namen = {1: "Function", 2: "Threshold", 3: "Attack", 4: "Release", 5: "Atten limit", 6: "Gain limit"}
    kn = [{"id": "ein", "art": "eingang"},
          regler(1, "funktion", min=-3, max=2, mitte=0.5), regler(2, "schwelle", min=-60, max=0, mitte=-20),
          regler(3, "attack", min=0.1, max=200, log=1, mitte=5), regler(4, "release", min=5, max=2000, log=1, mitte=100),
          regler(5, "daempf_max", min=1, max=40, mitte=30), regler(6, "gain_max", min=0, max=30, mitte=12),
          {"id": "q", "art": "kennlinie"}, {"id": "aus", "art": "ausgang"}]
    kt = [{"von": "ein.l", "nach": "q.l"}, {"von": "ein.r", "nach": "q.r"},
          {"von": "funktion.aus", "nach": "q.funktion"}, {"von": "schwelle.aus", "nach": "q.schwelle"},
          {"von": "attack.aus", "nach": "q.attack"}, {"von": "release.aus", "nach": "q.release"},
          {"von": "daempf_max.aus", "nach": "q.daempf_max"}, {"von": "gain_max.aus", "nach": "q.gain_max"},
          {"von": "q.l", "nach": "aus.l"}, {"von": "q.r", "nach": "aus.r"}]
    p = panel("fx-kennlinie", "Cypher Kennlinie", [["kurve", "zeit", "grenzen"]], [
        {"id": "kurve", "title": "CURVE", "cols": 2, "controls": [
         knob("funktion", "Function", 1, "raw", einheitlos=True), knob("schwelle", "Threshold", 2, "db")]},
        {"id": "zeit", "title": "TIME", "cols": 2, "controls": [knob("attack", "Attack", 3, "ms"), knob("release", "Release", 4, "ms")]},
        {"id": "grenzen", "title": "LIMITS", "cols": 2, "controls": [knob("daempf_max", "Atten limit", 5, "db"), knob("gain_max", "Gain limit", 6, "db")]},
    ])
    return graph("fx-kennlinie", namen, kn, kt), p


GERAETE = {"fx-kennlinie": kennlinie}


def main():
    for name, fn in GERAETE.items():
        g, p = fn()
        schreibe(HIER / "demos" / f"{name}.json", g)
        schreibe(HIER / "paneele" / f"{name}.json", p)
        print(f"wrote {name}: {len(g['knoten'])} nodes, {len(g['kanten'])} edges")


if __name__ == "__main__":
    main()
