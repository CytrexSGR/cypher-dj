#!/usr/bin/env python3
"""Builds the Cypher Spring Lab device `fx-feder-physik`: a spring reverb tank with its physical values as knobs and a tremolo before or behind it.

Run after changing the tables:  python3 build_spring_physik.py   (writes demos/ and paneele/, deterministic).

Signal path (stereo in, stereo out):
  in -> x1 = in * gpre   (the tremolo gain when Tremolo Position is Pre, else 1)
  x1 -> `feder` tank, wet only (the block runs at mix 1; wet = block output - x1)
  wet -> `eq`: band 1 a 12 dB/oct high-pass at Low Damp, band 2 a bell at High Damp (gain and Q from Resonance)
  out = x1 + Mix * gpost * wet   (gpost is the tremolo gain when Tremolo Position is Post, else 1)
Mix 0 therefore leaves the dry path alone: with Pre it keeps the tremolo, with Post it is untouched.
Tank: Small or Large changes two things at once: the transit time of the springs (Tension 0..1 is scaled to 60 percent of the block's range and
  Large adds 40 percent of it, so Small spans 25 .. 49 ms and Large 41 .. 65 ms) and the reverberation time (Small is 0.6 times the Decay knob,
  Large is the knob).
Modulation: a 0.7 Hz sine moves the block's tension input by +- 0.08 * Modulation, which bends the transit time of every spring (the block glides
  the time over 100 ms, so it is a slow wobble of the echo pitch, the chorus of the tail).
Tremolo: sine, gain 1 - Depth (down) .. 1; Speed is a free rate (0.1 .. 12 Hz) or, with Tempo Sync on, picks one of seven note lengths of the host beat.
Ranges that the document leaves open (Mix, Decay, Tension, Low and High Damp, Resonance, Depth, Speed, Modulation) are chosen, not measured.
"""
import pathlib

from build_reverb_schimmer import konst, zweiweg
from build_modulation import graph, knob, panel, ratenteil, regler, schreibe, wahl_steuerung

HIER = pathlib.Path(__file__).parent
NASS = 2.6                  # wet make-up gain of the block, as in the Federtank device
RES_DB = 14.0               # bell gain at Resonance 1
HUB_MOD = 0.08              # tension swing at Modulation 1
KLEIN_FAKTOR = 0.6          # Small tank: decay factor and tension scale


def feder_physik():
    namen = {1: "Mix", 2: "Decay", 3: "Tension", 4: "Springs", 5: "Low Damp", 6: "High Damp", 7: "Resonance", 8: "Tremolo Depth",
             9: "Tremolo Speed", 10: "Modulation", 11: "Tank", 12: "Tremolo Position", 13: "Tempo Sync"}
    kn = [{"id": "ein", "art": "eingang"}, {"id": "aus", "art": "ausgang"},
          regler(1, "mix", min=0, max=1, mitte=0.3),
          regler(2, "decay", min=0.35, max=10, log=1, mitte=2),
          regler(3, "spannung", min=0, max=1),
          regler(4, "federn", min=1, max=3),
          regler(5, "low", min=40, max=1000, log=1, mitte=150),
          regler(6, "hoch", min=1000, max=12000, log=1, mitte=5000),
          regler(7, "res", min=0, max=1),
          regler(8, "tiefe", min=0, max=1),
          regler(9, "rate", min=0.1, max=12, log=1, mitte=2), regler(9, "rate_pos", min=0, max=1),
          regler(10, "mod", min=0, max=1),
          regler(11, "tank", min=0, max=1), regler(12, "pos", min=0, max=1), regler(13, "sync", min=0, max=1)]
    kt = []

    # ---- the three switches, each a 0/1 value crossfaded over 30 ms; the 0.5 fill reads Large, Pre and Sync off
    tk = zweiweg(kn, kt, "tk", "tank.aus", 1.1)
    qq = zweiweg(kn, kt, "pp", "pos.aus", 0.9)          # 1 = Post
    sy = zweiweg(kn, kt, "sy", "sync.aus", 0.9)         # 1 = Sync on

    # ---- tremolo modulator: free rate, or one of seven note lengths when Tempo Sync is on (Speed then picks the note length)
    rn, rk, m = ratenteil("r")
    kn += rn
    kt += rk
    kn += [{"id": "ms_s", "art": "mul", "b": 0.875}, {"id": "ms_o", "art": "add", "b": 0.125}, {"id": "modus", "art": "mul"}]
    kt += [{"von": "rate_pos.aus", "nach": "ms_s.a"}, {"von": "ms_s.aus", "nach": "ms_o.a"}, {"von": "ms_o.aus", "nach": "modus.a"}, {"von": sy, "nach": "modus.b"}]

    # ---- tremolo gain g = (1 - h) + h * m with h = Depth / 2 (Depth 0 is exactly 1); gpre and gpost from the position switch
    kn += [{"id": "h", "art": "mul", "b": 0.5}, {"id": "nh", "art": "mul", "b": -1}, {"id": "eins", "art": "add", "b": 1}, {"id": "hm", "art": "mul"},
           {"id": "g", "art": "add"}, {"id": "dg", "art": "add", "b": -1}, {"id": "qd", "art": "mul"}, {"id": "gpost", "art": "add", "b": 1},
           {"id": "nq", "art": "mul", "b": -1}, {"id": "gpre", "art": "add"}]
    kt += [{"von": "tiefe.aus", "nach": "h.a"}, {"von": "h.aus", "nach": "nh.a"}, {"von": "nh.aus", "nach": "eins.a"},
           {"von": m, "nach": "hm.a"}, {"von": "h.aus", "nach": "hm.b"}, {"von": "hm.aus", "nach": "g.a"}, {"von": "eins.aus", "nach": "g.b"},
           {"von": "g.aus", "nach": "dg.a"}, {"von": qq, "nach": "qd.a"}, {"von": "dg.aus", "nach": "qd.b"}, {"von": "qd.aus", "nach": "gpost.a"},
           {"von": "qd.aus", "nach": "nq.a"}, {"von": "g.aus", "nach": "gpre.a"}, {"von": "nq.aus", "nach": "gpre.b"}]

    # ---- the tank: Decay and Tension are scaled by the tank size, Modulation moves the tension
    konst(kn, "mrate", 0.7)
    kn += [{"id": "ml", "art": "lfo", "form": 0}, {"id": "mm", "art": "mul"}, {"id": "mh", "art": "mul", "b": HUB_MOD},
           {"id": "sa", "art": "mul", "b": KLEIN_FAKTOR}, {"id": "sb", "art": "mul", "b": 1 - KLEIN_FAKTOR}, {"id": "sp", "art": "add"},
           {"id": "dkm", "art": "mul", "b": 1 - KLEIN_FAKTOR}, {"id": "dk", "art": "add", "b": KLEIN_FAKTOR}, {"id": "dz", "art": "mul"},
           {"id": "q", "art": "feder", "nass": NASS, "mix": 1, "tief": 40}]
    kt += [{"von": "mrate.aus", "nach": "ml.rate"}, {"von": "ml.aus", "nach": "mm.a"}, {"von": "mod.aus", "nach": "mm.b"}, {"von": "mm.aus", "nach": "mh.a"},
           {"von": "spannung.aus", "nach": "sa.a"}, {"von": tk, "nach": "sb.a"},
           {"von": "sa.aus", "nach": "sp.a"}, {"von": "sb.aus", "nach": "sp.b"}, {"von": "mh.aus", "nach": "sp.c"},
           {"von": tk, "nach": "dkm.a"}, {"von": "dkm.aus", "nach": "dk.a"}, {"von": "decay.aus", "nach": "dz.a"}, {"von": "dk.aus", "nach": "dz.b"},
           {"von": "federn.aus", "nach": "q.federn"}, {"von": "dz.aus", "nach": "q.decay"}, {"von": "sp.aus", "nach": "q.spannung"},
           {"von": "hoch.aus", "nach": "q.hoch"}]

    # ---- wet path: pre tremolo on the input, wet = block output - x1, damping and resonance in one `eq`
    kn.append({"id": "e", "art": "eq", "t1": 5, "s1": 0, "t2": 1, "f2": 5000, "g2": 0, "q2": 0.7})
    kn += [{"id": "rg", "art": "mul", "b": RES_DB}, {"id": "rq", "art": "mul", "b": 7}, {"id": "rq0", "art": "add", "b": 0.7},
           {"id": "wm", "art": "mul"}]
    kt += [{"von": "low.aus", "nach": "e.f1"}, {"von": "hoch.aus", "nach": "e.f2"},
           {"von": "res.aus", "nach": "rg.a"}, {"von": "rg.aus", "nach": "e.g2"},
           {"von": "res.aus", "nach": "rq.a"}, {"von": "rq.aus", "nach": "rq0.a"}, {"von": "rq0.aus", "nach": "e.q2"},
           {"von": "gpost.aus", "nach": "wm.a"}, {"von": "mix.aus", "nach": "wm.b"}]
    for s in ("l", "r"):
        kn += [{"id": f"x{s}", "art": "mul"}, {"id": f"nx{s}", "art": "mul", "b": -1}, {"id": f"w{s}", "art": "add"},
               {"id": f"v{s}", "art": "mul"}, {"id": f"o{s}", "art": "add"}]
        kt += [{"von": f"ein.{s}", "nach": f"x{s}.a"}, {"von": "gpre.aus", "nach": f"x{s}.b"},
               {"von": f"x{s}.aus", "nach": f"q.{s}"}, {"von": f"x{s}.aus", "nach": f"nx{s}.a"},
               {"von": f"q.{s}", "nach": f"w{s}.a"}, {"von": f"nx{s}.aus", "nach": f"w{s}.b"},
               {"von": f"w{s}.aus", "nach": f"e.{s}"},
               {"von": f"e.{s}", "nach": f"v{s}.a"}, {"von": "wm.aus", "nach": f"v{s}.b"},
               {"von": f"x{s}.aus", "nach": f"o{s}.a"}, {"von": f"v{s}.aus", "nach": f"o{s}.b"}, {"von": f"o{s}.aus", "nach": f"aus.{s}"}]

    p = panel("fx-feder-physik", "Spring Lab", [["tank", "damp"], ["trem", "outsec"]], [
        {"id": "tank", "title": "TANK", "cols": 3, "controls": [
            knob("decay", "Decay", 2, "raw", unit="s"), knob("tension", "Tension", 3, "raw", einheitlos=True),
            knob("modulation", "Modulation", 10, "percent", default=0.1),
            wahl_steuerung("springs", "Springs", 4, ["1", "2", "3"], default=1),
            wahl_steuerung("tanksize", "Tank", 11, ["Small", "Large"], default=1, span=2)]},
        {"id": "damp", "title": "DAMPING", "cols": 3, "controls": [
            knob("low", "Low Damp", 5, "hz"), knob("high", "High Damp", 6, "hz"), knob("res", "Resonance", 7, "percent", default=0.2)]},
        {"id": "trem", "title": "TREMOLO", "cols": 3, "controls": [
            knob("depth", "Depth", 8, "percent", default=0), knob("speed", "Speed", 9, "hz", default=0.27),
            wahl_steuerung("tsync", "Tempo Sync", 13, ["Off", "Sync"], default=0),
            wahl_steuerung("tpos", "Position", 12, ["Pre", "Post"], default=0, span=3)]},
        {"id": "outsec", "title": "OUT", "cols": 1, "controls": [knob("mix", "Mix", 1, "percent")]},
    ])
    return graph("fx-feder-physik", namen, kn, kt), p


GERAETE = {"fx-feder-physik": feder_physik}


def main():
    for name, fn in GERAETE.items():
        g, p = fn()
        schreibe(HIER / "demos" / f"{name}.json", g)
        schreibe(HIER / "paneele" / f"{name}.json", p)
        print(f"wrote {name}: {len(g['knoten'])} nodes, {len(g['kanten'])} edges")


if __name__ == "__main__":
    main()
