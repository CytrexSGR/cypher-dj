#!/usr/bin/env python3
"""Builds the Tremolo FM device `fx-tremolo-fm` from existing blocks, with its front panel.

Signal flow: a chain of three delay lines with one pitch shifter in it (Spread = detune, Feedback around the chain) feeds a tremolo; the dry
signal bypasses the chain and the tremolo, and Mix blends the two. The tremolo gain is 1 - h (1 - m) with h = Depth' / 2 and m the shape source
(-1..1); Depth' = Depth (1 - Mod Depth Amount (1 + mm) / 2) is the depth after the AM of the second source mm. The tremolo rate is
Speed 2^(2 Mod Speed Amount mm): the FM of the second source, +-2 octaves at full amount. The second source runs at Mod Rate (1/8 .. 8) times
Speed. Slow divides both rates by four, Brake ramps both to zero in about 0.4 s (the phases hold, the tremolo stands still and goes on from
there when Brake is released).

Nine shapes for each source (a knob with nine marks, shape i at position i / 8, each zone centred on its mark): Sine, Triangle, Peak, Random, Ramp, Square, S&H, Envelope, ADSR. Peak is a triangle
squared (a narrow top), Random is one new random level per cycle (stepped), S&H is four random levels per cycle with a 3 ms glide, Envelope is
a peak follower of the input shaped as m = 1 - 2 * 2^(-sensitivity * level), ADSR is a fixed envelope (attack 30 ms, decay 400 ms, sustain 0.35,
release 600 ms) started by every rise of the input level. Under Envelope and ADSR the Speed knob is the sensitivity of the tremolo source and
the Mod Speed Amount knob is the sensitivity of the second source (which then modulates at full FM amount). The ranges and the shapes Peak, Random, S&H and ADSR are chosen, not measured.

Run after changing the tables:  python3 build_tremolo_fm.py   (writes demos/ and paneele/, deterministic).
"""
import pathlib

from build_chorus import Bau
from build_modulation import graph, knob, panel, regler, schreibe, wahl_steuerung

HIER = pathlib.Path(__file__).parent
NAME = "fx-tremolo-fm"

MARKEN = ["Sine", "Tri", "Peak", "Rand", "Ramp", "Square", "S&H", "Env", "ADSR"]   # panel marks, at most six characters
SLOW_FAKTOR = 0.25            # Slow: both rates divided by four
FM_OKTAVEN = 2.0              # Mod Speed Amount 1: the rate swings +-2 octaves
BREMSE_S = 0.35               # Brake: glide of the rate factor to zero
VERZ_MS = (4.0, 6.0, 8.0)     # the three delay lines of the chain
TON_FENSTER_MS = 20           # window of the detune shifter (latency of half of it is a creative delay, not reported)
SPREAD_MAX_CT = 30.0
FB_MAX = 0.95
ENV_SPEED = 3.0               # Envelope sensitivity: exponent = 3 * Speed (Hz) * level
ENV_MOD = 24.0                # exponent = 24 * Mod Speed Amount * level

NAMEN = {1: "Mix", 2: "Depth", 3: "Speed", 4: "Shape", 5: "Feedback", 6: "Spread", 7: "Mod Depth Amount", 8: "Mod Speed Amount",
         9: "Mod Rate", 10: "Mod Source", 11: "Slow", 12: "Brake"}


def quelle(b, p, rate, pegel, sens, sel):
    """One modulation source with nine shapes, -1..1. rate = Hz edge, pegel = input level edge (peak follower), sens = sensitivity edge,
    sel = selector edge (position i / 8). Returns the id.port of its output."""
    lfo = []
    for form in range(5):   # 0 sine, 1 triangle, 2 rising ramp, 3 square, 4 random per cycle: one lfo each, all locked to the same rate
        b.knoten(f"{p}l{form}", "lfo", form=form)
        b.kante(rate, f"{p}l{form}.rate")
        lfo.append(f"{p}l{form}.aus")
    u = b.add(f"{p}u", b.mul(f"{p}uh", lfo[1], 0.5), b=0.5)
    peak = b.add(f"{p}pk", b.mul(f"{p}pq", b.mul(f"{p}pm", u, u), 2.0), b=-1)
    b.knoten(f"{p}sh", "sh", glatt=3)
    b.kante(b.mul(f"{p}sr", rate, 4.0), f"{p}sh.rate")
    # envelope: e = 1 - 2^(-sens * level)
    ex = b.st(f"{p}ex", 1, b.mul(f"{p}es", b.mul(f"{p}ev", pegel, sens), -12.0))
    e = b.add(f"{p}e", b.mul(f"{p}en", ex, -1), b=1)
    m_env = b.add(f"{p}me", b.mul(f"{p}mb", e, 2.0), b=-1)
    b.knoten(f"{p}ad", "adsr", a=0.03, d=0.4, s=0.35, r=0.6)
    b.kante(b.mul(f"{p}ag", e, 4.0), f"{p}ad.gate")
    m_adsr = b.add(f"{p}ma", b.mul(f"{p}mc", f"{p}ad.aus", 2.0), b=-1)
    ein = [lfo[0], lfo[1], peak, lfo[4], lfo[2], lfo[3], f"{p}sh.aus", m_env]   # Sine Triangle Peak Random Ramp Square S&H Envelope
    # the knob is read in index units (position * 8, rounded: the zone of a shape is centred on its mark); `wahl` takes eight inputs, so ADSR (index
    # 8) is a second selector that switches over from index 7.5 up
    idx = b.mul(f"{p}idx", sel, 8.0)
    w1 = b.wahl(f"{p}w1", ein, idx)
    b.kn[next(i for i, k in enumerate(b.kn) if k["id"] == f"{p}w1")]["norm"] = 0
    return b.wahl(f"{p}w2", [w1, m_adsr], b.add(f"{p}s1", idx, b=-7.0))


def baue():
    b = Bau()
    kn = b.kn
    kn.append({"id": "ein", "art": "eingang"})
    kn += [regler(1, "mix", min=0, max=1), regler(2, "depth", min=0, max=1),
           regler(3, "speed", min=0.05, max=20, log=1, mitte=2.0), regler(4, "shape", min=0, max=1),
           regler(5, "feedback", min=0, max=FB_MAX), regler(6, "spread", min=0, max=SPREAD_MAX_CT),
           regler(7, "moddepth", min=0, max=1), regler(8, "modspeed", min=0, max=1),
           regler(9, "modrate", min=0.125, max=8, log=1, mitte=1.0), regler(10, "modsource", min=0, max=1),
           regler(11, "slow", min=0, max=1), regler(12, "brake", min=0, max=1),
           {"id": "aus", "art": "ausgang"}]
    eins = b.konst("eins", 1)

    # input level for the Envelope and ADSR sources
    mono = b.mul("mh", b.add("ms", "ein.l", "ein.r"), 0.5)
    b.knoten("fo", "folger", an=5, ab=120)
    b.kante(mono, "fo.x")

    # rate factors: Slow (a fixed divider) and Brake (a glide to zero)
    slow = b.wahl("sl", [eins, b.konst("sl4", SLOW_FAKTOR)], "slow.aus", blende=50)
    b.knoten("bg", "glatt", zeit=BREMSE_S)
    b.kante("brake.aus", "bg.x")   # the glide starts at 0 = no brake
    base = b.mul("base", b.mul("sb", "speed.aus", slow), b.add("ib", b.mul("nb", "bg.aus", -1), b=1))

    # second source (AM and FM) at Mod Rate times Speed
    mm = quelle(b, "m", b.mul("mr", base, "modrate.aus"), "fo.aus", b.mul("sm", "modspeed.aus", ENV_MOD), "modsource.aus")
    # under Envelope / ADSR (indices 7, 8: from 6.5 up) the Mod Speed Amount is a sensitivity, the FM then runs at full amount
    fm_wahl = b.add("fv", b.mul("fw", "modsource.aus", 8.0), b=-6.0)
    fm_menge = b.wahl("fa", [ "modspeed.aus", eins], fm_wahl, blende=20)
    rate = b.st("rt", base, b.mul("fs", mm, b.mul("fm", fm_menge, 12.0 * FM_OKTAVEN)))

    # tremolo source and gain
    ms = quelle(b, "t", rate, "fo.aus", b.mul("ss", "speed.aus", ENV_SPEED), "shape.aus")
    um = b.add("um", b.mul("uh", mm, 0.5), b=0.5)
    tiefe = b.mul("td", "depth.aus", b.add("ia", b.mul("na", b.mul("am", um, "moddepth.aus"), -1), b=1))
    h = b.mul("h", tiefe, 0.5)
    gain = b.add("gain", b.mul("hm", h, ms), b.add("ih", b.mul("nh", h, -1), b=1))

    # Mix: dry (1 - m), wet 1 - (1 - m)^2
    im = b.add("im", b.mul("nm", "mix.aus", -1), b=1)
    wet_g = b.add("wg", b.mul("w2", b.mul("w1", im, im), -1), b=1)
    # chain input gain 1 - Feedback^2 keeps the wet level and the coherent peak of the loop bounded
    gin = b.add("gi", b.mul("nf", b.mul("ff", "feedback.aus", "feedback.aus"), -1), b=1)
    nspread = b.mul("ns", "spread.aus", -1)
    for s in ("l", "r"):
        zu = b.add(f"in{s}", b.mul(f"ig{s}", f"ein.{s}", gin))
        kn.append({"id": f"d1{s}", "art": "leitung", "max": 20, "zeit": VERZ_MS[0]})
        kn.append({"id": f"d2{s}", "art": "leitung", "max": 20, "zeit": VERZ_MS[1]})
        kn.append({"id": f"d3{s}", "art": "leitung", "max": 20, "zeit": VERZ_MS[2]})
        kn.append({"id": f"dt{s}", "art": "tonhoehe", "fenster": TON_FENSTER_MS, "koepfe": 2, "deglitch": 1})
        b.kante(zu, f"d1{s}.x")
        b.kante(f"d1{s}.aus", f"d2{s}.x")
        b.kante(f"d2{s}.aus", f"dt{s}.x")
        b.kante("spread.aus" if s == "l" else nspread, f"dt{s}.cent")
        b.kante(f"dt{s}.aus", f"d3{s}.x")
        fb = b.mul(f"fb{s}", f"d3{s}.aus", "feedback.aus")
        b.kante(fb, f"in{s}.b", 1)
        nass = b.mul(f"wt{s}", b.mul(f"wc{s}", f"d3{s}.aus", gain), wet_g)
        b.kante(b.add(f"o{s}", b.mul(f"dr{s}", f"ein.{s}", im), nass), f"aus.{s}")

    sel = lambda cid, label, k, opts, d=0: wahl_steuerung(cid, label, k, opts, default=d)
    # a selector holds at most eight texts: the nine shapes are a knob with nine marks (the graph rounds its position to the nearest mark)
    formenknopf = lambda cid, label, k, i: knob(cid, label, k, "raw", default=i / 8, scale={"labels": MARKEN}, einheitlos=True)
    p = panel(NAME, "Tremolo FM", [["tremsec", "modsec"], ["delaysec", "motionsec", "outsec"]], [
        {"id": "tremsec", "title": "TREMOLO", "cols": 3, "controls": [
            knob("depth", "Depth", 2, "percent", default=0.75),
            knob("speed", "Speed", 3, "hz"),
            formenknopf("shape", "Shape", 4, 0)]},
        {"id": "modsec", "title": "MODULATION", "cols": 3, "controls": [
            knob("moddepth", "Mod Depth Amount", 7, "percent", default=0.46),
            knob("modspeed", "Mod Speed Amount", 8, "percent", default=0.64),
            knob("modrate", "Mod Rate", 9, "raw", unit="x Speed"),
            formenknopf("modsource", "Mod Source", 10, 1)]},
        {"id": "delaysec", "title": "DELAYS", "cols": 2, "controls": [
            knob("feedback", "Feedback", 5, "percent", default=0.3),
            knob("spread", "Spread", 6, "raw", unit="cent", default=0.2)]},
        {"id": "motionsec", "title": "MOTION", "cols": 2, "controls": [
            sel("slow", "Slow", 11, ["Off", "On"]), sel("brake", "Brake", 12, ["Off", "On"])]},
        {"id": "outsec", "title": "OUT", "cols": 1, "controls": [knob("mix", "Mix", 1, "percent", default=0.9)]},
    ])
    return graph(NAME, NAMEN, b.kn, b.kt), p


def main():
    g, p = baue()
    schreibe(HIER / "demos" / f"{NAME}.json", g)
    schreibe(HIER / "paneele" / f"{NAME}.json", p)
    print(f"wrote {NAME}: {len(g['knoten'])} nodes, {len(g['kanten'])} edges")


if __name__ == "__main__":
    main()
