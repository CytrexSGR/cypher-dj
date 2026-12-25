#!/usr/bin/env python3
"""Builds the effect `fx-old-sampler`: the sound of early samplers and worn tape on loops, breaks, stabs and voices, from existing blocks,
with its front panel.

Signal, left and right: input saturation (Drive; at 0 it is not in the path) -> converter (`krume`: sample rate with zero-order hold and no
anti-image filter, then word length) -> surface noise added behind the converter (Dust: hiss and ticks, both scaled by an envelope follower on
the converter input, so silence in stays silent) -> soft 4 pole low-pass (Filter) -> wow and flutter (Wobble: a short line whose length moves,
length 0 at Wobble 0; both sides share one transport) -> Width: the side signal is high-passed (the bass stays mono) and scaled, the
mid goes through the all-pass of the same crossover so that both keep one phase -> level match (`komp` with `match`: the wet signal is held
at the level of the input, whatever Drive, Bits, Rate or Filter do and however loud the input is) -> Mix (0 = the input bit for bit).

The dry side of Mix follows the phase of the wet side (the all-pass of the width crossover, the all-pass of the Filter at its cutoff, the
latency of the converter), so a half open Mix does not comb; with Wobble up it beats against the moving wet signal like a slow flanger.
That aligned dry signal takes over from the plain input within a few milliseconds once Mix leaves 0: at rest on 0 the input passes untouched.

The ticks are the part of the noise above a very high knee: the noise minus its own clamp (`klemme` output `roh`).

Run after changing the tables:  python3 build_old_sampler.py   (writes demos/ and paneele/, deterministic).
"""
import math

from build_modulation import graph, knob, main_aus, panel, regler

NAME = "fx-old-sampler"
NAMEN = {1: "Rate", 2: "Bits", 3: "Drive", 4: "Filter", 5: "Wobble", 6: "Dust", 7: "Width", 8: "Mix"}

RATE = (3000.0, 48000.0)
BITS = (4.0, 12.0)
DRIVE_DB = 24.0
FILTER = (800.0, 20000.0)


def pos_log(wert, von, bis):
    return round(math.log(wert / von) / math.log(bis / von), 6)


# start positions (panel defaults; an insert graph carries no `vorgabe`): 26 kHz, 12 bit, 6 dB, 11 kHz, a little wobble, no dust, full width, all wet
START = {1: pos_log(26040, *RATE), 2: 1.0, 3: 0.25, 4: pos_log(11000, *FILTER), 5: 0.2, 6: 0.0, 7: 1.0, 8: 1.0}

# level match of the wet signal against the input: one window for both, and the most it may turn up (a closed Filter takes energy away)
PEGEL_FENSTER_MS = 400
PEGEL_PLUS_DB = 6
# converter latency in ms: WANDLER_FEST + WANDLER_HALT / rate (half a sample plus half a hold step), for the aligned dry signal
WANDLER_FEST_MS = 0.5 / 48
WANDLER_HALT = 500.0
# the saturator fades in over the first quarter of Drive, so that Drive 0 is a clean converter input
SAETTIGUNG = (0.0, 1.0, 1.0, 1.0, 1.0)

TICK_KNIE = 0.9996   # share of the noise above this knee: about 19 ticks per second

# wow and flutter in ms at Wobble 1: the delay swings around their sum, so it is 0 at the lowest point and never negative
WOW_MS = 4.5
FLUTTER_MS = 0.18
GLEITEN_MS = 24      # glide of the delay times: a ridden knob bends the pitch like a tape, it does not jump
SEITE_HZ = 170       # corner of the side high-pass: the side below 120 Hz is more than 12 dB down


def baue():
    kn = [{"id": "ein", "art": "eingang"}]
    kt = []

    def n(id_, art, **w):
        kn.append({"id": id_, "art": art, **w})
        return id_

    def k(von, nach):
        kt.append({"von": von, "nach": nach})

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

    def kurve(id_, werte, von):
        """A curve through len(werte) points spread evenly over `von` = 0..1 (selector in morph mode over constants)."""
        n(id_, "wahl", n=len(werte), modus=1)
        for i, v in enumerate(werte):
            n(f"{id_}_k{i}", "konst", wert=v)
            k(f"{id_}_k{i}.aus", f"{id_}.e{i + 1}")
        k(von, f"{id_}.wahl")
        return f"{id_}.aus"

    rate = r(1, "rate", min=RATE[0], max=RATE[1], log=1)
    # logarithmic: the low word lengths, where the grit is, take most of the travel (8 bit sits at 63 %)
    bits = r(2, "bits", min=BITS[0], max=BITS[1], log=1)
    drive = r(3, "drive", min=0, max=DRIVE_DB)
    drive_pos = r(3, "drive_pos", min=0, max=1)
    cutoff = r(4, "filter", min=FILTER[0], max=FILTER[1], log=1)
    wobble = r(5, "wobble", min=0, max=1)
    dust = r(6, "dust", min=0, max=1)
    width = r(7, "width", min=0, max=1)
    mix = r(8, "mix", min=0, max=1)

    # input saturation, faded in: in + a * (tanh(in * drive) - in)
    sat_a = kurve("sat_a", SAETTIGUNG, drive_pos)
    conv = {}
    for s in ("l", "r"):
        n(f"sat_{s}", "saett")
        k(f"ein.{s}", f"sat_{s}.x")
        k(drive, f"sat_{s}.antrieb")
        diff = add(f"diff_{s}", f"sat_{s}.aus", mul(f"minus_{s}", f"ein.{s}", -1))
        conv[s] = add(f"pre_{s}", f"ein.{s}", mul(f"teil_{s}", diff, sat_a))
        n(f"kr_{s}", "krume")
        k(conv[s], f"kr_{s}.x")
        k(bits, f"kr_{s}.bits")
        k(rate, f"kr_{s}.rate")

    # surface noise that follows the level: hiss (noise above 1.5 kHz) and ticks (noise above the knee, rounded by a low-pass)
    n("env", "folger", an=3, ab=300)
    k(mul("mono", add("mono_s", conv["l"], conv["r"]), 0.5), "env.x")
    n("rau", "rauschen")
    n("hiss", "svf", cutoff=1500, reso=0.0)
    k("rau.aus", "hiss.x")
    n("kl", "klemme", pegel_ein=1, knie=TICK_KNIE, gain=1, os=1, mix=0)
    k("rau.aus", "kl.x")
    tick_roh = add("tick_roh", "rau.aus", mul("tick_neg", "kl.roh", -1))
    n("tick", "svf", cutoff=4500, reso=0.35)
    k(mul("tick_laut", tick_roh, round(1 / (1 - TICK_KNIE), 3)), "tick.x")
    hiss = mul("hiss_g", "hiss.hp", mul("dust2", dust, add("dust_h", mul("dust_q", dust, 0.3), 0.08)))
    ticks = mul("tick_g", "tick.tp", mul("dust_t", dust, 2.2))
    schmutz = mul("schmutz", add("schmutz_s", hiss, ticks), "env.aus")

    # wow (0.6 Hz) and flutter (7.3 Hz): delay = Wobble * (WOW_MS * (1 + wow) + FLUTTER_MS * (1 + flutter)), 0 at Wobble 0
    for lid, hz in (("wow", 0.6), ("flut", 7.3)):
        n(f"{lid}_hz", "konst", wert=hz)
        n(lid, "lfo", form=0, takt=0)
        k(f"{lid}_hz.aus", f"{lid}.rate")
    wow_ms = mul("wow_ms", add("wow_up", "wow.aus", 1), WOW_MS)
    flut_ms = mul("flut_ms", add("flut_up", "flut.aus", 1), FLUTTER_MS)
    ms = mul("wob_ms", add("wob_sum", wow_ms, flut_ms), wobble)

    def linie(id_, quelle, zeit):
        n(id_, "leitung", max=12, zeit=0, glatt=GLEITEN_MS)
        k(quelle, f"{id_}.x")
        k(zeit, f"{id_}.zeit")
        return f"{id_}.aus"

    band = {}
    for s in ("l", "r"):
        n(f"tp_{s}", "svf", pole=4, reso=0.0)
        k(add(f"nass_ein_{s}", f"kr_{s}.aus", schmutz), f"tp_{s}.x")
        k(cutoff, f"tp_{s}.cutoff")
        # the converter can fold content down to 0 Hz: taken out here
        n(f"dc_{s}", "svf", cutoff=8, reso=0.0)
        k(f"tp_{s}.tp", f"dc_{s}.x")
        band[s] = linie(f"w{s}", f"dc_{s}.hp", ms)

    def allpass(id_, quelle, ecke):
        """Low-pass plus high-pass of one 4 pole crossover: flat, with the phase that both halves have."""
        n(id_, "svf", pole=4, reso=0.0)
        k(quelle, f"{id_}.x")
        if isinstance(ecke, str):
            k(ecke, f"{id_}.cutoff")
        else:
            kn[-1]["cutoff"] = ecke
        return add(f"{id_}_s", f"{id_}.tp", f"{id_}.hp")

    # width: side is high-passed (SEITE_HZ) and scaled; the mid takes the all-pass of the same crossover, else the two no longer add up to
    # left and right (a hard panned tone would land in the middle)
    mid = allpass("mid_ap", mul("mid", add("mid_s", band["l"], band["r"]), 0.5), SEITE_HZ)
    seite = mul("seite", add("seite_s", band["l"], mul("neg_r", band["r"], -1)), 0.5)
    n("seite_hp", "svf", pole=4, cutoff=SEITE_HZ, reso=0.0)
    k(seite, "seite_hp.x")
    breit = mul("breit", "seite_hp.hp", width)
    seiten = {"l": breit, "r": mul("breit_neg", breit, -1)}

    # level match: the wet pair is turned to the level of the input
    n("pegel", "komp", match=1, margin=0, window=PEGEL_FENSTER_MS, ref_window=PEGEL_FENSTER_MS, boost=PEGEL_PLUS_DB)
    for s in ("l", "r"):
        k(add(f"ms_{s}", mid, seiten[s]), f"pegel.{s}")

    # the dry signal in the phase of the wet one; `an` is exactly 0 while Mix rests at 0, so the input then passes bit for bit
    n("an", "folger", an=8, ab=8)
    k(kurve("an_stufe", (0.0, 1.0), mul("an_steil", mix, 1000)), "an.x")
    halt = r(1, "halt", min=WANDLER_HALT / RATE[0], max=WANDLER_HALT / RATE[1], log=1)
    halt_ms = add("halt_ms", halt, round(WANDLER_FEST_MS, 6))

    trocken = add("trocken", mul("mix_neg", mix, -1), 1)
    n("aus", "ausgang")
    for s in ("l", "r"):
        phase = allpass(f"tr_apf_{s}", allpass(f"tr_ap_{s}", f"ein.{s}", SEITE_HZ), cutoff)
        n(f"tr_d_{s}", "leitung", max=1, zeit=0, glatt=GLEITEN_MS)
        k(phase, f"tr_d_{s}.x")
        k(halt_ms, f"tr_d_{s}.zeit")
        # the reference of the level match is as late as the wet signal: if it led, the gain would jump up on every attack
        k(linie(f"key_{s}", f"tr_d_{s}.aus", ms), f"pegel.k{s}")
        weg = add(f"tr_diff_{s}", f"tr_d_{s}.aus", mul(f"tr_minus_{s}", f"ein.{s}", -1))
        dry = add(f"tr_x_{s}", f"ein.{s}", mul(f"tr_an_{s}", weg, "an.aus"))
        add(f"sum_{s}", mul(f"tr_{s}", dry, trocken), mul(f"nm_{s}", f"pegel.{s}", mix))
        k(f"sum_{s}.aus", f"aus.{s}")

    def kb(cid, label, nr, fmt, **w):
        return knob(cid, label, nr, fmt, default=START[nr], **w)

    p = panel(NAME, "Old Sampler", [["converter", "tone"], ["worn", "out"]], [
        {"id": "converter", "title": "CONVERTER", "cols": 3, "schema": "fx-old-sampler.converter", "controls": [
            kb("rate", "Rate", 1, "hz"),
            kb("bits", "Bits", 2, "raw", unit="bit"),
            kb("drive", "Drive", 3, "db")]},
        {"id": "tone", "title": "TONE", "cols": 1, "schema": "fx-old-sampler.tone", "controls": [
            kb("filter", "Filter", 4, "hz")]},
        {"id": "worn", "title": "WORN", "cols": 2, "schema": "fx-old-sampler.worn", "controls": [
            kb("wobble", "Wobble", 5, "percent"),
            kb("dust", "Dust", 6, "percent")]},
        {"id": "out", "title": "OUT", "cols": 2, "schema": "fx-old-sampler.out", "controls": [
            kb("width", "Width", 7, "percent"),
            kb("mix", "Mix", 8, "percent")]},
    ])
    return graph(NAME, NAMEN, kn, kt), p


def main():
    main_aus({NAME: baue})


if __name__ == "__main__":
    main()
