#!/usr/bin/env python3
"""Builds the Cypher Stereo Room device `fx-hall-stereoraum`: a clear, natural room reverb with a listening position, built from existing blocks
only, with its panel.

Structure (all existing node kinds, none added), per side s in l, r:
  input -> Input gain (dB) -> Kill gate (1 - kill, also on the dry path) -> pre-delay (`leitung`, 0..999 ms) -+-> `fdn` (late tail, wet only)
                                                                                                         +-> `multitap` (early reflections)
  early reflections = multitap output minus its dry copy; Position blends  early * (1 - 0.75 Pos)  +  late * (0.4 + 0.6 Pos)
  Diffusion: number of early reflections (6 .. 32) and the line modulation of the tail (0.1 .. 0.6), the decay time is not touched
  tone: `eq` low shelf (Low Frequency, Low Gain) and high shelf (High Frequency, High Gain) on the wet signal, and the same two knobs reach into the
        network: Low Gain scales the decay of the low band (`tief`), High Gain brings the damping corner of the eight lines down towards High Frequency
  out: (dry * (1 - Mix) + wet * Mix) * Output gain; nothing nonlinear sits on the path, so Mix 0 at Input and Output 0 dB is the input bit-exactly

Knobs (the 12 of the rebuild document): Mix, Predelay, Decay, Position, Diffusion, Low Frequency, Low Gain, High Frequency, High Gain, Input, Output,
Kill. The ranges are chosen, not measured; the document gives none for Mix, Decay, Position and Diffusion.

Run after changing the tables:  python3 build_reverb_stereoraum.py   (writes demos/ and paneele/, deterministic).
"""
import pathlib

from build_modulation import graph, knob, panel, regler, schreibe

HIER = pathlib.Path(__file__).parent

# semitones per dB: 12 * log2(10) / 20, so `transponiere` (hz 1) is a gain of 10^(dB/20)
DB_ZU_ST = 1.9931535
# early reflections: taps 6 .. 32 over Diffusion, length 40 .. 95 ms over Position (the last tap sits at the length)
TAPS_MIN, TAPS_HUB = 6, 26
LAENGE_MIN, LAENGE_HUB = 40.0, 55.0
# level of the early reflections (front .. back) and of the late tail (front .. back), see `Position`
FRUEH_VORNE, FRUEH_HUB = 1.0, -0.75
SPAET_VORNE, SPAET_HUB = 0.4, 0.6
# the network decays about 15 % faster than its `decay` input says when measured the Schroeder way (-5 .. -25 dB, tests/fx_hall_stereoraum.rs), so the
# Decay knob is scaled to read as the measured RT60
DECAY_EICH = 1.17
# Ceiling of the output limiter in dB at a quarter of the signal (-0.5 dB, that is 3.78 at full scale): the knob ends must stay inside +-4
LIMIT_DB = -0.5
# line modulation of the tail over Diffusion: 0.1 .. 0.6
MOD_MIN, MOD_HUB = 0.1, 0.5
# the piece of a half-range that a `regler` with a middle value may not collapse to (the middle must lie strictly inside)
EPS = 1e-6


def schalter(cid, label, k, **w):
    return {"id": cid, "type": "switch", "label": label, "bind": {"param": f"k{k}"}, "default": 0, **w}


def gain_von_db(kn, kt, kid, quelle):
    """Linear gain of a dB value: `transponiere` (hz 1) with st = dB * 1.9931535. Returns the `id.port` of the gain."""
    kn += [{"id": f"{kid}st", "art": "mul", "b": DB_ZU_ST}, {"id": kid, "art": "transponiere", "hz": 1}]
    kt += [{"von": quelle, "nach": f"{kid}st.a"}, {"von": f"{kid}st.aus", "nach": f"{kid}.st"}]
    return f"{kid}.aus"


def hall_stereoraum():
    namen = {1: "Mix", 2: "Predelay", 3: "Decay", 4: "Position", 5: "Diffusion", 6: "Low Frequency", 7: "Low Gain", 8: "High Frequency",
             9: "High Gain", 10: "Input", 11: "Output", 12: "Kill"}
    kn = [{"id": "ein", "art": "eingang"}, {"id": "aus", "art": "ausgang"},
          regler(1, "mix", min=0, max=1, mitte=0.3),
          regler(2, "pre", min=0, max=999, mitte=20),
          regler(3, "decay", min=0.2, max=30, log=1, mitte=2),
          regler(4, "pos", min=0, max=1, mitte=0.5),
          regler(5, "dif", min=0, max=1, mitte=0.5),
          regler(6, "lf", min=50, max=500, log=1, mitte=150),
          # Low Gain is read twice: as dB for the shelf (the first node, the one the panel shows) and as the decay factor of the low band
          regler(7, "lg", min=-8, max=4, mitte=0),
          regler(7, "lt", min=0.4, max=1.6, mitte=1),
          regler(8, "hf", min=1000, max=8000, log=1, mitte=3000),
          # High Gain is read twice as well: dB for the shelf and the factor that puts the damping corner at High Frequency (-8 dB) .. 8 times
          # higher (0 dB, so high that the damping is out of the audio range at the top of the High Frequency range)
          regler(9, "hg", min=-8, max=0, mitte=-2),
          regler(9, "hk", min=1, max=8, log=1, mitte=8 ** 0.75),
          regler(10, "inp", min=-60, max=10, mitte=0),
          regler(11, "out", min=-60, max=10, mitte=0),
          regler(12, "kill", min=0, max=1, mitte=EPS)]
    kt = []

    gi = gain_von_db(kn, kt, "gi", "inp.aus")
    go = gain_von_db(kn, kt, "go", "out.aus")
    # Kill: 1 - kill takes the input out of the reverberator and the dry signal out of the mix; the tail rings out
    kn += [{"id": "nk", "art": "mul", "b": -1}, {"id": "ik", "art": "add", "b": 1}]
    kt += [{"von": "kill.aus", "nach": "nk.a"}, {"von": "nk.aus", "nach": "ik.a"}]
    for s in ("l", "r"):
        kn += [{"id": f"xi{s}", "art": "mul"}, {"id": f"x{s}", "art": "mul"}, {"id": f"pd{s}", "art": "leitung", "max": 1000}]
        kt += [{"von": f"ein.{s}", "nach": f"xi{s}.a"}, {"von": gi, "nach": f"xi{s}.b"},
               {"von": f"xi{s}.aus", "nach": f"x{s}.a"}, {"von": "ik.aus", "nach": f"x{s}.b"},
               {"von": f"x{s}.aus", "nach": f"pd{s}.x"}, {"von": "pre.aus", "nach": f"pd{s}.zeit"}]

    # --- late tail: the network, wet only; decay from Decay, damping corner High Frequency * factor, low band factor, modulation from Diffusion
    kn += [{"id": "dc", "art": "mul", "b": DECAY_EICH}, {"id": "hc", "art": "mul"}, {"id": "mdm", "art": "mul", "b": MOD_HUB}, {"id": "md", "art": "add", "b": MOD_MIN},
           {"id": "f", "art": "fdn", "mix": 1.0, "pre": 0.0}]
    kt += [{"von": "hf.aus", "nach": "hc.a"}, {"von": "hk.aus", "nach": "hc.b"},
           {"von": "dif.aus", "nach": "mdm.a"}, {"von": "mdm.aus", "nach": "md.a"},
           {"von": "pdl.aus", "nach": "f.l"}, {"von": "pdr.aus", "nach": "f.r"},
           {"von": "decay.aus", "nach": "dc.a"}, {"von": "dc.aus", "nach": "f.decay"}, {"von": "hc.aus", "nach": "f.hoch"}, {"von": "lt.aus", "nach": "f.tief"},
           {"von": "md.aus", "nach": "f.mod"}]

    # --- early reflections: a tapped delay (wet and dry) minus the dry copy; taps from Diffusion, length from Position
    kn += [{"id": "tpm", "art": "mul", "b": TAPS_HUB}, {"id": "tp", "art": "add", "b": TAPS_MIN},
           {"id": "lam", "art": "mul", "b": LAENGE_HUB}, {"id": "la", "art": "add", "b": LAENGE_MIN},
           {"id": "mt", "art": "multitap", "spread": 0.3, "taper": -0.5, "breite": 1.0, "fb": 0.0, "mix": 1.0, "max": 200.0}]
    kt += [{"von": "dif.aus", "nach": "tpm.a"}, {"von": "tpm.aus", "nach": "tp.a"},
           {"von": "pos.aus", "nach": "lam.a"}, {"von": "lam.aus", "nach": "la.a"},
           {"von": "pdl.aus", "nach": "mt.l"}, {"von": "pdr.aus", "nach": "mt.r"},
           {"von": "tp.aus", "nach": "mt.taps"}, {"von": "la.aus", "nach": "mt.laenge"}]
    # Position: the early level goes down and the late level up from front to back
    kn += [{"id": "gem", "art": "mul", "b": FRUEH_HUB}, {"id": "ge", "art": "add", "b": FRUEH_VORNE},
           {"id": "gsm", "art": "mul", "b": SPAET_HUB}, {"id": "gs", "art": "add", "b": SPAET_VORNE}]
    kt += [{"von": "pos.aus", "nach": "gem.a"}, {"von": "gem.aus", "nach": "ge.a"},
           {"von": "pos.aus", "nach": "gsm.a"}, {"von": "gsm.aus", "nach": "gs.a"}]
    for s in ("l", "r"):
        kn += [{"id": f"ne{s}", "art": "mul", "b": -1}, {"id": f"er{s}", "art": "add"}, {"id": f"em{s}", "art": "mul"},
               {"id": f"sm{s}", "art": "mul"}, {"id": f"w{s}", "art": "add"}]
        kt += [{"von": f"pd{s}.aus", "nach": f"ne{s}.a"}, {"von": f"mt.{s}", "nach": f"er{s}.a"}, {"von": f"ne{s}.aus", "nach": f"er{s}.b"},
               {"von": f"er{s}.aus", "nach": f"em{s}.a"}, {"von": "ge.aus", "nach": f"em{s}.b"},
               {"von": f"f.{s}", "nach": f"sm{s}.a"}, {"von": "gs.aus", "nach": f"sm{s}.b"},
               {"von": f"em{s}.aus", "nach": f"w{s}.a"}, {"von": f"sm{s}.aus", "nach": f"w{s}.b"}]

    # --- shelves on the wet signal
    kn += [{"id": "q", "art": "eq", "t1": 2, "f1": 150.0, "t2": 3, "f2": 3000.0}]
    kt += [{"von": "wl.aus", "nach": "q.l"}, {"von": "wr.aus", "nach": "q.r"},
           {"von": "lf.aus", "nach": "q.f1"}, {"von": "lg.aus", "nach": "q.g1"},
           {"von": "hf.aus", "nach": "q.f2"}, {"von": "hg.aus", "nach": "q.g2"}]

    # --- mix, output gain
    kn += [{"id": "nmx", "art": "mul", "b": -1}, {"id": "imx", "art": "add", "b": 1}]
    kt += [{"von": "mix.aus", "nach": "nmx.a"}, {"von": "nmx.aus", "nach": "imx.a"}]
    for s in ("l", "r"):
        kn += [{"id": f"dr{s}", "art": "mul"}, {"id": f"nw{s}", "art": "mul"}, {"id": f"o{s}", "art": "add"}, {"id": f"ov{s}", "art": "mul"}]
        kt += [{"von": f"x{s}.aus", "nach": f"dr{s}.a"}, {"von": "imx.aus", "nach": f"dr{s}.b"},
               {"von": f"q.{s}", "nach": f"nw{s}.a"}, {"von": "mix.aus", "nach": f"nw{s}.b"},
               {"von": f"dr{s}.aus", "nach": f"o{s}.a"}, {"von": f"nw{s}.aus", "nach": f"o{s}.b"},
               {"von": f"o{s}.aus", "nach": f"ov{s}.a"}, {"von": go, "nach": f"ov{s}.b"}, {"von": f"ov{s}.aus", "nach": f"lq{s}.a"},
               {"von": f"lq{s}.aus", "nach": f"lim.{s}"}, {"von": f"lim.{s}", "nach": f"lv{s}.a"}, {"von": f"lv{s}.aus", "nach": f"aus.{s}"}]
        kn += [{"id": f"lq{s}", "art": "mul", "b": 0.25}, {"id": f"lv{s}", "art": "mul", "b": 4}]
    # Output limiter: Input and Output reach +10 dB each, so dry plus wet could pass +20 dB. The `limiter` block cannot have a ceiling above 0 dBFS,
    # so the signal goes through it at a quarter (x 0.25 and x 4 are exact in float): everything below the ceiling of 4 * 10^(LIMIT_DB / 20)
    # is untouched (Mix 0 at 0 dB stays the input) and the peak stays under it. Shortest look-ahead the block allows, 0.5 ms.
    kn += [{"id": "lim", "art": "limiter", "decke": LIMIT_DB, "vorlauf": 0.5, "release": 60.0}]

    p = panel("fx-hall-stereoraum", "Stereo Room", [["raum", "ton", "pegel", "outsec"]], [
        {"id": "raum", "title": "ROOM", "cols": 2, "controls": [
            knob("decay", "Decay", 3, "raw", unit="s"), knob("pre", "Predelay", 2, "ms"),
            knob("pos", "Position", 4, "percent"), knob("dif", "Diffusion", 5, "percent")]},
        {"id": "ton", "title": "EQ", "cols": 2, "controls": [
            knob("lf", "Low Frequency", 6, "hz"), knob("lg", "Low Gain", 7, "db"),
            knob("hf", "High Frequency", 8, "hz"), knob("hg", "High Gain", 9, "db")]},
        {"id": "pegel", "title": "LEVELS", "cols": 2, "controls": [knob("inp", "Input", 10, "db"), schalter("kill", "Kill", 12)]},
        {"id": "outsec", "title": "OUT", "cols": 1, "controls": [knob("mix", "Mix", 1, "percent"), knob("out", "Output", 11, "db")]},
    ])
    return graph("fx-hall-stereoraum", namen, kn, kt), p


GERAETE = {"fx-hall-stereoraum": hall_stereoraum}


def main():
    for name, fn in GERAETE.items():
        g, p = fn()
        schreibe(HIER / "demos" / f"{name}.json", g)
        schreibe(HIER / "paneele" / f"{name}.json", p)
        print(f"wrote {name}: {len(g['knoten'])} nodes, {len(g['kanten'])} edges")


if __name__ == "__main__":
    main()
