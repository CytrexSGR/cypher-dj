#!/usr/bin/env python3
"""Builds the Cypher Shimmer Hall device `fx-hall-schimmer`: a reverb whose feedback runs through two parallel pitch shifters.

Run after changing the tables:  python3 build_reverb_schimmer.py   (writes demos/ and paneele/, deterministic).

Signal path (stereo in, stereo out; the loop is mono):
  input (muted while Freeze is on) -> `fdn` reverb (wet only, Decay, Size)
  loop: mono sum of the reverb -> delay (Free ms, or seven note values of the host beat behind a `wahl`)
        -> three band `kreuz` crossover (250 Hz, 2.5 kHz) -> Low / Mid / High level -> sum
        -> two `tonhoehe` shifters in parallel (Pitch A, Pitch B; the sum is scaled by 1/2) -> Feedback gain -> `saett` limiter
        -> 1 ms `leitung` (the cycle's delay edge) -> the reverb's `x` input
  The band levels act before the shifters: a gain and a pitch shift of one band commute, so this is the same loop as shifting every band
  and scaling afterwards, with two shifters instead of six.
  Pitch A / B: eleven intervals (-24, -19, -12, -7, -5, 0, +5, +7, +12, +19, +24 semitones) on a stepped knob with a semitone scale; the `wahl` node holds eight
  inputs, so the table is split over three selectors (8 + 3 + the one that picks between them).
  Feedback: the knob 0 .. 0.95 sets the loop gain, above 0.95 (Pitch Kill zone) the shifters are bypassed and the gain stays at its maximum.
  Freeze: the input is muted, the reverb decay goes to its maximum (60 s), the shifters are bypassed and the loop gain is switched to a
  hold value that keeps the tail standing (the `fdn` freeze value is a graph value, not a knob, so the hold is made by the loop).
Ranges that the document leaves open (Size, Delay, band levels, crossover corners, Feedback scale, hold gain) are chosen, not measured.
"""
import pathlib

from build_modulation import graph, knob, mischung, panel, regler, schreibe, wahl_steuerung

HIER = pathlib.Path(__file__).parent
TEILER = [("1/16", 0.25), ("1/8", 0.5), ("1/8 dot", 0.75), ("1/4", 1), ("1/4 dot", 1.5), ("1/2", 2), ("1 bar", 4)]
INTERVALLE = [-24, -19, -12, -7, -5, 0, 5, 7, 12, 19, 24]   # semitones, one selector position each
FB_MAX = 4.0       # loop gain of the Feedback knob at its top, chosen so that knob 0.95 stays just below a growing loop (see the device doc)
HALTEN = 0.12       # loop gain while Freeze holds the tail
SCHWELLE_KILL = 0.95
KREUZ = (250.0, 2500.0)


def konst(kn, kid, wert):
    kn.append({"id": kid, "art": "konst", "wert": wert})
    return kid


def zweiweg(kn, kt, kid, quelle, skala):
    """A two-position `wahl` giving 0 or 1 (crossfaded over 30 ms) from `quelle` times `skala` (the switch point is at 0.5 / skala)."""
    konst(kn, f"{kid}_0", 0)
    konst(kn, f"{kid}_1", 1)
    kn += [{"id": f"{kid}_s", "art": "mul", "b": skala}, {"id": kid, "art": "wahl", "n": 2, "blende": 30}]
    kt += [{"von": quelle, "nach": f"{kid}_s.a"}, {"von": f"{kid}_s.aus", "nach": f"{kid}.wahl"},
           {"von": f"{kid}_0.aus", "nach": f"{kid}.e1"}, {"von": f"{kid}_1.aus", "nach": f"{kid}.e2"}]
    return f"{kid}.aus"


def intervall(kn, kt, kid, quelle):
    """The eleven interval table behind one selector (value i / 10 for position i): returns the semitone output port."""
    for i, v in enumerate(INTERVALLE[:8]):
        konst(kn, f"{kid}_a{i}", v)
    for i, v in enumerate(INTERVALLE[8:]):
        konst(kn, f"{kid}_b{i}", v)
    kn += [{"id": f"{kid}_wa", "art": "wahl", "n": 8, "blende": 20}, {"id": f"{kid}_wb", "art": "wahl", "n": 3, "blende": 20},
           {"id": f"{kid}_wc", "art": "wahl", "n": 2, "blende": 20},
           {"id": f"{kid}_ka", "art": "mul", "b": 11 / 8}, {"id": f"{kid}_kb", "art": "mul", "b": 11 / 3}, {"id": f"{kid}_kb2", "art": "add", "b": -8 / 3},
           {"id": f"{kid}_kc", "art": "mul", "b": 11 / 16}]
    kt += [{"von": quelle, "nach": f"{kid}_ka.a"}, {"von": f"{kid}_ka.aus", "nach": f"{kid}_wa.wahl"},
           {"von": quelle, "nach": f"{kid}_kb.a"}, {"von": f"{kid}_kb.aus", "nach": f"{kid}_kb2.a"}, {"von": f"{kid}_kb2.aus", "nach": f"{kid}_wb.wahl"},
           {"von": quelle, "nach": f"{kid}_kc.a"}, {"von": f"{kid}_kc.aus", "nach": f"{kid}_wc.wahl"},
           {"von": f"{kid}_wa.aus", "nach": f"{kid}_wc.e1"}, {"von": f"{kid}_wb.aus", "nach": f"{kid}_wc.e2"}]
    kt += [{"von": f"{kid}_a{i}.aus", "nach": f"{kid}_wa.e{i + 1}"} for i in range(8)]
    kt += [{"von": f"{kid}_b{i}.aus", "nach": f"{kid}_wb.e{i + 1}"} for i in range(3)]
    return f"{kid}_wc.aus"


def hall_schimmer():
    namen = {1: "Mix", 2: "Decay", 3: "Size", 4: "Pitch A", 5: "Pitch B", 6: "Delay", 7: "Low Level", 8: "Mid Level", 9: "High Level",
             10: "Feedback", 11: "Tempo Sync", 12: "Freeze"}
    kn = [{"id": "ein", "art": "eingang"}, {"id": "aus", "art": "ausgang"},
          regler(1, "mix", min=0, max=1, mitte=0.3),
          regler(2, "decay", min=0.4, max=30, log=1, mitte=3),
          regler(3, "size", min=0.25, max=4, log=1, mitte=1),
          regler(4, "pa", min=0, max=1), regler(5, "pb", min=0, max=1),
          regler(6, "dly_ms", min=1, max=1000, log=1, mitte=250), regler(6, "dly_pos", min=0, max=1),
          regler(7, "low", min=0, max=1), regler(8, "mid", min=0, max=1), regler(9, "high", min=0, max=1),
          regler(10, "fb", min=0, max=1, mitte=0.3), regler(10, "fb_pos", min=0, max=1),
          regler(11, "sync", min=0, max=1), regler(12, "frz", min=0, max=1)]
    kt = []

    # ---- the two performance states: Pitch Kill (Feedback above 0.95) and Freeze (selector), each a 0/1 value
    kill = zweiweg(kn, kt, "kill", "fb_pos.aus", 0.5 / SCHWELLE_KILL)
    frz = zweiweg(kn, kt, "fr", "frz.aus", 0.9)          # the 0.5 fill of an insert graph reads Off
    syn = zweiweg(kn, kt, "sy", "sync.aus", 0.9)         # and Tempo Sync Off
    # sperre = (1 - kill) * (1 - freeze): 1 lets the shifters work, 0 bypasses them
    kn += [{"id": "nk", "art": "mul", "b": -1}, {"id": "ik", "art": "add", "b": 1}, {"id": "nf", "art": "mul", "b": -1},
           {"id": "if", "art": "add", "b": 1}, {"id": "sperre", "art": "mul"}]
    kt += [{"von": kill, "nach": "nk.a"}, {"von": "nk.aus", "nach": "ik.a"}, {"von": frz, "nach": "nf.a"}, {"von": "nf.aus", "nach": "if.a"},
           {"von": "ik.aus", "nach": "sperre.a"}, {"von": "if.aus", "nach": "sperre.b"}]

    # ---- the reverb: input muted by Freeze, decay raised to the maximum by Freeze
    kn += [{"id": "f", "art": "fdn", "mix": 1, "pre": 0, "hoch": 6000, "mod": 0.3}, {"id": "dl", "art": "mul"}, {"id": "dr", "art": "mul"},
           {"id": "dz", "art": "mul", "b": 60}, {"id": "dsum", "art": "add"},
           {"id": "hz1", "art": "mul", "b": 14000}, {"id": "hz2", "art": "add", "b": 6000}]
    kt += [{"von": "if.aus", "nach": "dl.b"}, {"von": "if.aus", "nach": "dr.b"}, {"von": "ein.l", "nach": "dl.a"}, {"von": "ein.r", "nach": "dr.a"},
           {"von": frz, "nach": "dz.a"}, {"von": "decay.aus", "nach": "dsum.a"}, {"von": "dz.aus", "nach": "dsum.b"},
           {"von": "dl.aus", "nach": "f.l"}, {"von": "dr.aus", "nach": "f.r"}, {"von": "dsum.aus", "nach": "f.decay"},
           {"von": frz, "nach": "hz1.a"}, {"von": "hz1.aus", "nach": "hz2.a"}, {"von": "hz2.aus", "nach": "f.hoch"},
           {"von": "size.aus", "nach": "f.groesse"}]

    # ---- loop: mono sum of the reverb
    kn += [{"id": "ms", "art": "add"}, {"id": "mo", "art": "mul", "b": 0.5}]
    kt += [{"von": "f.l", "nach": "ms.a"}, {"von": "f.r", "nach": "ms.b"}, {"von": "ms.aus", "nach": "mo.a"}]

    # ---- delay: Free (ms) plus seven note values; each delay returns input + echo, the input is subtracted after the selector
    kn.append({"id": "d0", "art": "delay", "takt": 0, "zeit": 100, "fb": 0, "mix": 1, "max": 1000, "daempf": 0, "pingpong": 0})
    kt.append({"von": "dly_ms.aus", "nach": "d0.zeit"})
    for i, (_, beats) in enumerate(TEILER):
        kn.append({"id": f"d{i + 1}", "art": "delay", "takt": beats, "fb": 0, "mix": 1, "max": 4000, "daempf": 0, "pingpong": 0})
    kn += [{"id": "dw", "art": "wahl", "n": 8, "blende": 30}, {"id": "dn", "art": "mul", "b": -1}, {"id": "dv", "art": "add"},
           {"id": "dp_s", "art": "mul", "b": 0.875}, {"id": "dp_o", "art": "add", "b": 0.125}, {"id": "dp", "art": "mul"}]
    for i in range(8):
        kt += [{"von": "mo.aus", "nach": f"d{i}.l"}, {"von": f"d{i}.l", "nach": f"dw.e{i + 1}"}]
    kt += [{"von": "dly_pos.aus", "nach": "dp_s.a"}, {"von": "dp_s.aus", "nach": "dp_o.a"}, {"von": "dp_o.aus", "nach": "dp.a"}, {"von": syn, "nach": "dp.b"},
           {"von": "dp.aus", "nach": "dw.wahl"}, {"von": "mo.aus", "nach": "dn.a"}, {"von": "dw.aus", "nach": "dv.a"}, {"von": "dn.aus", "nach": "dv.b"}]

    # ---- three bands with their levels, summed again
    kn += [{"id": "kf1", "art": "konst", "wert": KREUZ[0]}, {"id": "kf2", "art": "konst", "wert": KREUZ[1]},
           {"id": "x3", "art": "kreuz", "baender": 3}, {"id": "bl", "art": "mul"}, {"id": "bm", "art": "mul"}, {"id": "bh", "art": "mul"},
           {"id": "bs1", "art": "add"}, {"id": "bs2", "art": "add"}]
    kt += [{"von": "dv.aus", "nach": "x3.x"}, {"von": "kf1.aus", "nach": "x3.fc1"}, {"von": "kf2.aus", "nach": "x3.fc2"},
           {"von": "x3.lo", "nach": "bl.a"}, {"von": "low.aus", "nach": "bl.b"}, {"von": "x3.mid", "nach": "bm.a"}, {"von": "mid.aus", "nach": "bm.b"},
           {"von": "x3.hi", "nach": "bh.a"}, {"von": "high.aus", "nach": "bh.b"},
           {"von": "bl.aus", "nach": "bs1.a"}, {"von": "bm.aus", "nach": "bs1.b"}, {"von": "bs1.aus", "nach": "bs2.a"}, {"von": "bh.aus", "nach": "bs2.b"}]

    # ---- the two shifters in parallel, sum scaled by 1/2
    kn += [{"id": "ta", "art": "tonhoehe", "koepfe": 2, "deglitch": 1, "fenster": 80}, {"id": "tb", "art": "tonhoehe", "koepfe": 2, "deglitch": 1, "fenster": 80},
           {"id": "sa", "art": "mul"}, {"id": "sb", "art": "mul"}, {"id": "ts", "art": "add"}, {"id": "th", "art": "mul", "b": 0.5}]
    for s, q in (("a", "pa"), ("b", "pb")):
        st = intervall(kn, kt, f"iv{s}", f"{q}.aus")
        kt += [{"von": st, "nach": f"s{s}.a"}, {"von": "sperre.aus", "nach": f"s{s}.b"},
               {"von": "bs2.aus", "nach": f"t{s}.x"}, {"von": f"s{s}.aus", "nach": f"t{s}.st"}]
    kt += [{"von": "ta.aus", "nach": "ts.a"}, {"von": "tb.aus", "nach": "ts.b"}, {"von": "ts.aus", "nach": "th.a"}]

    # ---- feedback gain (Feedback knob, or the hold value while frozen), limiter, the cycle's delay edge, back into the reverb
    kn += [{"id": "dcf", "art": "konst", "wert": 25}, {"id": "dc", "art": "svf", "pole": 2},
           {"id": "fg", "art": "mul", "b": FB_MAX}, {"id": "hn", "art": "mul", "b": -1}, {"id": "ho", "art": "add", "b": HALTEN},
           {"id": "hm", "art": "mul"}, {"id": "gf", "art": "add"}, {"id": "lm", "art": "mul"}, {"id": "bg", "art": "saett"}, {"id": "bgk", "art": "mul", "b": 0.1}, {"id": "bga", "art": "konst", "wert": 20},
           {"id": "le", "art": "leitung", "zeit": 1, "max": 4}]
    kt += [{"von": "fb.aus", "nach": "fg.a"}, {"von": "fg.aus", "nach": "hn.a"}, {"von": "hn.aus", "nach": "ho.a"}, {"von": "ho.aus", "nach": "hm.a"},
           {"von": frz, "nach": "hm.b"}, {"von": "fg.aus", "nach": "gf.a"}, {"von": "hm.aus", "nach": "gf.b"},
           {"von": "th.aus", "nach": "dc.x"}, {"von": "dcf.aus", "nach": "dc.cutoff"}, {"von": "dc.hp", "nach": "lm.a"}, {"von": "gf.aus", "nach": "lm.b"}, {"von": "lm.aus", "nach": "bg.x"}, {"von": "bga.aus", "nach": "bg.antrieb"},
           {"von": "bg.aus", "nach": "bgk.a"}, {"von": "bgk.aus", "nach": "le.x"}, {"von": "le.aus", "nach": "f.x"}]

    mischung(kn, kt, {"l": "f.l", "r": "f.r"})

    # a selector holds at most 8 options, so the eleven intervals are a knob with a semitone scale: the knob snaps to i / 10 inside the graph
    sel = lambda cid, label, k: knob(cid, label, k, "raw", einheitlos=True, default=0.8 if cid == "pitch_a" else 0.7, span=2,
                                     scale={"labels": [f"{v:+d}" if v else "0" for v in INTERVALLE]})
    p = panel("fx-hall-schimmer", "Shimmer Hall", [["hall", "pitch"], ["loop", "outsec"]], [
        {"id": "hall", "title": "HALL", "cols": 2, "controls": [knob("decay", "Decay", 2, "raw", unit="s"), knob("size", "Size", 3, "raw", einheitlos=True)]},
        {"id": "pitch", "title": "PITCH", "cols": 2, "controls": [sel("pitch_a", "Pitch A", 4), sel("pitch_b", "Pitch B", 5)]},
        {"id": "loop", "title": "LOOP", "cols": 3, "controls": [
            knob("feedback", "Feedback", 10, "percent", default=0.6), knob("low", "Low Level", 7, "percent"), knob("mid", "Mid Level", 8, "percent"),
            knob("high", "High Level", 9, "percent"), knob("delay", "Delay", 6, "ms", span=2),
            wahl_steuerung("sync", "Tempo Sync", 11, ["Off", "Sync"], default=0)]},
        {"id": "outsec", "title": "OUT", "cols": 1, "controls": [
            knob("mix", "Mix", 1, "percent"), wahl_steuerung("freeze", "Freeze", 12, ["Off", "On"], default=0)]},
    ])
    return graph("fx-hall-schimmer", namen, kn, kt), p


GERAETE = {"fx-hall-schimmer": hall_schimmer}


def main():
    for name, fn in GERAETE.items():
        g, p = fn()
        schreibe(HIER / "demos" / f"{name}.json", g)
        schreibe(HIER / "paneele" / f"{name}.json", p)
        print(f"wrote {name}: {len(g['knoten'])} nodes, {len(g['kanten'])} edges")


if __name__ == "__main__":
    main()
