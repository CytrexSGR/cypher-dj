#!/usr/bin/env python3
"""Builds the Filter Voices device `fx-filterstimmen` (four delay voices, each with its own filter, level and fixed pan position, plus a
global frequency offset, Q scale, delay scale, width and a feedback delay in front of the voices) out of existing Baukasten blocks,
with its front panel.

Run after changing the tables:  python3 build_filterstimmen.py   (writes demos/ and paneele/, deterministic).

Signal flow, left to right:

    in -> mono sum -> input gain -> feedback delay (the `delay` block, repeats = Feedback) -> 4 x [ delay -> filter -> level -> pan ] -> sum
       -> width (side swap and mid/side) -> wet * Mix + (stereo input * gain) * (1 - Mix) -> output gain -> limiter ceiling -> out

How the knobs reach the blocks that have no port for them (see also the header of build_channel_strip.py):
* A knob is a `regler` node; the FIRST `regler` of a number is the one the panel reads (the physical range). More `regler` nodes with the same
  number map the same knob position onto another range for the block that needs it. Q is a geometric knob from 0.7 to 25; the filter
  wants its damping k = 1/Q, which is the same position on the geometric range 1.4286 .. 0.04 (a `regler` may run downwards).
* The voice delay is the `delay` block (the `leitung` block stops at 2 s, a voice goes to 2.4 s). The block mixes its own input back in
  (out = in + mix * wet), so the voice runs it at mix 1 with no feedback and subtracts the input again. The Delay scale knob multiplies all
  four times; the block holds at most 4 s, so the scale range stops at 1.6 (2.4 s * 1.6 = 3.84 s).
* The filter is the `svf` block (two poles). Its outputs low, band and high pass are the corners of every type: with u = k * band (the band
  pass at unity peak gain) the all pass is x - 2u and the notch x - u. The type knob picks one of five in a `wahl`; one type for all four
  voices. The band pass is the one type scaled: peak gain Q^0.2 (1 at Q 1, +5.7 dB at Q 25), so a higher Q is a bit louder, as the rebuild
  document asks, and never as loud as the raw resonance. The low and high pass keep the raw resonant peak of the block.
* The block's Q ends at 25 (its resonance range). The rebuild document asks for up to 999; a ring that long needs a pole pair the block
  cannot make, so the knob stops at 25 (named in the device document under "What it does not do").
* The global Frequency offset is a factor 2^(semitones / 12) on every cutoff: the same knob position on a geometric range 0.25 .. 4.
  The global Q scale multiplies the damping the same way (a geometric range 2 .. 0.125, downwards) and the band pass gain with its 0.8 power.
* The feedback delay sits BEFORE the voices, so the repeats run through the voice filters (the acceptance test of the document). Its `delay`
  block takes Feedback as its mix too, so Feedback 0 means no repeat at all.
* Pan per voice is fixed in the graph (-0.8, 0.8, -0.3, 0.3, constant power through a `pan` block); the knob Pan is the global width.
* The last stage is a ceiling at +-4 (12 dB over full scale): a `limiter` block at 0 dBFS that sees the signal at a quarter of its level,
  with 0.5 ms look-ahead (23 samples of latency, reported to the host). Below the ceiling it leaves the signal untouched, above it keeps
  the peak under +-4 with every gain at its maximum (the node language has no feedback loop to tame a runaway by itself).
Where the rebuild document has no range the range is chosen, not measured (see docs/presets/devices/GERAET-fx-filterstimmen.md).
"""
import math
import pathlib

from build_channel_strip import Bau
from build_modulation import graph, knob, panel, schreibe, wahl_steuerung

HIER = pathlib.Path(__file__).parent

(K_MIX, K_DELAY, K_FOFF, K_QSC, K_PAN, K_FBT, K_FB, K_IN, K_OUT) = range(1, 10)
K_T = [10, 11, 12, 13]
K_F = [14, 15, 16, 17]
K_Q = [18, 19, 20, 21]
K_L = [22, 23, 24, 25]
K_TYP = 26
TYPEN = ["Band pass", "Low pass", "High pass", "All pass", "Notch"]

NAMEN = {K_MIX: "Mix", K_DELAY: "Delay scale", K_FOFF: "Frequency offset", K_QSC: "Q scale", K_PAN: "Pan", K_FBT: "Feedback time",
         K_FB: "Feedback", K_IN: "Input level", K_OUT: "Output level", K_TYP: "Filter type"}
for _i in range(4):
    NAMEN[K_T[_i]], NAMEN[K_F[_i]] = f"Time {_i + 1}", f"Frequency {_i + 1}"
    NAMEN[K_Q[_i]], NAMEN[K_L[_i]] = f"Q {_i + 1}", f"Level {_i + 1}"

# chosen ranges and start values (the rebuild document gives most of them as "not documented")
T_MAX_MS = 2400.0
T_START_MS = [250.0, 500.0, 750.0, 1000.0]
F_MIN, F_MAX = 20.0, 20000.0
F_START = [250.0, 500.0, 1000.0, 2000.0]
Q_MIN, Q_MAX, Q_START = 0.7, 25.0, 4.0
L_MIN_DB, L_MAX_DB, L_START_DB = -60.0, 12.0, -6.0
SCALE_MIN, SCALE_MAX = 0.1, 1.6          # Delay scale (the delay block holds 4 s)
FB_MAX, FB_START = 0.95, 0.25
FBT_MIN_MS, FBT_MAX_MS, FBT_START_MS = 10.0, 2400.0, 500.0
IO_MIN_DB, IO_MAX_DB = -24.0, 12.0
QSC_MIN, QSC_MAX = 0.5, 8.0
FOFF_ST = 24.0
PAN_VOICE = [-0.8, 0.8, -0.3, 0.3]
Q_GAIN_EXP = 0.2                          # band pass peak gain Q ** 0.2
SVF_K_SOFT, SVF_K_SHARP = math.sqrt(2.0), 0.04   # damping at reso 0 and 1 of the svf block


def pos_log(v, lo, hi):
    return round(math.log(v / lo) / math.log(hi / lo), 6)


def pos_lin(v, lo, hi):
    return round((v - lo) / (hi - lo), 6)


def db_lin(db):
    return 10 ** (db / 20)


def filterstimmen():
    g = Bau()

    def rechne(art, kid, a, b):
        """a `mul` or `add` node: `a` is a port, `b` a port (string) or a constant (number, the node's own value)"""
        if isinstance(b, (int, float)):
            g.knoten(kid, art, b=b)
        else:
            g.knoten(kid, art)
        g.kante(a, f"{kid}.a")
        if isinstance(b, str):
            g.kante(b, f"{kid}.b")
        return f"{kid}.aus"

    def mul(kid, a, b):
        return rechne("mul", kid, a, b)

    def add(kid, a, b):
        return rechne("add", kid, a, b)

    # ------------------------------------------------------------------------------------------------------ global knobs
    mix = g.regler(K_MIX, "mix", min=0, max=1)
    # delay scale: display = factor, one regler is enough (the factor multiplies the times directly)
    dsc = g.regler(K_DELAY, "dsc", min=SCALE_MIN, max=SCALE_MAX, log=1, mitte=1)
    g.anzeige(K_FOFF, "foff_st", min=-FOFF_ST, max=FOFF_ST, mitte=0)
    ffac = g.regler(K_FOFF, "foff_fac", min=2 ** (-FOFF_ST / 12), max=2 ** (FOFF_ST / 12), log=1, mitte=1)
    g.anzeige(K_QSC, "qsc_x", min=QSC_MIN, max=QSC_MAX, log=1, mitte=1)
    qdamp = g.regler(K_QSC, "qsc_k", min=1 / QSC_MIN, max=1 / QSC_MAX, log=1, mitte=1)                     # damping factor 1 / scale
    qgain = g.regler(K_QSC, "qsc_g", min=QSC_MIN ** -(1 - Q_GAIN_EXP), max=QSC_MAX ** -(1 - Q_GAIN_EXP), log=1, mitte=1)   # (1 / scale) ** 0.8
    pan = g.regler(K_PAN, "pan", min=-1, max=1)
    fbt = g.regler(K_FBT, "fbt", min=FBT_MIN_MS, max=FBT_MAX_MS, log=1, mitte=FBT_START_MS)
    fb = g.regler(K_FB, "fb", min=0, max=FB_MAX)
    g.anzeige(K_IN, "in_db", min=IO_MIN_DB, max=IO_MAX_DB, mitte=0)
    in_lin = g.regler(K_IN, "in_lin", min=db_lin(IO_MIN_DB), max=db_lin(IO_MAX_DB), log=1, mitte=1)
    g.anzeige(K_OUT, "out_db", min=IO_MIN_DB, max=IO_MAX_DB, mitte=0)
    out_lin = g.regler(K_OUT, "out_lin", min=db_lin(IO_MIN_DB), max=db_lin(IO_MAX_DB), log=1, mitte=1)
    typ = g.regler(K_TYP, "typ", min=0, max=len(TYPEN) - 1)

    # ------------------------------------------------------------------------------------------------------ input
    dry = {c: mul(f"dry_{c}", f"ein.{c}", in_lin) for c in "lr"}
    summe = add("m_sum", dry["l"], dry["r"])
    mono = mul("m_half", summe, 0.5)
    # feedback delay in front of the voices: out = input + Feedback * repeats (Feedback is its mix as well, so 0 is no repeat)
    g.knoten("fbd", "delay", max=FBT_MAX_MS, daempf=0, glatt=60, pingpong=0)
    g.kante(mono, "fbd.x")
    g.kante(fbt, "fbd.zeit")
    g.kante(fb, "fbd.fb")
    g.kante(fb, "fbd.mix")
    quelle = "fbd.l"
    minus = mul("q_neg", quelle, -1)

    # ------------------------------------------------------------------------------------------------------ voices
    bahn = {"l": [], "r": []}
    for i in range(4):
        n = i + 1
        # per voice knobs: the first regler of a number is the display range; no knob carries a start value, the panel does
        t = g.regler(K_T[i], f"t{n}", min=0, max=T_MAX_MS)
        f = g.regler(K_F[i], f"f{n}", min=F_MIN, max=F_MAX, log=1)
        g.anzeige(K_Q[i], f"q{n}_x", min=Q_MIN, max=Q_MAX, log=1)
        kq = g.regler(K_Q[i], f"q{n}_k", min=1 / Q_MIN, max=1 / Q_MAX, log=1)
        gq = g.regler(K_Q[i], f"q{n}_g", min=Q_MIN ** -(1 - Q_GAIN_EXP), max=Q_MAX ** -(1 - Q_GAIN_EXP), log=1)
        g.anzeige(K_L[i], f"l{n}_db", min=L_MIN_DB, max=L_MAX_DB)
        lv = g.regler(K_L[i], f"l{n}_lin", min=db_lin(L_MIN_DB), max=db_lin(L_MAX_DB), log=1)
        # delay: pure wet = block output minus its input
        g.knoten(f"vd{n}", "delay", max=4000, mix=1, fb=0, daempf=0, glatt=60, pingpong=0)
        g.kante(quelle, f"vd{n}.x")
        g.kante(mul(f"vt{n}", t, dsc), f"vd{n}.zeit")
        nass = add(f"vw{n}", f"vd{n}.l", minus)
        # filter
        g.knoten(f"vf{n}", "svf", pole=2)
        g.kante(nass, f"vf{n}.x")
        g.kante(mul(f"vc{n}", f, ffac), f"vf{n}.cutoff")
        kk = mul(f"vk{n}", kq, qdamp)
        reso = add(f"vr{n}", mul(f"vr_m{n}", kk, -1 / (SVF_K_SOFT - SVF_K_SHARP)), SVF_K_SOFT / (SVF_K_SOFT - SVF_K_SHARP))
        g.kante(reso, f"vf{n}.reso")
        bp = mul(f"vbp{n}", f"vf{n}.bp", mul(f"vg{n}", gq, qgain))
        u = mul(f"vu{n}", f"vf{n}.bp", kk)
        ap = add(f"vap{n}", nass, mul(f"vap_u{n}", u, -2))
        kerbe = add(f"vno{n}", nass, mul(f"vno_u{n}", u, -1))
        g.knoten(f"vs{n}", "wahl", n=len(TYPEN), norm=0, blende=10)
        for j, q in enumerate([bp, f"vf{n}.tp", f"vf{n}.hp", ap, kerbe]):
            g.kante(q, f"vs{n}.e{j + 1}")
        g.kante(typ, f"vs{n}.wahl")
        pegel = mul(f"vl{n}", f"vs{n}.aus", lv)
        g.knoten(f"vp{n}", "pan", pan=PAN_VOICE[i], breite=1)
        g.kante(pegel, f"vp{n}.x")
        for c in "lr":
            bahn[c].append(f"vp{n}.{c}")

    # ------------------------------------------------------------------------------------------------------ sum and width
    sums = {}
    for c in "lr":
        g.knoten(f"sum_{c}", "add")
        for j, q in enumerate(bahn[c]):
            g.kante(q, f"sum_{c}." + "abcd"[j])
        sums[c] = f"sum_{c}.aus"
    # Pan knob (-1 swapped, 0 mono, +1 as is): the sign swaps the sides, the size is the mid/side width of a `pan` block
    s01 = add("w01", mul("w01_h", pan, 0.5), 0.5)
    g.knoten("w_vz", "wahl", n=2, e1=-1, e2=1, blende=20)
    g.kante(s01, "w_vz.wahl")
    betrag = mul("w_abs", pan, "w_vz.aus")
    for kid, (e1, e2) in (("w_sl", ("r", "l")), ("w_sr", ("l", "r"))):
        g.knoten(kid, "wahl", n=2, blende=20)
        g.kante(sums[e1], f"{kid}.e1")
        g.kante(sums[e2], f"{kid}.e2")
        g.kante(s01, f"{kid}.wahl")
    g.knoten("breite", "pan")
    g.kante("w_sl.aus", "breite.l")
    g.kante("w_sr.aus", "breite.r")
    g.kante(betrag, "breite.breite")

    # ------------------------------------------------------------------------------------------------------ mix, output, ceiling
    m_n = mul("mx_n", mix, -1)
    trocken = add("mx_d", m_n, 1)
    g.knoten("aus", "ausgang")
    g.knoten("decke", "limiter", decke=0, vorlauf=0.5, release=80)
    for c in "lr":
        d = mul(f"od_{c}", dry[c], trocken)
        w = mul(f"ow_{c}", f"breite.{c}", mix)
        summe_c = add(f"o_{c}", d, w)
        laut = mul(f"og_{c}", summe_c, out_lin)
        # the ceiling: a limiter at 0 dBFS sees the signal at a quarter of its level, so the output stays inside +-4
        g.kante(mul(f"dk_{c}", laut, 0.25), f"decke.{c}")
        g.kante(mul(f"dv_{c}", f"decke.{c}", 4.0), f"aus.{c}")
    return g


def panel_filterstimmen():
    def stimme(i):
        n = i + 1
        return {"id": f"v{n}", "title": f"VOICE {n}", "cols": 2, "controls": [
            knob(f"t{n}", "Time", K_T[i], "ms", default=pos_lin(T_START_MS[i], 0, T_MAX_MS)),
            knob(f"f{n}", "Freq", K_F[i], "hz", default=pos_log(F_START[i], F_MIN, F_MAX)),
            knob(f"q{n}", "Q", K_Q[i], "raw", einheitlos=True, default=pos_log(Q_START, Q_MIN, Q_MAX)),
            knob(f"l{n}", "Level", K_L[i], "db", default=pos_lin(L_START_DB, L_MIN_DB, L_MAX_DB))]}
    sek = [stimme(i) for i in range(4)] + [
        {"id": "global", "title": "ALL VOICES", "cols": 2, "controls": [
            wahl_steuerung("typ", "Filter type", K_TYP, TYPEN, default=0, span=2),
            knob("dsc", "Delay x", K_DELAY, "raw", unit="x"), knob("foff", "Freq offset", K_FOFF, "raw", unit="st"),
            knob("qsc", "Q x", K_QSC, "raw", unit="x"), knob("pan", "Pan", K_PAN, "raw", einheitlos=True, default=1)]},
        {"id": "feedback", "title": "FEEDBACK", "cols": 2, "controls": [
            knob("fbt", "Time", K_FBT, "ms"), knob("fb", "Amount", K_FB, "percent", default=pos_lin(FB_START, 0, FB_MAX))]},
        {"id": "outsec", "title": "OUT", "cols": 3, "controls": [
            knob("in", "Input", K_IN, "db"), knob("out", "Output", K_OUT, "db"), knob("mix", "Mix", K_MIX, "percent")]},
    ]
    return panel("fx-filterstimmen", "Filter Voices", [["v1", "v2", "v3", "v4"], ["global", "feedback", "outsec"]], sek)


def main():
    g = filterstimmen()
    gr = graph("fx-filterstimmen", NAMEN, g.kn, g.ka)
    p = panel_filterstimmen()
    schreibe(HIER / "demos" / "fx-filterstimmen.json", gr)
    schreibe(HIER / "paneele" / "fx-filterstimmen.json", p)
    print(f"wrote fx-filterstimmen: {len(gr['knoten'])} nodes, {len(gr['kanten'])} edges, {len(NAMEN)} knobs")


if __name__ == "__main__":
    main()
