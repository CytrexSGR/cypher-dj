#!/usr/bin/env python3
"""Builds the guitar amplifier `fx-amp` from existing blocks, with its front panel.

Signal path, stereo throughout:

    in -> preamp: `dreiband` with only its middle band (LR4 high-pass at Tight, low-pass at 10 kHz), x + 0.04 x^2 in front (asymmetry), hard clip, 4x
       -> tone: low shelf, middle bell, high shelf (`eq`)
       -> second stage: `dreiband` again (hard clip), 4x
       -> power stage: soft `saett`; Sag lowers its output with the level (`folger`, attack 12 ms, release 220 ms)
       -> cabinet: high-pass, body resonance, presence, 48 dB/oct low-pass (`eq`), or nothing
       -> room: two early taps and two crossed delay lines on the low-passed mono sum, added to the dry amp
       -> 20 Hz high-pass -> Output -> soft ceiling -> DC removal behind it -> hard clamp at -1.03 dBFS

Nine knobs: Gain, Tight, Bass, Middle, Treble, Sag, Cabinet, Room, Output. Gain drives both stages and takes their level back (`PEGEL`), so
the loudness stays about equal while it turns. The latency is the two oversampled stages (80 samples).

Run after changing the tables:  python3 build_amp.py   (writes demos/ and paneele/, deterministic).
"""
from build_modulation import graph, knob, main_aus, panel, regler, wahl_steuerung

NAME = "fx-amp"
NAMEN = {1: "Gain", 2: "Tight", 3: "Bass", 4: "Middle", 5: "Treble", 6: "Sag", 7: "Cabinet", 8: "Room", 9: "Output"}
KABINETTE = ["Off", "Small", "Big"]

ST_JE_DB = 1.9931568569324174          # semitones of `transponiere` per dB of gain
PEGEL = (4.4, -10.05, -14.7)           # level make-up in dB at Gain 0, 0.5, 1 (measured offline on the golem guitar presets)
PEGEL_BAUCH = -12.0                     # and Gain * (1 - Gain) times this on top: the drive rises faster than a straight line
KAB_DB = (1.5, -0.5, 0.0)              # make-up per cabinet Off, Small, Big
KRUMM = 0.04                           # share of x^2 in front of the preamp: the two half waves differ
DECKE = 0.80                           # soft ceiling of the output (-1.9 dBFS); removing the offset behind it may lift one half wave again
DC_HZ = 10                             # low-pass (12 dB/oct, Q 0.5, no overshoot) that finds the offset the ceiling leaves
KLEMME = 0.888                         # hard clamp behind that: nothing leaves above -1.03 dBFS
# cabinet per selector position (the Off column only feeds an unheard filter, it repeats Big)
KAB = {"f1": (75, 150, 75), "f2": (105, 170, 105), "g2": (5.0, 4.0, 5.0), "f3": (2700, 3100, 2700), "g3": (5.0, 7.0, 5.0),
       "f4": (5000, 4400, 5000)}


def baue():
    kn = [{"id": "ein", "art": "eingang"},
          regler(1, "gain", min=0, max=1), regler(1, "an1", min=0, max=36, mitte=17), regler(1, "an2", min=0, max=24, mitte=9),
          regler(1, "trim", min=2, max=15, mitte=6), regler(1, "pegel", min=PEGEL[0], max=PEGEL[2], mitte=PEGEL[1]),
          regler(2, "tight", min=30, max=600, log=1, mitte=130),
          regler(3, "bass", min=-12, max=12), regler(4, "mitten", min=-12, max=12), regler(5, "hoehen", min=-12, max=12),
          regler(6, "sag", min=0, max=1), regler(7, "kab", min=0, max=1), regler(8, "raum", min=0, max=1),
          regler(9, "aus_db", min=-24, max=12, mitte=0)]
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

    def gewinn(kid, db):
        """the linear gain of a dB value"""
        return neu(kid, "transponiere", {"hz": 1, "st": mul(f"{kid}st", db, ST_JE_DB)})

    def stufe(kid, l, r, eingang, charakter, an, kante1, kante2):
        """one oversampled clipping stage: only the middle band of `dreiband` sounds"""
        neu(kid, "dreiband", {"l": l, "r": r, "eingang": eingang, "charakter": charakter, "kante1": kante1, "kante2": kante2,
                              "an1": 0, "an2": an, "an3": 0, "solo": 2, "mix": 1}, os=4, angleich=0, rueck=1)
        return f"{kid}.l", f"{kid}.r"

    # asymmetry: x + KRUMM * x^2 into a symmetric clipper (a tube curve keeps a small residue in silence, this is exactly zero); the
    # high-pass of the stage takes the DC of the square away
    schief = [add(f"v{s}", f"ein.{s}", mul(f"qk{s}", mul(f"q{s}", f"ein.{s}", f"ein.{s}"), KRUMM)) for s in "lr"]
    l, r = stufe("vor", *schief, "trim.aus", 1.0, "an1.aus", "tight.aus", 10000)
    neu("klang", "eq", {"l": l, "r": r, "f1": 160, "g1": "bass.aus", "q1": 0.7, "f2": 650, "g2": "mitten.aus", "q2": 0.6,
                        "f3": 1900, "g3": "hoehen.aus", "q3": 0.7}, t1=2, t2=1, t3=3)
    l, r = stufe("zwei", "klang.l", "klang.r", 0, 1.0, "an2.aus", 45, 6000)

    # ---------------------------------------------------------------- power stage and sag
    mono = mul("mono", add("summe", l, r), 0.5)
    huelle = neu("huelle", "folger", {"x": mono}, an=12, ab=220)
    weich = gewinn("weich", mul("sagdb", mul("sagh", huelle, "sag.aus"), -7.0))
    end = {}
    for s, q in (("l", l), ("r", r)):
        end[s] = mul(f"sg{s}", neu(f"end{s}", "saett", {"x": mul(f"pv{s}", q, 0.8)}), weich)

    # ---------------------------------------------------------------- cabinet
    def nach_kab(name):
        return neu(f"k{name}", "wahl", {"wahl": "kab.aus", **{f"e{i + 1}": w for i, w in enumerate(KAB[name])}}, n=3, blende=30)

    neu("box", "eq", {"l": end["l"], "r": end["r"], "f1": nach_kab("f1"), "q1": 0.8, "f2": nach_kab("f2"), "g2": nach_kab("g2"), "q2": 1.3,
                      "f3": nach_kab("f3"), "g3": nach_kab("g3"), "q3": 0.9, "f4": nach_kab("f4"), "q4": 0.8}, t1=5, t2=1, t3=1, t4=6, s4=3)
    kab = {}
    for s in "lr":
        kab[s] = neu(f"kw{s}", "wahl", {"wahl": "kab.aus", "e1": mul(f"ko{s}", end[s], round(10 ** (KAB_DB[0] / 20), 4)),
                                        "e2": mul(f"ks{s}", f"box.{s}", round(10 ** (KAB_DB[1] / 20), 4)),
                                        "e3": mul(f"kg{s}", f"box.{s}", round(10 ** (KAB_DB[2] / 20), 4))}, n=3, blende=30)

    # ---------------------------------------------------------------- room
    neu("rlp", "svf", {"x": mul("rmono", add("rsum", kab["l"], kab["r"]), 0.5)}, cutoff=3500, reso=0.0)
    neu("e1", "leitung", {"x": "rlp.tp"}, zeit=7.3, max=10)
    neu("e2", "leitung", {"x": "rlp.tp"}, zeit=11.9, max=14)
    # two lines feeding each other: the cycle runs through `leitung.x`, which is a delayed edge
    neu("ra", "leitung", {"x": add("rain", "rlp.tp", "rfa.aus")}, zeit=23.1, max=26)
    neu("rb", "leitung", {"x": mul("rbin", "ra.aus", 0.45)}, zeit=31.7, max=34)
    mul("rfa", "rb.aus", 0.45)
    menge = mul("menge", "raum.aus", 0.45)
    nass = {"l": add("nl", "e1.aus", "ra.aus"), "r": add("nr", "e2.aus", "rb.aus")}

    # ---------------------------------------------------------------- out
    bauch = mul("bauch", mul("gg", "gain.aus", add("ng", mul("mg", "gain.aus", -1), 1)), PEGEL_BAUCH)
    laut = gewinn("laut", add("ldb", "aus_db.aus", "pegel.aus", bauch))
    kn.append({"id": "aus", "art": "ausgang"})
    d = {}
    for s in "lr":
        neu(f"dc{s}", "svf", {"x": add(f"m{s}", kab[s], mul(f"rm{s}", nass[s], menge))}, cutoff=20, reso=0.0)
        decke = neu(f"d{s}", "saett", {"x": mul(f"dv{s}", mul(f"o{s}", f"dc{s}.hp", laut), round(1 / DECKE, 6))})
        d[s] = mul(f"dn{s}", decke, DECKE)
    # The ceiling takes more off the taller half wave of a lopsided signal and so leaves an offset. A slow low-pass finds it and it is
    # subtracted behind the ceiling; unlike a high-pass in the signal this barely tilts low notes. The clamp only catches what that lifts
    # above the limit. (An `eq` band and not `glatt`: a stage with `glatt` counts as a source of its own and could never sleep.)
    neu("off", "eq", {"l": d["l"], "r": d["r"], "f1": DC_HZ, "q1": 0.5}, t1=6)
    for s in "lr":
        neu(f"kl{s}", "klemme", {"x": add(f"f{s}", d[s], mul(f"om{s}", f"off.{s}", -1))}, os=1, pegel_ein=1, knie=KLEMME, gain=1, mix=0)
        k(f"kl{s}.roh", f"aus.{s}")

    p = panel(NAME, "Amp", [["pre", "tone"], ["power", "outsec"]], [
        {"id": "pre", "title": "PREAMP", "cols": 2, "schema": "fx-amp.pre", "controls": [
            knob("gain", "Gain", 1, "percent", default=0.4),
            knob("tight", "Tight", 2, "hz", default=0.4)]},
        {"id": "tone", "title": "TONE", "cols": 3, "schema": "fx-amp.tone", "controls": [
            knob("bass", "Bass", 3, "raw", unit="dB"),
            knob("middle", "Middle", 4, "raw", unit="dB"),
            knob("treble", "Treble", 5, "raw", unit="dB")]},
        {"id": "power", "title": "POWER + CAB", "cols": 3, "schema": "fx-amp.power", "controls": [
            knob("sag", "Sag", 6, "percent", default=0.3),
            wahl_steuerung("cabinet", "Cabinet", 7, KABINETTE, default=2, span=2)]},
        {"id": "outsec", "title": "OUT", "cols": 2, "schema": "fx-amp.outsec", "controls": [
            knob("room", "Room", 8, "percent", default=0.2),
            knob("output", "Output", 9, "raw", unit="dB")]},
    ])
    # no knob carries a `vorgabe`: an effect graph keeps the 0.5 fill of an insert stage and the panel pushes the start values when it loads
    return graph(NAME, NAMEN, kn, kt), p


def main():
    main_aus({NAME: baue})


if __name__ == "__main__":
    main()
