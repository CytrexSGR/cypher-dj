#!/usr/bin/env python3
"""Builds the Chaos Filter device `fx-filter-chaos` from existing blocks, with its front panel.

The filter is the one of `fx-filter-wobble` (two 4-pole `svf` low-passes, one per side), but the cutoff is moved by the Lorenz `chaos` block
instead of an `lfo`, so the movement never repeats. The `chaos` block is wired in the graph (no modmatrix slot).

Cutoff of a side = Cutoff * 2^(Depth * c / 12), with Depth in semitones (0..36) and c the attractor coordinate (-1..1). The left side reads the
first coordinate (`aus`), the right side blends from it towards the second one (`aus2`) with Stereo: 0 = both sides move together, 1 = two
related but different curves. Depth 0 multiplies the attractor by exactly 0: the plain static filter. Rate is the speed of the attractor (1 =
about 1.5 swings per second). Mix blends the dry input with the filtered one.

The wobble device locks its sweep to one beat of the host. An attractor has no beat phase to lock to, so Rate stays free (Hz-like).

Run after changing the tables:  python3 build_filter_chaos.py   (writes demos/ and paneele/, deterministic).
"""
from build_modulation import graph, knob, main_aus, panel, regler

NAME = "fx-filter-chaos"
NAMEN = {1: "Rate", 2: "Depth", 3: "Cutoff", 4: "Resonance", 5: "Mix", 6: "Stereo"}


def baue():
    kn = [{"id": "ein", "art": "eingang"},
          regler(1, "rate", min=0.05, max=20, log=1, mitte=1.0),
          regler(2, "tiefe", min=0, max=36),
          regler(3, "cutoff", min=60, max=12000, log=1, mitte=800),
          regler(4, "reso", min=0, max=0.6),
          regler(5, "mix", min=0, max=1),
          regler(6, "stereo", min=0, max=1),
          {"id": "ch", "art": "chaos", "form": 0, "saat": 1},
          {"id": "tl", "art": "mul"}, {"id": "tr", "art": "mul"},      # Depth * attractor, in semitones
          {"id": "nl", "art": "mul", "b": -1},
          {"id": "df", "art": "add"}, {"id": "ds", "art": "mul"}, {"id": "sr", "art": "add"},
          {"id": "hl", "art": "transponiere"}, {"id": "hr", "art": "transponiere"},
          {"id": "fl", "art": "svf", "reso": 0.3, "pole": 4}, {"id": "fr", "art": "svf", "reso": 0.3, "pole": 4},
          {"id": "nm", "art": "mul", "b": -1}, {"id": "im", "art": "add", "b": 1},
          {"id": "dl", "art": "mul"}, {"id": "dr", "art": "mul"}, {"id": "wl", "art": "mul"}, {"id": "wr", "art": "mul"},
          {"id": "ol", "art": "add"}, {"id": "or", "art": "add"},
          {"id": "aus", "art": "ausgang"}]
    kt = []

    def k(von, nach):
        kt.append({"von": von, "nach": nach})

    k("rate.aus", "ch.rate")
    # semitones of movement: left = Depth * c1, right = left + Stereo * (Depth * c2 - left)
    k("ch.aus", "tl.a"); k("tiefe.aus", "tl.b")
    k("ch.aus2", "tr.a"); k("tiefe.aus", "tr.b")
    k("tl.aus", "nl.a")
    k("tr.aus", "df.a"); k("nl.aus", "df.b")
    k("df.aus", "ds.a"); k("stereo.aus", "ds.b")
    k("tl.aus", "sr.a"); k("ds.aus", "sr.b")
    k("cutoff.aus", "hl.hz"); k("tl.aus", "hl.st")
    k("cutoff.aus", "hr.hz"); k("sr.aus", "hr.st")
    k("reso.aus", "fl.reso"); k("reso.aus", "fr.reso")
    k("hl.aus", "fl.cutoff"); k("hr.aus", "fr.cutoff")
    k("ein.l", "fl.x"); k("ein.r", "fr.x")
    # out = dry (1 - Mix) + filtered Mix
    k("mix.aus", "nm.a"); k("nm.aus", "im.a")
    k("ein.l", "dl.a"); k("im.aus", "dl.b"); k("ein.r", "dr.a"); k("im.aus", "dr.b")
    k("fl.tp", "wl.a"); k("mix.aus", "wl.b"); k("fr.tp", "wr.a"); k("mix.aus", "wr.b")
    k("dl.aus", "ol.a"); k("wl.aus", "ol.b"); k("dr.aus", "or.a"); k("wr.aus", "or.b")
    k("ol.aus", "aus.l"); k("or.aus", "aus.r")

    p = panel(NAME, "Chaos Filter", [["filter"], ["chaos"]], [
        {"id": "filter", "title": "FILTER", "cols": 3, "controls": [
            {"id": "fk", "type": "filterkurve", "span": 3, "of": {"cutoff": "cutoff", "reso": "reso"}, "typen": [{"art": "lp", "pole": 4}]},
            knob("cutoff", "Cutoff", 3, "hz"), knob("reso", "Resonance", 4, "percent"), knob("mix", "Mix", 5, "percent", default=1.0)]},
        {"id": "chaos", "title": "CHAOS", "cols": 3, "controls": [
            knob("rate", "Rate", 1, "hz"),
            knob("depth", "Depth", 2, "raw", unit="st"),
            knob("stereo", "Stereo", 6, "percent")]},
    ])
    return graph(NAME, NAMEN, kn, kt), p


def main():
    main_aus({NAME: baue})


if __name__ == "__main__":
    main()
