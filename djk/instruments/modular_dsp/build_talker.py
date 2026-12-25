#!/usr/bin/env python3
"""Builds the Talker device `fx-talker` from existing blocks, with its front panel.

A filter that speaks. Two vowels, From and To, and one way between them (`pos`, 0 = From, 1 = To). The mouth is three parallel band
passes (`svf`) per side, one per formant; their frequencies move on the direct way between the two vowels (equal semitone steps), not
along the alphabet. Formant table: the Csound table, voice "tenor" (see src/formant.rs), levels softened so the closed vowels stay loud.

Three things drive the way, and they add up:
    pos  = Move + (1 - Move) * push                    Move is the hand: where the mouth rests
    push = beat + level - beat * level                 beat and level push it on towards To, never past it
    beat = 0 (Rate Off) or 0..1 from one `lfo` locked to the host beat, in the shape of Shape
    level = tanh(6 * Follow * envelope of the input)   the envelope falls with Release

Mode Envelope is the plain envelope filter: the same `pos` opens a 12 dB low pass from 90 Hz over six octaves; From and To do nothing.

In Talk mode the low end of the input (12 dB low pass at 150 Hz, mono) goes round the mouth, so a bass or a kick keeps its weight
(knob Low), and what is above 6 kHz can go round it too (knob Air), so hats keep their top.
Mix 0 passes the input bit for bit.

Run after changing the tables:  python3 build_talker.py   (writes demos/ and paneele/, deterministic).
"""
import math

from build_modulation import graph, knob, main_aus, panel, regler, wahl_steuerung

NAME = "fx-talker"
NAMEN = {1: "From", 2: "To", 3: "Move", 4: "Rate", 5: "Follow", 6: "Sharp", 7: "Size", 8: "Mix", 9: "Drive", 10: "Mode", 11: "Shape",
         12: "Release", 13: "Low", 14: "Air", 15: "Output"}

VOKALE = ["A", "E", "I", "O", "U"]
# (Hz, dB) of the formants F1..F3 of a e i o u, tenor
TAFEL = [[(650, 0), (1080, -6), (2650, -7)],
         [(400, 0), (1700, -14), (2600, -12)],
         [(290, 0), (1870, -15), (2800, -18)],
         [(400, 0), (800, -10), (2600, -12)],
         [(350, 0), (600, -20), (2700, -17)]]
PEGEL_ANTEIL = 0.6                      # share of the table's formant level differences that is kept
VOKAL_DB = [0.0, 0.0, 0.5, 0.5, 1.5]    # make up per vowel, dB
K_GRUND = [0.40, 0.30, 0.26]            # 1/Q of each formant at Sharp 0; every third of Sharp halves it
GEWINN = 2.55                           # make up of the mouth
SCHARF_DB = 7.0                         # make up at full Sharp (narrow bands catch less)

RATEN = ["Off", "1/16", "1/8", "3/16", "1/4", "1/2", "1 bar", "2 bars"]
RATE_BEATS = [1, 0.25, 0.5, 0.75, 1, 2, 4, 8]
FORMEN = ["Smooth", "Up", "Down", "Step", "Random"]
LFO_FORM = [0, 2, 2, 3, 4]
LFO_PHASE = [0.75, 0, 0, 0.5, 0]        # Smooth and Step rest on From on the beat
LFO_SPIEGEL = [0, 0, 1, 0, 0]

ST_JE_DB = 12 / (20 * math.log10(2))    # semitones of `transponiere` per dB of gain


def baue():
    kn = [{"id": "ein", "art": "eingang"},
          regler(1, "von", min=0, max=1), regler(2, "zu", min=0, max=1),
          regler(3, "hand", min=0, max=1), regler(4, "rate", min=0, max=1),
          regler(5, "folge", min=0, max=1), regler(6, "scharf", min=0, max=1),
          regler(7, "groesse", min=-12, max=12), regler(8, "mix", min=0, max=1),
          regler(9, "drive", min=0, max=24), regler(10, "modus", min=0, max=1),
          regler(11, "form", min=0, max=1), regler(12, "ab", min=30, max=600, log=1, mitte=140),
          regler(13, "tief", min=0, max=1), regler(14, "luft", min=0, max=1), regler(15, "aus_db", min=-12, max=12)]
    kt = []

    def k(von, nach):
        kt.append({"von": von, "nach": nach})

    def neu(kid, art, ein=None, **w):
        """one node; `ein` = {port: 'id.port' or number}"""
        n = {"id": kid, "art": art, **w}
        for port, q in (ein or {}).items():
            if isinstance(q, str):
                k(q, f"{kid}.{port}")
            else:
                n[port] = q
        kn.append(n)
        return f"{kid}.aus"

    def mul(kid, a, b):
        return neu(kid, "mul", {"a": a, "b": b})

    def add(kid, *teile):
        return neu(kid, "add", dict(zip("abcd", teile)))

    def tabelle(kid, wahl, werte, blende=30):
        return neu(kid, "wahl", {"wahl": wahl, **{f"e{i + 1}": w for i, w in enumerate(werte)}}, n=len(werte), blende=blende)

    def auf_dem_weg(kid, werte):
        """the value between the From entry and the To entry of `werte`, at `pos`"""
        a, b = tabelle(f"{kid}a", "von.aus", werte), tabelle(f"{kid}b", "zu.aus", werte)
        d = add(f"{kid}d", b, mul(f"{kid}n", a, -1))
        return add(f"{kid}p", a, mul(f"{kid}m", d, "pos.aus"))

    # ---------------------------------------------------------------- the way: hand, beat, level
    mono = mul("mono", add("summe", "ein.l", "ein.r"), 0.5)
    takt = tabelle("takt", "rate.aus", RATE_BEATS, blende=1)
    an = tabelle("an", "rate.aus", [0] + [1] * 7, blende=5)
    lform = tabelle("lform", "form.aus", LFO_FORM, blende=1)
    lphase = tabelle("lphase", "form.aus", LFO_PHASE, blende=1)
    lspiegel = tabelle("lspiegel", "form.aus", LFO_SPIEGEL, blende=1)
    lfo = neu("lfo", "lfo", {"takt": takt, "form": lform, "phase": lphase, "spiegel": lspiegel})
    beat = mul("beat", add("halb", mul("lh", lfo, 0.5), 0.5), an)
    huelle = neu("huelle", "folger", {"x": mono, "ab": "ab.aus"}, an=4)
    pegel = neu("pegel", "saett", {"x": mul("emp", huelle, mul("f6", "folge.aus", 6))})
    beide = mul("beide", beat, pegel)
    schub = add("schub", beat, pegel, mul("nbeide", beide, -1))
    hs = mul("hs", "hand.aus", schub)
    roh = add("roh", "hand.aus", schub, mul("nhs", hs, -1))
    neu("pos", "glatt", {"x": roh}, zeit=0.006)

    # ---------------------------------------------------------------- drive, with its level taken back
    dcomp = neu("dcomp", "transponiere", {"hz": 1, "st": mul("dst", "drive.aus", -0.5 * ST_JE_DB)})
    getrieben = {s: mul(f"d{s}", neu(f"s{s}", "saett", {"x": f"ein.{s}", "antrieb": "drive.aus"}), dcomp) for s in "lr"}

    # ---------------------------------------------------------------- the mouth
    qst = mul("qst", "scharf.aus", -36)
    baender = {"l": [], "r": []}
    for i in range(3):
        f = i + 1
        st = auf_dem_weg(f"f{f}", [round(12 * math.log2(v[i][0] / 100), 3) for v in TAFEL])
        hz = neu(f"hz{f}", "transponiere", {"hz": 100, "st": add(f"st{f}", st, "groesse.aus")})
        amp = auf_dem_weg(f"a{f}", [round(10 ** (PEGEL_ANTEIL * v[i][1] / 20), 4) for v in TAFEL])
        kk = neu(f"k{f}", "transponiere", {"hz": K_GRUND[i], "st": qst})
        reso = add(f"r{f}", mul(f"rn{f}", kk, -0.72769), 1.02912)
        # the middle formant is turned over: parallel band passes of one sign cancel between their peaks
        g = mul(f"g{f}", mul(f"ak{f}", amp, kk), -1 if i == 1 else 1)
        for s in "lr":
            neu(f"b{f}{s}", "svf", {"x": getrieben[s], "cutoff": hz, "reso": reso})
            baender[s].append(mul(f"w{f}{s}", f"b{f}{s}.bp", g))
    vdb = auf_dem_weg("v", [round(10 ** (d / 20), 4) for d in VOKAL_DB])
    sdb = neu("sdb", "transponiere", {"hz": GEWINN, "st": mul("sst", "scharf.aus", SCHARF_DB * ST_JE_DB)})
    mach = mul("mach", vdb, sdb)
    neu("lp", "svf", {"x": mono}, cutoff=150, reso=0.0)
    unten = mul("unten", "lp.tp", "tief.aus")
    # Air: what is above 6 kHz goes round the mouth too (the vowels end near 3 kHz; hats keep their top)
    rede = {}
    for s in "lr":
        neu(f"hp{s}", "svf", {"x": f"ein.{s}"}, cutoff=6000, reso=0.0)
        # a soft ceiling at +3 dBFS over the mouth: a single tone sitting on a formant would otherwise come out 12 dB hot
        mund = neu(f"c{s}", "saett", {"x": mul(f"m{s}", add(f"sb{s}", *baender[s]), mul(f"mv{s}", mach, 0.7))})
        rede[s] = add(f"t{s}", mul(f"cz{s}", mund, 1.4286), unten, mul(f"luft{s}", f"hp{s}.hp", "luft.aus"))

    # ---------------------------------------------------------------- the plain envelope filter
    ecut = neu("ecut", "transponiere", {"hz": 90, "st": add("est", mul("e72", "pos.aus", 72), "groesse.aus")})
    ereso = add("ereso", mul("erm", "scharf.aus", 0.65), 0.25)
    egain = add("egain", mul("eg", "scharf.aus", -0.35), 1.0)
    env = {}
    for s in "lr":
        neu(f"e{s}", "svf", {"x": getrieben[s], "cutoff": ecut, "reso": ereso})
        env[s] = mul(f"ev{s}", f"e{s}.tp", egain)

    # ---------------------------------------------------------------- out
    laut = neu("laut", "transponiere", {"hz": 1, "st": mul("lst", "aus_db.aus", ST_JE_DB)})
    trocken = add("trocken", mul("nmx", "mix.aus", -1), 1.0)
    kn.append({"id": "aus", "art": "ausgang"})
    for s in "lr":
        art = neu(f"w{s}", "wahl", {"e1": rede[s], "e2": env[s], "wahl": "modus.aus"}, n=2, blende=20)
        nass = mul(f"n{s}", mul(f"o{s}", art, laut), "mix.aus")
        k(add(f"z{s}", mul(f"tr{s}", f"ein.{s}", trocken), nass), f"aus.{s}")

    nur_rede = {"ist": ["mode", [0]]}
    rede_text = "Mode Envelope has no mouth: From and To rest"
    p = panel(NAME, "Talker", [["mouth", "move"], ["tone", "outsec"]], [
        {"id": "mouth", "title": "MOUTH", "cols": 2, "schema": "fx-talker.mouth", "controls": [
            wahl_steuerung("from", "From", 1, VOKALE, default=4, span=2, wirkt=nur_rede, wirkt_text=rede_text),
            wahl_steuerung("to", "To", 2, VOKALE, default=0, span=2, wirkt=nur_rede, wirkt_text=rede_text),
            knob("sharp", "Sharp", 6, "percent"),
            knob("size", "Size", 7, "raw", unit="st")]},
        {"id": "move", "title": "MOVE", "cols": 3, "schema": "fx-talker.move", "controls": [
            knob("move", "Move", 3, "percent", default=0.0),
            knob("follow", "Follow", 5, "percent"),
            knob("release", "Release", 12, "ms"),
            wahl_steuerung("rate", "Rate", 4, RATEN, default=0, span=3),
            wahl_steuerung("shape", "Shape", 11, FORMEN, default=0, span=3, wirkt={"ist": ["rate", list(range(1, 8))]},
                           wirkt_text="Shape follows the beat: pick a Rate")]},
        {"id": "tone", "title": "TONE", "cols": 3, "schema": "fx-talker.tone", "controls": [
            wahl_steuerung("mode", "Mode", 10, ["Talk", "Envelope"], default=0, span=3),
            knob("drive", "Drive", 9, "raw", unit="dB", default=0.25),
            knob("low", "Low", 13, "percent", default=1.0, wirkt=nur_rede, wirkt_text="Mode Envelope keeps the lows by itself"),
            knob("air", "Air", 14, "percent", default=0.25, wirkt=nur_rede, wirkt_text="Mode Envelope has no air path")]},
        {"id": "outsec", "title": "OUT", "cols": 1, "schema": "fx-talker.outsec", "controls": [
            knob("mix", "Mix", 8, "percent", default=1.0),
            knob("output", "Output", 15, "raw", unit="dB")]},
    ])
    # no knob carries a `vorgabe`: an effect graph keeps the 0.5 fill of an insert stage and the panel pushes the start values when it loads
    return graph(NAME, NAMEN, kn, kt), p


def main():
    main_aus({NAME: baue})


if __name__ == "__main__":
    main()
