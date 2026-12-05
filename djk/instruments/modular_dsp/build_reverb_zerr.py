#!/usr/bin/env python3
"""Builds the Cypher Torn Hall device `fx-hall-zerr`: a reverb whose tail runs through a distortion stage, with a reversed-tail region.

Run after changing the tables:  python3 build_reverb_zerr.py   (writes demos/ and paneele/, deterministic).

Signal path (stereo, wet only up to the last mix):
  input -> pre-delay (eight `delay` blocks behind a `wahl`: Off = Pre-Delay in ms, Sync = seven note values of the host beat)
        -> `fdn` reverb (Decay, Size, Wobble as its line modulation)
        -> forward tail / reversed tail (`rueckwaerts`), cross-faded by the Decay knob: below 0.7 the tail builds up, above it decays
        -> wobble: a modulated `leitung` per side, depth AND rate from the one Wobble knob (opposite phase left and right)
        -> `eq`: low shelf (200 Hz), bell (Freq), high shelf (4 kHz), before the distortion
        -> distortion: Softclip (`saett`) below Drive 0.5, Overdrive (`roehre` stage plus a safety `saett`) above, a level compensation each
        -> Level (-18 .. +6 dB) -> dry/wet Mix.
The shelf corners are chosen, not measured (the document names none). Tap tempo and the Manual tempo mode are not built.
"""
import pathlib

from build_modulation import graph, knob, mischung, panel, regler, schreibe, wahl_steuerung

HIER = pathlib.Path(__file__).parent
DB_ZU_ST = 1.9931535      # semitones per dB: `transponiere` (hz 1) is a gain of 10^(dB/20)
KIPP = 0.7                # Decay knob position of the reverse/forward turning point
TEILER = [("1/16", 0.25), ("1/8", 0.5), ("1/8 dot", 0.75), ("1/4", 1), ("1/4 dot", 1.5), ("1/2", 2), ("1 bar", 4)]
# share of the reversed tail at Decay knob 0, .1, ... .7 (the morph clamps at .7: above it the tail is forward only)
RUECK_ANTEIL = [1, 1, 1, 1, 0.75, 0.5, 0.25, 0]
# level compensation of the distortion stage, dB per dB of drive (soft clip, overdrive): chosen so that the loud tail does not grow with Drive
KOMP_SOFT = -0.65
KOMP_OVER = -0.6
# Overdrive stage gain at its start (knob 0.5) and end (knob 1), dB; the soft clip runs 0 .. +24 dB below it
OVER_VON, OVER_BIS = 24, 42


def gain(kn, kt, kid, db_quelle):
    """Linear gain of a dB value (`transponiere` with hz 1); returns the output port."""
    kn += [{"id": f"{kid}_st", "art": "mul", "b": DB_ZU_ST}, {"id": kid, "art": "transponiere", "hz": 1}]
    kt += [{"von": db_quelle, "nach": f"{kid}_st.a"}, {"von": f"{kid}_st.aus", "nach": f"{kid}.st"}]
    return f"{kid}.aus"


def hall_zerr():
    namen = {1: "Mix", 2: "Decay", 3: "Size", 4: "Pre-Delay", 5: "Lows", 6: "Highs", 7: "Drive", 8: "Level", 9: "Wobble", 10: "Freq", 11: "Mids",
             12: "Tempo Sync"}
    kn = [{"id": "ein", "art": "eingang"}, {"id": "aus", "art": "ausgang"},
          regler(1, "mix", min=0, max=1, mitte=0.3),
          regler(2, "decay", min=0.4, max=24, log=1, mitte=0.8),
          regler(2, "decay_k", min=0, max=10),                               # the knob position times ten, the index of the share table
          regler(2, "rueck_zeit", min=200, max=1200, mitte=600),
          regler(3, "size", min=0.25, max=4, log=1, mitte=1),
          regler(4, "pre_ms", min=0, max=1500, mitte=100),
          regler(4, "pre_pos", min=0, max=1),
          regler(5, "lows", min=-18, max=18, mitte=0),
          regler(6, "highs", min=-18, max=18, mitte=0),
          regler(7, "soft_db", min=0, max=48, mitte=24),                     # Softclip drive 0 .. +24 dB over the lower half
          regler(7, "soft_komp", min=0, max=KOMP_SOFT * 48, mitte=KOMP_SOFT * 24),
          regler(7, "over_db", min=OVER_VON - 3, max=OVER_BIS, mitte=OVER_VON),  # Overdrive drive over the upper half
          regler(7, "over_komp", min=KOMP_OVER * (OVER_VON - 3), max=KOMP_OVER * OVER_BIS, mitte=KOMP_OVER * OVER_VON),
          regler(7, "drive_art", min=0, max=1),
          regler(8, "level", min=-18, max=6, mitte=0),
          regler(9, "wob_mod", min=0, max=1, mitte=0.25),
          regler(9, "wob_rate", min=0.1, max=4, log=1, mitte=0.6),
          regler(9, "wob_tiefe", min=0, max=8, mitte=1.5),
          regler(10, "freq", min=300, max=2000, log=1, mitte=750),
          regler(11, "mids", min=-18, max=18, mitte=0),
          regler(12, "sync", min=0, max=1)]
    kt = []

    # ---- pre-delay: Free (ms) plus seven note values, one `wahl` per side; each delay returns input + echo, the input is subtracted after it
    kn.append({"id": "d0", "art": "delay", "takt": 0, "zeit": 100, "fb": 0, "mix": 1, "max": 1500, "daempf": 0, "pingpong": 0})
    kt.append({"von": "pre_ms.aus", "nach": "d0.zeit"})
    for i, (_, beats) in enumerate(TEILER):
        kn.append({"id": f"d{i + 1}", "art": "delay", "takt": beats, "fb": 0, "mix": 1, "max": 4000, "daempf": 0, "pingpong": 0})
    for s in ("l", "r"):
        kn += [{"id": f"pw{s}", "art": "wahl", "n": 8, "blende": 30}, {"id": f"pn{s}", "art": "mul", "b": -1}, {"id": f"pv{s}", "art": "add"}]
        for i in range(8):
            kt += [{"von": f"ein.{s}", "nach": f"d{i}.{s}"}, {"von": f"d{i}.{s}", "nach": f"pw{s}.e{i + 1}"}]
        kt += [{"von": "pwahl.aus", "nach": f"pw{s}.wahl"}, {"von": f"ein.{s}", "nach": f"pn{s}.a"},
               {"von": f"pw{s}.aus", "nach": f"pv{s}.a"}, {"von": f"pn{s}.aus", "nach": f"pv{s}.b"}]
    # selector position: Off -> 0 (the free delay), Sync -> 1/8 + 7/8 * Pre-Delay (the seven note values)
    kn += [{"id": "pp_s", "art": "mul", "b": 0.875}, {"id": "pp_o", "art": "add", "b": 0.125}, {"id": "pwahl", "art": "mul"}]
    kt += [{"von": "pre_pos.aus", "nach": "pp_s.a"}, {"von": "pp_s.aus", "nach": "pp_o.a"},
           {"von": "pp_o.aus", "nach": "pwahl.a"}, {"von": "sync.aus", "nach": "pwahl.b"}]

    # ---- reverb and the reversed tail
    kn += [{"id": "f", "art": "fdn", "mix": 1, "pre": 0, "hoch": 5000}, {"id": "rv", "art": "rueckwaerts", "fb": 0, "mix": 1, "max": 1200}]
    kt += [{"von": "pvl.aus", "nach": "f.l"}, {"von": "pvr.aus", "nach": "f.r"}, {"von": "decay.aus", "nach": "f.decay"},
           {"von": "size.aus", "nach": "f.groesse"}, {"von": "wob_mod.aus", "nach": "f.mod"},
           {"von": "f.l", "nach": "rv.l"}, {"von": "f.r", "nach": "rv.r"}, {"von": "rueck_zeit.aus", "nach": "rv.zeit"}]
    # reversed share: a morph over the table, index = Decay knob * 10 (clamped at 7 = knob 0.7)
    kn.append({"id": "ra", "art": "wahl", "n": 8, "modus": 1, "norm": 0})
    for i, v in enumerate(RUECK_ANTEIL):
        kn.append({"id": f"ra{i}", "art": "konst", "wert": v})
        kt.append({"von": f"ra{i}.aus", "nach": f"ra.e{i + 1}"})
    kt.append({"von": "decay_k.aus", "nach": "ra.wahl"})
    kn += [{"id": "ra_n", "art": "mul", "b": -1}, {"id": "ra_i", "art": "add", "b": 1}]
    kt += [{"von": "ra.aus", "nach": "ra_n.a"}, {"von": "ra_n.aus", "nach": "ra_i.a"}]
    # wobble: one lfo, depth and rate from the same knob; left delays 9 ms + m, right 9 ms - m
    kn += [{"id": "wl", "art": "lfo", "form": 0}, {"id": "wm", "art": "mul"}, {"id": "wn", "art": "mul", "b": -1}]
    kt += [{"von": "wob_rate.aus", "nach": "wl.rate"}, {"von": "wl.aus", "nach": "wm.a"}, {"von": "wob_tiefe.aus", "nach": "wm.b"},
           {"von": "wm.aus", "nach": "wn.a"}]
    for s, m in (("l", "wm"), ("r", "wn")):
        kn += [{"id": f"fa{s}", "art": "mul"}, {"id": f"fb{s}", "art": "mul"}, {"id": f"fw{s}", "art": "add"},
               {"id": f"wz{s}", "art": "add", "b": 9}, {"id": f"wt{s}", "art": "leitung", "zeit": 9, "max": 20}]
        kt += [{"von": f"f.{s}", "nach": f"fa{s}.a"}, {"von": "ra_i.aus", "nach": f"fa{s}.b"},
               {"von": f"rv.{s}", "nach": f"fb{s}.a"}, {"von": "ra.aus", "nach": f"fb{s}.b"},
               {"von": f"fa{s}.aus", "nach": f"fw{s}.a"}, {"von": f"fb{s}.aus", "nach": f"fw{s}.b"},
               {"von": f"{m}.aus", "nach": f"wz{s}.a"}, {"von": f"fw{s}.aus", "nach": f"wt{s}.x"}, {"von": f"wz{s}.aus", "nach": f"wt{s}.zeit"}]

    # ---- EQ before the distortion: low shelf 200 Hz, bell at Freq, high shelf 4 kHz
    kn.append({"id": "q", "art": "eq", "t1": 2, "f1": 200, "t2": 1, "q2": 0.8, "t3": 3, "f3": 4000})
    kt += [{"von": "wtl.aus", "nach": "q.l"}, {"von": "wtr.aus", "nach": "q.r"}, {"von": "lows.aus", "nach": "q.g1"},
           {"von": "freq.aus", "nach": "q.f2"}, {"von": "mids.aus", "nach": "q.g2"}, {"von": "highs.aus", "nach": "q.g3"}]

    # ---- distortion: Softclip below Drive 0.5, Overdrive above; level compensation, then Level
    sg = gain(kn, kt, "kg_soft", "soft_komp.aus")
    og = gain(kn, kt, "kg_over", "over_komp.aus")
    lg = gain(kn, kt, "kg_level", "level.aus")
    nass = {}
    for s in ("l", "r"):
        kn += [{"id": f"ss{s}", "art": "saett"}, {"id": f"sk{s}", "art": "mul"},
               {"id": f"or{s}", "art": "roehre", "stufen": 1}, {"id": f"os{s}", "art": "saett"}, {"id": f"ok{s}", "art": "mul"},
               {"id": f"dw{s}", "art": "wahl", "n": 2, "blende": 20}, {"id": f"lv{s}", "art": "mul"}]
        kt += [{"von": f"q.{s}", "nach": f"ss{s}.x"}, {"von": "soft_db.aus", "nach": f"ss{s}.antrieb"},
               {"von": f"ss{s}.aus", "nach": f"sk{s}.a"}, {"von": sg, "nach": f"sk{s}.b"},
               {"von": f"q.{s}", "nach": f"or{s}.x"}, {"von": "over_db.aus", "nach": f"or{s}.antrieb"},
               {"von": f"or{s}.aus", "nach": f"os{s}.x"}, {"von": f"os{s}.aus", "nach": f"ok{s}.a"}, {"von": og, "nach": f"ok{s}.b"},
               {"von": f"sk{s}.aus", "nach": f"dw{s}.e1"}, {"von": f"ok{s}.aus", "nach": f"dw{s}.e2"}, {"von": "drive_art.aus", "nach": f"dw{s}.wahl"},
               {"von": f"dw{s}.aus", "nach": f"lv{s}.a"}, {"von": lg, "nach": f"lv{s}.b"}]
        nass[s] = f"lv{s}.aus"
    mischung(kn, kt, nass)

    p = panel("fx-hall-zerr", "Torn Hall", [["hall", "ton"], ["zerr", "outsec"]], [
        {"id": "hall", "title": "HALL", "cols": 3, "controls": [
            knob("decay", "Decay", 2, "raw", unit="s"), knob("size", "Size", 3, "raw", einheitlos=True), knob("wobble", "Wobble", 9, "percent"),
            knob("predelay", "Pre-Delay", 4, "ms", span=2),
            wahl_steuerung("sync", "Tempo Sync", 12, ["Off", "Sync"], default=0)]},
        {"id": "ton", "title": "TONE", "cols": 2, "controls": [
            knob("lows", "Lows", 5, "db"), knob("highs", "Highs", 6, "db"), knob("mids", "Mids", 11, "db"), knob("freq", "Freq", 10, "hz")]},
        {"id": "zerr", "title": "TEAR", "cols": 2, "controls": [
            knob("drive", "Drive", 7, "percent", default=0.25), knob("level", "Level", 8, "db")]},
        {"id": "outsec", "title": "OUT", "cols": 1, "controls": [knob("mix", "Mix", 1, "percent")]},
    ])
    return graph("fx-hall-zerr", namen, kn, kt), p


GERAETE = {"fx-hall-zerr": hall_zerr}


def main():
    for name, fn in GERAETE.items():
        g, p = fn()
        schreibe(HIER / "demos" / f"{name}.json", g)
        schreibe(HIER / "paneele" / f"{name}.json", p)
        print(f"wrote {name}: {len(g['knoten'])} nodes, {len(g['kanten'])} edges")


if __name__ == "__main__":
    main()
