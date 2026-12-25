#!/usr/bin/env python3
"""Builds the effect `fx-shift-echo`: a tempo echo with a frequency shifter inside the loop, from existing blocks, with its front panel.

Every trip through the loop moves every partial by the same number of Hz (block `schieber`), so the repeats climb or sink without end, and a large
shift turns them into metal. Per side: input -> `delay` (time in beats, glides like tape) -> shifter -> high-pass -> low-pass -> saturator
(Drive, level compensated so that the loop gain stays the Feedback knob) -> back into the delay. The echo output passes a ring modulator branch
(Ring, Ring freq), is ducked by the input (Duck), made mono below about 150 Hz and blended with the dry signal (Mix 0 = the input bit for bit;
the dry signal stays at full level up to Mix 50 %, the echo is at full level from there on).

The Shift knob is fine around its middle: shift = 500 Hz * position^3 (position -1..1), so the middle half covers +-60 Hz. Split (middle =
both sides the same way) turns one side against the other: right of the middle the right side goes the opposite way, left of it the left side.
Ring (middle = off): to the right the echo is ring modulated (its own tones go), to the left the sidebands are added to it (its tones stay),
quieter than to the right, so that the sum stays within 3 dB of the plain echo.
Every effect knob's middle is its start value, as an insert stage keeps the 0.5 fill.

Run after changing the tables:  python3 build_shift_echo.py   (writes demos/ and paneele/, deterministic).
"""
from build_modulation import graph, knob, main_aus, panel, regler, wahl_steuerung

NAME = "fx-shift-echo"
NAMEN = {1: "Time", 2: "Feedback", 3: "Shift", 4: "Mix", 5: "Ring", 6: "Ring freq", 7: "Low cut", 8: "High cut",
         9: "Drive", 10: "Duck", 11: "Split"}
TIMES = ["1/32", "1/16", "1/8", "3/16", "1/4", "3/8", "1/2"]   # seven, so the middle of the knob is one of them (3/16)
BEATS = [0.125, 0.25, 0.5, 0.75, 1.0, 1.5, 2.0]
MIX_MITTE = 0.333333   # Mix in the middle of its knob: the echo at two thirds of the dry level, as a plain 40 % crossfade would have it


def kurve(n, k, id_, werte, von):
    """A straight line through three points, at `von` = 0, 0.5 and 1 (selector in morph mode over three constants)."""
    n(id_, "wahl", n=3, modus=1)
    for i, v in enumerate(werte):
        n(f"{id_}_k{i}", "konst", wert=v)
        k(f"{id_}_k{i}.aus", f"{id_}.e{i + 1}")
    k(von, f"{id_}.wahl")
    return f"{id_}.aus"


def trocken_nass(n, k, mix):
    """The gains of an echo used as an insert: dry = min(1, 2 - 2 Mix), wet = min(1, 2 Mix). Up to Mix 50 % the dry signal stays as it is."""
    return kurve(n, k, "dry_g", (1.0, 1.0, 0.0), mix), kurve(n, k, "wet_g", (0.0, 1.0, 1.0), mix)


def baue():
    kn = [{"id": "ein", "art": "eingang"}]
    kt = []

    def n(id_, art, **w):
        kn.append({"id": id_, "art": art, **w})
        return id_

    def k(von, nach, verz=False):
        kt.append({"von": von, "nach": nach, **({"verzoegerung": 1} if verz else {})})

    def zwei(id_, art, a, b):
        n(id_, art)
        for port, v in (("a", a), ("b", b)):
            if isinstance(v, str):
                k(v, f"{id_}.{port}")
            else:
                kn[-1][port] = v
        return f"{id_}.aus"

    def mul(id_, a, b):
        return zwei(id_, "mul", a, b)

    def add(id_, a, b):
        return zwei(id_, "add", a, b)

    def r(nr, id_, **w):
        kn.append(regler(nr, id_, **w))
        return f"{id_}.aus"

    time = r(1, "time", min=0, max=1)
    feedback = r(2, "feedback", min=0, max=0.97, mitte=0.6)
    shift = r(3, "shift", min=-1, max=1)
    mix = r(4, "mix", min=0, max=1, mitte=MIX_MITTE)
    ring = r(5, "ring", min=-1, max=1)
    ring_pos = r(5, "ring_pos", min=0, max=1)   # the same knob as a position, for the level of the added sidebands
    ringf = r(6, "ringf", min=20, max=4000, log=1, mitte=300)
    lowcut = r(7, "lowcut", min=20, max=1500, log=1, mitte=150)
    highcut = r(8, "highcut", min=500, max=16000, log=1, mitte=4500)
    drive = r(9, "drive", min=0, max=24, mitte=6)
    drive_ag = r(9, "drive_ag", min=1, max=0.063096, log=1, mitte=0.501187)   # 1 / gain of the saturator's input
    duck = r(10, "duck", min=0, max=1, mitte=0.3)
    split = r(11, "split", min=-1, max=1)

    n("tw", "wahl", n=len(BEATS), blende=5)
    for i, beats in enumerate(BEATS):
        n(f"beat{i}", "konst", wert=beats)
        k(f"beat{i}.aus", f"tw.e{i + 1}")
    k(time, "tw.wahl")

    # shift in Hz: 500 * s^3. Split a in -1..1: left gets (1 - a^2 + a) of it, right (1 - a^2 - a): both 1 in the middle, at an end one side is -1
    s2 = mul("s2", shift, shift)
    s3 = mul("s3", s2, shift)
    base = mul("hz_base", s3, 500)
    flat = add("split_flat", mul("split_neg2", mul("split2", split, split), -1), 1)
    hz_l = mul("hz_l", base, add("side_l", flat, split))
    hz_r = mul("hz_r", base, add("side_r", flat, mul("split_neg", split, -1)))

    # Ring a in -1..1, amount a^2; the echo's own level is 1 - a^2 (0.5 + 0.5 a): gone at the right end (ring modulation), kept at the left
    n("ringosc", "sinus")
    k(ringf, "ringosc.hz")
    amount = mul("ring_amt", ring, ring)
    keep = add("ring_keep", mul("ring_drop", amount, mul("ring_side_n", add("ring_side", mul("ring_half", ring, 0.5), 0.5), -1)), 1)
    # the modulated signal: 1.4 at the right end (ring modulation alone), 0.4 at the left end (on top of the echo: 1.4 in all, +3 dB)
    ring_g = mul("ring_g", amount, kurve(n, k, "ring_side_g", (0.4, 1.4, 1.4), ring_pos))

    wet = {}
    for s, hz in (("l", hz_l), ("r", hz_r)):
        n(f"in_{s}", "add")
        k(f"ein.{s}", f"in_{s}.a")
        n(f"d_{s}", "delay", fb=0.0, mix=1.0, max=4000, daempf=0, glatt=120, zeit_beats=1)
        k(f"in_{s}.aus", f"d_{s}.l")
        k(f"in_{s}.aus", f"d_{s}.r")
        k("tw.aus", f"d_{s}.zeit")
        tap = add(f"tap_{s}", f"d_{s}.l", mul(f"tap_neg_{s}", f"in_{s}.aus", -1))
        n(f"fs_{s}", "schieber")
        k(tap, f"fs_{s}.x")
        k(hz, f"fs_{s}.hz")
        n(f"hp_{s}", "svf", reso=0.0)
        k(f"fs_{s}.auf", f"hp_{s}.x")
        k(lowcut, f"hp_{s}.cutoff")
        n(f"lp_{s}", "svf", reso=0.0)
        k(f"hp_{s}.hp", f"lp_{s}.x")
        k(highcut, f"lp_{s}.cutoff")
        n(f"sat_{s}", "saett")
        k(f"lp_{s}.tp", f"sat_{s}.x")
        k(drive, f"sat_{s}.antrieb")
        out = mul(f"ag_{s}", f"sat_{s}.aus", drive_ag)
        k(mul(f"fb_{s}", out, feedback), f"in_{s}.b", verz=True)
        # ring modulator branch of the echo output
        rm = mul(f"rm_{s}", out, "ringosc.aus")
        wet[s] = add(f"ringmix_{s}", mul(f"ring_dry_{s}", out, keep), mul(f"ring_wet_{s}", rm, ring_g))

    # the lows mono: mid as it is, the side high-passed
    mid = mul("mid", add("mid_s", wet["l"], wet["r"]), 0.5)
    dif = mul("dif", add("dif_s", wet["l"], mul("dif_neg", wet["r"], -1)), 0.5)
    n("sidehp", "svf", cutoff=200, reso=0.0)
    k(dif, "sidehp.x")
    wl = add("wl", mid, "sidehp.hp")
    wr = add("wr", mid, mul("sidehp_neg", "sidehp.hp", -1))

    # duck: the echo steps back while the input plays
    mono = mul("mono", add("mono_s", "ein.l", "ein.r"), 0.5)
    n("fol", "folger", an=5, ab=180)
    k(mono, "fol.x")
    n("fsat", "saett")
    k("fol.aus", "fsat.x")
    kn.append({"id": "fk", "art": "konst", "wert": 12})
    k("fk.aus", "fsat.antrieb")
    duck_g = add("duck_g", mul("duck_neg", mul("duck_t", "fsat.aus", duck), -1), 1)

    dry_g, wet_g = trocken_nass(n, k, mix)
    n("aus", "ausgang")
    for s, w in (("l", wl), ("r", wr)):
        nass = mul(f"nass_{s}", mul(f"ducked_{s}", w, duck_g), wet_g)
        dry = mul(f"tr_{s}", f"ein.{s}", dry_g)
        add(f"sum_{s}", dry, nass)
        k(f"sum_{s}.aus", f"aus.{s}")

    p = panel(NAME, "Shift Echo", [["echo", "shift"], ["tone", "out"]], [
        {"id": "echo", "title": "ECHO", "cols": 5, "schema": "fx-shift-echo.echo", "controls": [
            wahl_steuerung("time", "Time", 1, TIMES, default=3, span=4),
            knob("feedback", "Feedback", 2, "percent")]},
        {"id": "shift", "title": "SHIFT", "cols": 4, "schema": "fx-shift-echo.shift", "controls": [
            knob("shift", "Shift", 3, "percent"),   # -100..100 %, middle 0: each of the three turns both ways
            knob("split", "Split", 11, "percent"),
            knob("ring", "Ring", 5, "percent"),
            knob("ringf", "Ring freq", 6, "hz")]},
        {"id": "tone", "title": "TONE", "cols": 3, "schema": "fx-shift-echo.tone", "controls": [
            knob("lowcut", "Low cut", 7, "hz"),
            knob("highcut", "High cut", 8, "hz"),
            knob("drive", "Drive", 9, "db")]},
        {"id": "out", "title": "OUT", "cols": 2, "schema": "fx-shift-echo.out", "controls": [
            knob("duck", "Duck", 10, "percent"),
            knob("mix", "Mix", 4, "percent")]},
    ])
    return graph(NAME, NAMEN, kn, kt), p


def main():
    main_aus({NAME: baue})


if __name__ == "__main__":
    main()
