#!/usr/bin/env python3
"""Builds the Cypher device `fx-werkbank` (title "Patch Bench"): eight processing blocks in one fixed patch, run by a single LFO.

Run after changing the tables:  python3 build_werkbank.py   (writes demos/ and paneele/, deterministic).

The blocks, per side (the device is stereo, left and right run the same chain):
    Delay 1 -> Pitch 1 -> Filter 1 -> Amp Mod -> Delay 2 -> Pitch 2 -> Filter 2 -> Mixer
    in -> In gain -> dry
    Series:  Delay 1 takes the input; Delay 2 takes the Amp Mod output; the Mixer passes the end of the chain (Filter 2) only.
    Split:   Delay 1 .. Amp Mod is branch 1, Delay 2 .. Filter 2 is branch 2 and takes the input; the Mixer sums both at half level.
    Routing is one knob (0 = Series, 1 = Split); in between it blends (the panel's selector sits on the two ends).
    out = limiter(dry x (1 - Mix) + wet x Mix) x Out gain
A delay is a `leitung` (0..600 ms) with a feedback that closes through its own low-pass (`svf`, 12 dB, the High Cut knob, shared by both delays), so
every repeat is darker. A pitch block is a `leitung` (the Pitch Delay) in front of a `tonhoehe` shifter (50 ms window, two heads, splice chosen by
autocorrelation: the deglitched mode of the original), +-1200 cent. A filter block is an `svf` whose Low-pass, Band-pass or High-pass output is picked by
the type selector; the Q knob sets the damping and a gain factor that falls with Q (the "gain rises with Q" of the original is compensated: 0 dB at Q 0.7,
-6 dB at Q 20 for the low-pass and the high-pass, in each filter; the band-pass is normalised to 0 dB at its centre). The gain factor is linear in dB over Q; the damping 1 / Q comes from
a second `regler` node on the same knob (reversed range), so no division is needed. Filter 2 uses the Q of Filter 1. The LFO (sine, 0.05..20 Hz) moves Filter 1 by up to
+-2 octaves, Pitch 1 by up to +-100 cent and the Amp Mod (gain between 1 - Amp Mod and 1) by LFO Depth and Amp Mod.
Latency: `Programm::latenz` is 23 samples (the limiter's look-ahead); each shifter adds 25 ms of its window as creative delay.
Choices that are not measured (the source gives a range only for Delay 600 ms, In and Out +12 dB and Q up to 1000): feedback 0..0.95, High Cut 200 Hz..
20 kHz, Filter 20 Hz..20 kHz, Q 0.7..20 (the block's lowest Q is 0.707 and its highest damped value 25), Pitch Delay 0..600 ms, LFO 0.05..20 Hz,
In and Out -24..+12 dB.
"""
import math
import pathlib

from build_diatonik_acht import Diatonik
from build_modulation import graph, knob, panel, regler, schreibe, wahl_steuerung

HIER = pathlib.Path(__file__).parent

# knob numbers: k1..k18 are the control map of the design, k19..k21 are added (the routing and the two filter types)
(K_MIX, K_IN, K_OUT, K_D1, K_FB1, K_D2, K_FB2, K_HC, K_P1, K_PD1, K_P2, K_PD2, K_F1, K_Q, K_F2, K_LRATE, K_LDEPTH, K_AMOD, K_ROUTE, K_F1T,
 K_F2T) = range(1, 22)

NAMEN = {K_MIX: "Mix", K_IN: "Input", K_OUT: "Output", K_D1: "Delay 1", K_FB1: "Feedback 1", K_D2: "Delay 2", K_FB2: "Feedback 2",
         K_HC: "High Cut", K_P1: "Pitch 1", K_PD1: "Pitch Delay 1", K_P2: "Pitch 2", K_PD2: "Pitch Delay 2", K_F1: "Filter 1", K_Q: "Filter Q",
         K_F2: "Filter 2", K_LRATE: "LFO Rate", K_LDEPTH: "LFO Depth", K_AMOD: "Amp Mod", K_ROUTE: "Routing", K_F1T: "Filter 1 Type",
         K_F2T: "Filter 2 Type"}

# the knob mappings: (min, max, log, mitte); mitte is the value at knob position 0.5 (the position the graph starts at)
BEREICH = {
    K_MIX: (0, 1, 0, None), K_IN: (-24, 12, 0, 0), K_OUT: (-24, 12, 0, 0),
    K_D1: (0, 600, 0, 150), K_FB1: (0, 0.95, 0, 0.4), K_D2: (0, 600, 0, 150), K_FB2: (0, 0.95, 0, 0.4),
    K_HC: (200, 20000, 1, 2000), K_P1: (-1200, 1200, 0, 0), K_PD1: (0, 600, 0, 100), K_P2: (-1200, 1200, 0, 0), K_PD2: (0, 600, 0, 100),
    K_F1: (20, 20000, 1, 1000), K_Q: (0.7, 20, 1, 3.7417), K_F2: (20, 20000, 1, 1000),
    K_LRATE: (0.05, 20, 1, 1), K_LDEPTH: (0, 1, 0, None), K_AMOD: (0, 1, 0, None),
    K_ROUTE: (0, 1, 0, None), K_F1T: (0, 2, 0, None), K_F2T: (0, 2, 0, None),
}

# where the panel starts the knobs (physical values); the graph itself keeps the 0.5 fill. Series, both filters low-pass.
START = {K_MIX: 0.5, K_IN: 0, K_OUT: 0, K_D1: 180, K_FB1: 0.4, K_D2: 360, K_FB2: 0.3, K_HC: 5000, K_P1: 700, K_PD1: 0, K_P2: -1200, K_PD2: 0,
         K_F1: 3000, K_Q: 1.5, K_F2: 8000, K_LRATE: 0.5, K_LDEPTH: 0.2, K_AMOD: 0, K_ROUTE: 0, K_F1T: 0, K_F2T: 0}

# the second `regler` node of Filter Q (same knob number): the damping 1 / Q (geometric, reversed). The first node, Q itself, sets the gain factor of the
# low-pass and the high-pass: linear in dB, 0 dB at the lowest Q and -6.02 dB (a factor 0.5) at Q 20
DAEMPFUNG = (1 / 0.7, 1 / 20, 1 / 3.7417)
GAIN_DB_JE_Q = -20 * math.log10(2) / (20 - 0.7)
# svf: damping k = sqrt(2) (1 - reso) + 0.04 reso, so reso = (sqrt(2) - k) / (sqrt(2) - 0.04)
RESO_M, RESO_B = -1 / (math.sqrt(2) - 0.04), math.sqrt(2) / (math.sqrt(2) - 0.04)
LFO_FILTER_ST = 24      # Filter 1: +-24 semitones at LFO Depth 1
LFO_PITCH_ST = 1        # Pitch 1: +-1 semitone at LFO Depth 1


def knopf_von(nr, wert):
    """Inverse of the regler mapping of knob `nr` (centre value at 0.5, each half linear or geometric)."""
    lo, hi, log, mitte = BEREICH[nr]
    if mitte is None:
        mitte = (lo + hi) / 2
    if wert == mitte:
        return 0.5
    von, bis, off = (lo, mitte, 0.0) if wert < mitte else (mitte, hi, 0.5)
    t = math.log(wert / von) / math.log(bis / von) if log else (wert - von) / (bis - von)
    return round(off + 0.5 * min(max(t, 0.0), 1.0), 4)


def feld(nr, kid):
    lo, hi, log, mitte = BEREICH[nr]
    w = {"min": lo, "max": hi}
    if log:
        w["log"] = 1
    if mitte is not None:
        w["mitte"] = mitte
    return regler(nr, kid, **w)


def werkbank():
    b = Diatonik()
    b.n("ein", "eingang")
    b.n("aus", "ausgang")
    for nr in sorted(NAMEN):
        b.kn.append(feld(nr, f"k{nr}"))
    # the extra regler nodes come after the first ones: the panel and the start positions read the first node of a number
    b.kn.append(regler(K_Q, "kq_d", min=DAEMPFUNG[0], max=DAEMPFUNG[1], mitte=DAEMPFUNG[2], log=1))
    k = lambda nr: f"k{nr}.aus"

    gin = b.db_gain("gin", k(K_IN))
    gout = b.db_gain("gout", k(K_OUT))
    dry = {s: b.mul(f"dry{s}", f"ein.{s}", gin) for s in "lr"}

    # ---- the LFO and what it drives
    b.n("lfo", "lfo", form=0)
    b.e(k(K_LRATE), "lfo.rate")
    tiefe = b.mul("ltiefe", "lfo.aus", k(K_LDEPTH))                          # -depth .. +depth
    f1_st = b.skal("lf1", tiefe, LFO_FILTER_ST)
    p1_st = b.skal("lp1", tiefe, LFO_PITCH_ST)
    h = b.skal("amh", k(K_AMOD), 0.5)                                       # half the Amp Mod depth
    amp = b.add("amg", b.skal("amn", h, -1), b.mul("amm", h, "lfo.aus"), c=1)   # gain 1 - h + h x lfo: between 1 - Amp Mod and 1

    # ---- the filter's Q: reso for the svf, and the gain factors per type (low-pass, band-pass, high-pass)
    reso = b.versatz("reso", b.skal("reso_m", "kq_d.aus", RESO_M), RESO_B)
    gq = b.db_gain("gq", b.versatz("gq_db", b.skal("gq_s", k(K_Q), GAIN_DB_JE_Q), -0.7 * GAIN_DB_JE_Q))   # 10^(dB / 20), dB falls linearly with Q
    bp_gain = "kq_d.aus"                                                    # k x bp = a band-pass with 0 dB at its centre

    def type_gain(kid, typ):
        return b.wahl(kid, 3, [gq, bp_gain, gq], typ)

    # ---- the blocks
    def delay_block(tag, quelle, k_zeit, k_fb):
        out = {}
        for s in "lr":
            summe = b.add(f"{tag}s{s}", quelle[s], f"{tag}fm{s}.aus")
            b.n(f"{tag}d{s}", "leitung", max=600)
            b.e(summe, f"{tag}d{s}.x")
            b.e(k(k_zeit), f"{tag}d{s}.zeit")
            b.n(f"{tag}c{s}", "svf", pole=2)
            b.e(f"{tag}d{s}.aus", f"{tag}c{s}.x")
            b.e(k(K_HC), f"{tag}c{s}.cutoff")
            b.mul(f"{tag}fm{s}", f"{tag}c{s}.tp", k(k_fb))                  # the loop closes behind the low-pass, through the leitung
            out[s] = f"{tag}c{s}.tp"
        return out

    def pitch_block(tag, quelle, k_cent, k_zeit, mod_st=None):
        st = b.skal(f"{tag}st", k(k_cent), 0.01)                           # cent -> semitones
        if mod_st:
            st = b.add(f"{tag}stm", st, mod_st)
        out = {}
        for s in "lr":
            b.n(f"{tag}z{s}", "leitung", max=600)
            b.e(quelle[s], f"{tag}z{s}.x")
            b.e(k(k_zeit), f"{tag}z{s}.zeit")
            b.n(f"{tag}t{s}", "tonhoehe", fenster=50, koepfe=2, deglitch=1)
            b.e(f"{tag}z{s}.aus", f"{tag}t{s}.x")
            b.e(st, f"{tag}t{s}.st")
            out[s] = f"{tag}t{s}.aus"
        return out

    def filter_block(tag, quelle, cutoff, typ):
        gain = type_gain(f"{tag}tg", typ)
        out = {}
        for s in "lr":
            b.n(f"{tag}v{s}", "svf", pole=2)
            b.e(quelle[s], f"{tag}v{s}.x")
            b.e(cutoff, f"{tag}v{s}.cutoff")
            b.e(reso, f"{tag}v{s}.reso")
            w = b.wahl(f"{tag}w{s}", 3, [f"{tag}v{s}.tp", f"{tag}v{s}.bp", f"{tag}v{s}.hp"], typ)
            out[s] = b.mul(f"{tag}o{s}", w, gain)
        return out

    # the wiring of the blocks (Routing: blends branch 2's input between branch 1's end and the dry input)
    d1 = delay_block("a", dry, K_D1, K_FB1)
    p1 = pitch_block("b", d1, K_P1, K_PD1, p1_st)
    b.n("cut1", "transponiere")
    b.e(k(K_F1), "cut1.hz")
    b.e(f1_st, "cut1.st")
    f1 = filter_block("c", p1, "cut1.aus", k(K_F1T))
    am = {s: b.mul(f"am{s}", f1[s], amp) for s in "lr"}
    nr_ = b.versatz("rtn", b.skal("rtm", k(K_ROUTE), -1), 1)                # 1 - Routing
    zweig2 = {s: b.add(f"z2{s}", b.mul(f"z2a{s}", am[s], nr_), b.mul(f"z2b{s}", dry[s], k(K_ROUTE))) for s in "lr"}
    d2 = delay_block("d", zweig2, K_D2, K_FB2)
    p2 = pitch_block("e", d2, K_P2, K_PD2)
    f2 = filter_block("f", p2, k(K_F2), k(K_F2T))
    wa = b.skal("wa", k(K_ROUTE), 0.5)                                      # mixer: branch 1 at half in Split, 0 in Series
    wb = b.versatz("wb", b.skal("wbm", k(K_ROUTE), -0.5), 1)                # branch 2 at 1 in Series, half in Split
    wet = {s: b.add(f"w{s}", b.mul(f"wma{s}", am[s], wa), b.mul(f"wmb{s}", f2[s], wb)) for s in "lr"}

    # ---- dry/wet mix, limiter at 0 dBFS, Out gain (at most +12 dB, so the output stays inside +-4)
    b.n("nmx", "mul", b=-1)
    b.e(k(K_MIX), "nmx.a")
    b.n("imx", "add", b=1)
    b.e("nmx.aus", "imx.a")
    b.n("lim", "limiter", decke=0, vorlauf=0.5, release=60)
    for s in "lr":
        dm = b.mul(f"dm{s}", dry[s], "imx.aus")
        wm = b.mul(f"wm{s}", wet[s], k(K_MIX))
        b.e(b.add(f"mx{s}", dm, wm), f"lim.{s}")
        b.e(b.mul(f"og{s}", f"lim.{s}", gout), f"aus.{s}")

    def kn(cid, label, nr, fmt, **w):
        return knob(cid, label, nr, fmt, **{"default": knopf_von(nr, START[nr]), **w})

    typen = ["Low-pass", "Band-pass", "High-pass"]
    sektionen = [
        {"id": "delay1", "title": "DELAY 1", "cols": 2, "controls": [kn("d1", "Time", K_D1, "ms"), kn("fb1", "Feedback", K_FB1, "percent")]},
        {"id": "delay2", "title": "DELAY 2", "cols": 2, "controls": [kn("d2", "Time", K_D2, "ms"), kn("fb2", "Feedback", K_FB2, "percent")]},
        {"id": "pitch1", "title": "PITCH 1", "cols": 2, "controls": [kn("p1", "Shift", K_P1, "raw", unit="cent"), kn("pd1", "Delay", K_PD1, "ms")]},
        {"id": "pitch2", "title": "PITCH 2", "cols": 2, "controls": [kn("p2", "Shift", K_P2, "raw", unit="cent"), kn("pd2", "Delay", K_PD2, "ms")]},
        {"id": "filter1", "title": "FILTER 1", "cols": 2, "controls": [
            wahl_steuerung("f1t", "Type", K_F1T, typen, default=START[K_F1T], span=2),
            kn("f1", "Frequency", K_F1, "hz"), kn("fq", "Q", K_Q, "raw", einheitlos=True)]},
        {"id": "filter2", "title": "FILTER 2", "cols": 2, "controls": [
            wahl_steuerung("f2t", "Type", K_F2T, typen, default=START[K_F2T], span=2),
            kn("f2", "Frequency", K_F2, "hz")]},
        {"id": "route", "title": "PATCH", "cols": 2, "controls": [
            wahl_steuerung("route", "Routing", K_ROUTE, ["Series", "Split"], default=START[K_ROUTE], span=2),
            kn("hc", "High Cut", K_HC, "hz")]},
        {"id": "mod", "title": "LFO", "cols": 3, "controls": [
            kn("lrate", "Rate", K_LRATE, "hz"), kn("ldepth", "Depth", K_LDEPTH, "percent"), kn("amod", "Amp Mod", K_AMOD, "percent")]},
        {"id": "outsec", "title": "OUT", "cols": 3, "controls": [
            kn("in", "In", K_IN, "db"), kn("mix", "Mix", K_MIX, "percent"), kn("out", "Out", K_OUT, "db")]},
    ]
    zeilen = [["delay1", "pitch1", "filter1", "mod"], ["delay2", "pitch2", "filter2", "route"], ["outsec"]]
    return graph("fx-werkbank", NAMEN, b.kn, b.kt), panel("fx-werkbank", "Patch Bench", zeilen, sektionen)


GERAETE = {"fx-werkbank": werkbank}


def main():
    for name, fn in GERAETE.items():
        g, p = fn()
        schreibe(HIER / "demos" / f"{name}.json", g)
        schreibe(HIER / "paneele" / f"{name}.json", p)
        print(f"wrote {name}: {len(g['knoten'])} nodes, {len(g['kanten'])} edges")


if __name__ == "__main__":
    main()
