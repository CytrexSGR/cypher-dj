#!/usr/bin/env python3
"""Builds the Cypher Three Mic Room device `fx-drei-mikro`: one room reverb listened to by three virtual microphones. Mic 1 is a close microphone
(the dry signal plus a little room, a fixed low and high cut, a compressor). Mics 2 and 3 stand in the room (each has a Distance and a Lateral
position) and are opened by a gate that listens to the level: quiet passages stay dry, loud ones open the room. Built from existing blocks only,
with its panel.

Structure (all existing node kinds, none added), per side s in l, r:
  input -> room tone (`eq`: low shelf Low Frequency Gain, high shelf High Frequency Gain, which also moves the damping corner of the network) -+-> `fdn`
           (late tail, wet only)                                                                                                         +-> two `multitap`
           (early reflections, one per room mic, their span follows the Distance of the mic)
  Mic 1  = input + 0.1 * tail -> fixed cuts (`eq`: 150 Hz and 8 kHz, 12 dB/oct) -> compressor (`kennlinie` at a positive slope) -> make-up gain
  Mic k  = delay by Distance (`leitung`, 0 .. 120 ms) of (direct * (1 - Distance) + early reflections of the mic + tail) -> `pan` (Lateral) -> Gate -> Fader
  Gate   = one detector (`gate` with a constant 1 at its input, so its output is the open/closed state), the key is scaled by the Threshold knob so that
           the fixed threshold of the block sits at the knob value; the key is the sum of the two room mics (Link: either one opens both) or, with Gate
           Pre, Mic 1 before its compressor. Two `funktion` blocks turn the state into the gain: the first is a hold timer (it follows the state up at
           once and down in twice the Hold time, so it stays above 0.5 for Hold), the second is the gain (a trigger on opening rises in 2 ms, it holds while
           the timer is above 0.5, then falls in Release). A closed gate is exactly silent.
  out: (dry * (1 - Mix) + soft_limit(Mic 1 + Mic 2 + Mic 3) * Mix); nothing nonlinear sits on the dry path, so Mix 0 is the input bit-exactly

Knobs (the 18 of the rebuild document): Mic 2 Distance, Mic 2 Lateral, Mic 3 Distance, Mic 3 Lateral, Gate Threshold, Gate Release, Gate Hold, Gate Pre,
Comp Threshold, Comp Ratio, Comp Release, Comp Gain, Room Decay, Diffusion, High Frequency Gain, Low Frequency Gain, Room Mic Fader, Mix. The ranges are
chosen, not measured; the document gives none except Decay up to 7 s, the make-up gain up to 24 dB and the Gain 0 to +24 dB.

Run after changing the tables:  python3 build_three_mikro.py   (writes demos/ and paneele/, deterministic).
"""
import pathlib

from build_reverb_types import Bau, DB_ZU_ST, DECAY_EICH, EPS, schalter
from build_modulation import graph, knob, panel, regler, schreibe

HIER = pathlib.Path(__file__).parent

# Distance 0 .. 1 is a delay of 0 .. 120 ms; the early reflections of a room mic span 25 + 70 * Distance ms
DISTANZ_MS = 120.0
FRUEH_MIN, FRUEH_HUB = 25.0, 70.0
# early reflections: taps 6 .. 32 over Diffusion; line modulation of the tail 0.1 .. 0.6 over Diffusion
TAPS_MIN, TAPS_HUB = 6, 26
MOD_MIN, MOD_HUB = 0.1, 0.5
# level of the direct sound, the early reflections and the tail at a room mic; the direct share falls with Distance
DIREKT_HUB, FRUEH_PEGEL, SPAET_PEGEL = 0.7, 0.7, 0.7
# Mic 1 hears the tail at this share (a close microphone with a little room)
NAH_RAUM = 0.1
# compressor attack (ms) of Mic 1, fixed (the document has no knob for it)
KOMP_ATTACK = 20.0


def drei_mikro():
    namen = {1: "Mic 2 Distance", 2: "Mic 2 Lateral", 3: "Mic 3 Distance", 4: "Mic 3 Lateral", 5: "Gate Threshold", 6: "Gate Release", 7: "Gate Hold",
             8: "Gate Pre", 9: "Comp Threshold", 10: "Comp Ratio", 11: "Comp Release", 12: "Comp Gain", 13: "Room Decay", 14: "Diffusion",
             15: "High Frequency Gain", 16: "Low Frequency Gain", 17: "Room Mic Fader", 18: "Mix"}
    b = Bau()
    b.n({"id": "ein", "art": "eingang"}, {"id": "aus", "art": "ausgang"},
        regler(1, "d2", min=0, max=1, mitte=0.4),
        regler(2, "l2", min=-1, max=1, mitte=-0.5),
        regler(3, "d3", min=0, max=1, mitte=0.8),
        regler(4, "l3", min=-1, max=1, mitte=0.5),
        regler(5, "gth", min=-60, max=0, mitte=-30),
        regler(6, "grel", min=5, max=2000, log=1, mitte=300),
        regler(7, "ghold", min=0, max=2000, mitte=400),
        # a switch that is off at the start: the middle value sits just above 0 (the panel switch sets 0 or 1)
        regler(8, "gpre", min=0, max=1, mitte=EPS),
        regler(9, "cth", min=-40, max=0, mitte=-20),
        # Ratio is read twice: R for the panel (the first node) and 1 / R for the slope of the compressor (the same knob position, inverted range)
        regler(10, "crat", min=1, max=20, log=1, mitte=5),
        regler(10, "cinv", min=1, max=0.05, log=1, mitte=0.2),
        regler(11, "crel", min=20, max=1000, log=1, mitte=100),
        regler(12, "cg", min=0, max=24, mitte=6),
        regler(13, "decay", min=0.3, max=7, log=1, mitte=2),
        regler(14, "dif", min=0, max=1, mitte=0.5),
        # High Frequency Gain is read twice: dB for the shelf (the first node) and the damping corner of the network (1.5 kHz at -18 dB .. 12 kHz at 0 dB)
        regler(15, "hg", min=-18, max=0, mitte=-3),
        regler(15, "hk", min=1500, max=12000, log=1, mitte=8000),
        # Low Frequency Gain is read twice: dB for the shelf and the decay factor of the low band
        regler(16, "lg", min=-12, max=12, mitte=0),
        regler(16, "lt", min=0.6, max=1.6, mitte=1),
        regler(17, "fad", min=-60, max=6, mitte=-6),
        regler(18, "mix", min=0, max=1, mitte=0.5))
    b.n({"id": "eins", "art": "konst", "wert": 1.0})

    fg = b.db_gain("fg", "fad.aus", -60)
    cgn = b.db_gain("cgn", "cg.aus")

    # --- the room: tone on the input, the network, one set of early reflections per room mic
    b.n({"id": "q_room", "art": "eq", "t1": 2, "f1": 300.0, "t2": 3, "f2": 4000.0},
        {"id": "f", "art": "fdn", "mix": 1.0, "pre": 0.0})
    b.e("ein.l", "q_room.l")
    b.e("ein.r", "q_room.r")
    b.e("lg.aus", "q_room.g1")
    b.e("hg.aus", "q_room.g2")
    b.e("q_room.l", "f.l")
    b.e("q_room.r", "f.r")
    b.e(b.mul("dc", "decay.aus", wert=DECAY_EICH), "f.decay")
    b.e("hk.aus", "f.hoch")
    b.e("lt.aus", "f.tief")
    b.e(b.add("md", b.mul("mdm", "dif.aus", wert=MOD_HUB), wert=MOD_MIN), "f.mod")
    taps = b.add("tp", b.mul("tpm", "dif.aus", wert=TAPS_HUB), wert=TAPS_MIN)

    # --- the gate key and the room mics
    mics = {}
    for k, (dist, lat, spread) in {2: ("d2", "l2", 0.3), 3: ("d3", "l3", -0.3)}.items():
        b.n({"id": f"mt{k}", "art": "multitap", "spread": spread, "taper": -0.5, "breite": 1.0, "fb": 0.0, "mix": 1.0, "max": 200.0})
        b.e("q_room.l", f"mt{k}.l")
        b.e("q_room.r", f"mt{k}.r")
        b.e(taps, f"mt{k}.taps")
        b.e(b.add(f"la{k}", b.mul(f"lam{k}", f"{dist}.aus", wert=FRUEH_HUB), wert=FRUEH_MIN), f"mt{k}.laenge")
        gd = b.mul(f"gd{k}", b.add(f"gdi{k}", b.mul(f"gdn{k}", f"{dist}.aus", wert=-1), wert=1), wert=DIREKT_HUB)
        zeit = b.mul(f"zt{k}", f"{dist}.aus", wert=DISTANZ_MS)
        b.n({"id": f"pn{k}", "art": "pan", "breite": 1.0})
        b.e(f"{lat}.aus", f"pn{k}.pan")
        for s in ("l", "r"):
            # direct * share + early reflections (taps minus the dry copy the block keeps) + tail
            fr = b.mul(f"fr{k}{s}", b.add(f"er{k}{s}", f"mt{k}.{s}", b.mul(f"ne{k}{s}", f"q_room.{s}", wert=-1)), wert=FRUEH_PEGEL)
            di = b.mul(f"di{k}{s}", f"q_room.{s}", gd)
            sp = b.mul(f"sp{k}{s}", f"f.{s}", wert=SPAET_PEGEL)
            summe = b.add(f"cs{k}{s}", b.add(f"cd{k}{s}", di, fr), sp)
            b.n({"id": f"lt{k}{s}", "art": "leitung", "max": 130, "glatt": 60})
            b.e(summe, f"lt{k}{s}.x")
            b.e(zeit, f"lt{k}{s}.zeit")
            b.e(f"lt{k}{s}.aus", f"pn{k}.{s}")
        mics[k] = {"l": f"pn{k}.l", "r": f"pn{k}.r"}

    # --- Mic 1: input plus a little tail, fixed cuts, compressor
    b.n({"id": "q_m1", "art": "eq", "t1": 5, "f1": 150.0, "s1": 0, "t2": 6, "f2": 8000.0, "s2": 0})
    for s in ("l", "r"):
        b.e(b.add(f"m1{s}", f"ein.{s}", b.mul(f"m1t{s}", f"f.{s}", wert=NAH_RAUM)), f"q_m1.{s}")
    r1 = b.add("cr1", "crat.aus", wert=-1)
    cf = b.mul("cf", r1, "cinv.aus")
    b.n({"id": "cp", "art": "kennlinie", "knie": 6.0, "attack": KOMP_ATTACK, "daempf_max": 40.0, "gain_max": 0.0})
    b.e(cf, "cp.funktion")
    b.e("cth.aus", "cp.schwelle")
    b.e("crel.aus", "cp.release")
    b.e("q_m1.l", "cp.l")
    b.e("q_m1.r", "cp.r")

    # --- the gate: key (sum of the room mics, or Mic 1 with Gate Pre), scaled so that the knob value is the threshold of the block
    ni = b.add("gpi", b.mul("gpn", "gpre.aus", wert=-1), wert=1)
    k1 = b.add("k1m", "q_m1.l", "q_m1.r")
    sc = b.mul("gts", "gth.aus", wert=-DB_ZU_ST)
    b.n({"id": "gsk", "art": "transponiere", "hz": 1})
    b.e(sc, "gsk.st")
    b.n({"id": "gd", "art": "gate", "schwelle": 0.0, "hyst": 6.0, "tiefe": 60.0, "attack": 0.3, "release": 1.0})
    for k, taste in ((2, "kl"), (3, "kr")):
        own = b.add(f"ko{k}", mics[k]["l"], mics[k]["r"])
        key = b.add(f"kk{k}", b.mul(f"kown{k}", own, ni), b.mul(f"kpre{k}", k1, "gpre.aus"))
        b.e(b.mul(f"ks{k}", key, "gsk.aus"), f"gd.{taste}")
    b.e("eins.aus", "gd.l")
    b.e("eins.aus", "gd.r")
    # the open/closed state is the left output of the detector (1 times its gain, 0.001 closed .. 1 open); a hold timer and a gain follow it
    b.n({"id": "fh", "art": "funktion", "steigen": 0.0001},
        {"id": "fg1", "art": "funktion", "steigen": 0.002})
    b.e("gd.l", "fh.x")
    b.e(b.mul("hz", "ghold.aus", wert=0.002), "fh.fallen")
    b.e("gd.l", "fg1.trig")
    b.e("fh.aus", "fg1.halt")
    b.e(b.mul("rz", "grel.aus", wert=0.001), "fg1.fallen")
    gate = b.mul("gg", "fg1.aus", fg)

    # --- sum, soft limit, mix
    nmx = b.mul("nmx", "mix.aus", wert=-1)
    imx = b.add("imx", nmx, wert=1)
    for s in ("l", "r"):
        c = b.mul(f"c1{s}", f"cp.{s}", cgn)
        w = b.add(f"wa{s}", b.add(f"wb{s}", c, b.mul(f"g2{s}", mics[2][s], gate)), b.mul(f"g3{s}", mics[3][s], gate))
        # soft limit of the wet signal (tanh at half scale, twice back: linear below about 0.3, never above 2), so that the knob ends stay inside +-4
        b.n({"id": f"ol{s}", "art": "saett", "antrieb": -6.021})
        b.e(w, f"ol{s}.x")
        wet = b.mul(f"ov{s}", f"ol{s}.aus", wert=2)
        dr = b.mul(f"dr{s}", f"ein.{s}", imx)
        nw = b.mul(f"nw{s}", wet, "mix.aus")
        b.e(b.add(f"o{s}", dr, nw), f"aus.{s}")

    p = panel("fx-drei-mikro", "Three Mic Room", [["mic2", "mic3", "tor"], ["komp", "raum", "pegel"]], [
        {"id": "mic2", "title": "MIC 2", "cols": 2, "controls": [knob("d2", "Mic 2 Distance", 1, "percent"), knob("l2", "Mic 2 Lateral", 2, "raw", einheitlos=True)]},
        {"id": "mic3", "title": "MIC 3", "cols": 2, "controls": [knob("d3", "Mic 3 Distance", 3, "percent"), knob("l3", "Mic 3 Lateral", 4, "raw", einheitlos=True)]},
        {"id": "tor", "title": "GATE", "cols": 2, "controls": [
            knob("gth", "Gate Threshold", 5, "db"), knob("grel", "Gate Release", 6, "ms"), knob("ghold", "Gate Hold", 7, "ms"),
            schalter("gpre", "Gate Pre", 8)]},
        {"id": "komp", "title": "MIC 1 COMPRESSOR", "cols": 2, "controls": [
            knob("cth", "Comp Threshold", 9, "db"), knob("crat", "Comp Ratio", 10, "raw", unit=":1"),
            knob("crel", "Comp Release", 11, "ms"), knob("cg", "Comp Gain", 12, "db")]},
        {"id": "raum", "title": "ROOM", "cols": 2, "controls": [
            knob("decay", "Room Decay", 13, "raw", unit="s"), knob("dif", "Diffusion", 14, "percent"),
            knob("hg", "High Frequency Gain", 15, "db"), knob("lg", "Low Frequency Gain", 16, "db")]},
        {"id": "pegel", "title": "OUT", "cols": 1, "controls": [knob("fad", "Room Mic Fader", 17, "db"), knob("mix", "Mix", 18, "percent")]},
    ])
    return graph("fx-drei-mikro", namen, b.kn, b.kt), p


GERAETE = {"fx-drei-mikro": drei_mikro}


def main():
    for name, fn in GERAETE.items():
        g, p = fn()
        schreibe(HIER / "demos" / f"{name}.json", g)
        schreibe(HIER / "paneele" / f"{name}.json", p)
        print(f"wrote {name}: {len(g['knoten'])} nodes, {len(g['kanten'])} edges")


if __name__ == "__main__":
    main()
