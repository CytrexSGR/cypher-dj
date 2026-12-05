#!/usr/bin/env python3
"""Builds the Cypher device `fx-rueck-pitch` (title "Reverse Shards"): two reverse delay voices, each followed by its own pitch shifter and
a feedback path that closes behind the shifter, summed through a balance control into an open FDN reverb, then the global dry/wet mix.

Run after changing the tables:  python3 build_rueck_pitch.py   (writes demos/ and paneele/, deterministic).

Signal flow (one stereo path, the loops are per voice and per side):
    in -> In gain -> dry
                  -> (+ feedback return) -> `rueckwaerts` (mix 1, fb 0) -> `tonhoehe` -> x Feedback -> 1 ms `leitung` -> back to the sum
    voice A, voice B -> balance (A gain, B gain) -> `fdn` (its own mix is Reverb Mix) -> wet
    out = limiter((dry * (1 - Mix) + wet * Mix)) * Out gain
The feedback is taken behind the shifter, so every repeat is shifted again (the cascade). The pitch shifter adds half its window (25 ms) to the
loop time, the `leitung` one more millisecond; both are creative delay. `Programm::latenz` is 23 samples: the look-ahead of the limiter.
Choices that are not measured (the source gives no range): feedback 0..0.95, reverse time 20 ms..4 s (the block's shortest segment), Out gain
and In gain -60..+12 dB, pitch +-2400 cent.  The reverb's decay stops at 60 s (the `fdn` block clamps there).
"""
import math
import pathlib

from build_modulation import graph, knob, panel, regler, schreibe, wahl_steuerung

HIER = pathlib.Path(__file__).parent
DB_ZU_ST = 1.9931535      # semitones per dB: 12 * log2(10) / 20, so `transponiere` (hz 1) is a gain of 10^(dB/20)

# knob numbers (13 knobs)
K_IN, K_OUT, K_MIX, K_BALANCE, K_PITCH_A, K_PITCH_B, K_DELAY_A, K_DELAY_B, K_FB_A, K_FB_B, K_REVMIX, K_DECAY, K_OKTAVE = range(1, 14)

NAMEN = {K_IN: "In", K_OUT: "Out", K_MIX: "Mix", K_BALANCE: "Balance", K_PITCH_A: "Pitch A", K_PITCH_B: "Pitch B",
         K_DELAY_A: "Delay A", K_DELAY_B: "Delay B", K_FB_A: "Feedback A", K_FB_B: "Feedback B", K_REVMIX: "Reverb Mix",
         K_DECAY: "Decay", K_OKTAVE: "Octave up"}

# the knob mappings: (min, max, log, mitte); mitte is the value at knob position 0.5 (the position the graph starts at)
BEREICH = {
    K_IN: (-60, 12, 0, 0), K_OUT: (-60, 12, 0, 0), K_MIX: (0, 1, 0, None), K_BALANCE: (-1, 1, 0, None),
    K_PITCH_A: (-2400, 2400, 0, 0), K_PITCH_B: (-2400, 2400, 0, 0),
    K_DELAY_A: (20, 4000, 1, 500), K_DELAY_B: (20, 4000, 1, 750),
    K_FB_A: (0, 0.95, 0, 0.4), K_FB_B: (0, 0.95, 0, 0.3),
    K_REVMIX: (0, 1, 0, 0.3), K_DECAY: (0.2, 60, 1, 3), K_OKTAVE: (0, 12, 0, 0.012),
}

# where the panel starts the knobs (physical values); the graph itself keeps the 0.5 fill
START = {K_IN: 0, K_OUT: 0, K_MIX: 0.5, K_BALANCE: 0, K_PITCH_A: 700, K_PITCH_B: -1200, K_DELAY_A: 700, K_DELAY_B: 1100,
         K_FB_A: 0.55, K_FB_B: 0.3, K_REVMIX: 0.3, K_DECAY: 3, K_OKTAVE: 0}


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


class Bau:
    def __init__(self):
        self.kn, self.kt = [], []

    def n(self, kid, art, **w):
        self.kn.append({"id": kid, "art": art, **w})
        return kid

    def e(self, von, nach):
        self.kt.append({"von": von, "nach": nach})

    def mul(self, kid, a, b):
        self.n(kid, "mul")
        self.e(a, f"{kid}.a")
        self.e(b, f"{kid}.b")
        return f"{kid}.aus"

    def add(self, kid, *quellen, **w):
        self.n(kid, "add", **w)
        for q, p in zip(quellen, "abcd"):
            self.e(q, f"{kid}.{p}")
        return f"{kid}.aus"

    def db_gain(self, kid, db_quelle):
        """linear gain of a dB value"""
        st = self.n(f"{kid}_st", "mul", b=DB_ZU_ST)
        self.e(db_quelle, f"{st}.a")
        self.n(kid, "transponiere", hz=1)
        self.e(f"{st}.aus", f"{kid}.st")
        return f"{kid}.aus"


def rueck_pitch():
    b = Bau()
    b.n("ein", "eingang")
    b.n("aus", "ausgang")
    for nr, kid in [(K_IN, "k_in"), (K_OUT, "k_out"), (K_MIX, "k_mix"), (K_BALANCE, "k_bal"), (K_PITCH_A, "k_pa"), (K_PITCH_B, "k_pb"),
                    (K_DELAY_A, "k_da"), (K_DELAY_B, "k_db"), (K_FB_A, "k_fa"), (K_FB_B, "k_fb"), (K_REVMIX, "k_rm"),
                    (K_DECAY, "k_dc"), (K_OKTAVE, "k_ok")]:
        b.kn.append(feld(nr, kid))
    # Balance -1..+1: linear crossfade, voice A gain (1 - Balance) / 2, voice B gain (1 + Balance) / 2 (half each at the centre)
    ma = b.n("bal_a", "mul", b=-0.5)
    b.e("k_bal.aus", f"{ma}.a")
    g_a = b.add("g_a", f"{ma}.aus", b=0.5)
    mb = b.n("bal_b", "mul", b=0.5)
    b.e("k_bal.aus", f"{mb}.a")
    g_b = b.add("g_b", f"{mb}.aus", b=0.5)

    gin = b.db_gain("gin", "k_in.aus")
    gout = b.db_gain("gout", "k_out.aus")
    # dry = input times In gain; the Out gain comes after the mix
    dry = {s: b.mul(f"dry{s}", f"ein.{s}", gin) for s in "lr"}
    oktave_st = "k_ok.aus"

    wet = {}
    for v, (kp, kd, kf) in {"a": ("k_pa", "k_da", "k_fa"), "b": ("k_pb", "k_db", "k_fb")}.items():
        mu = b.n(f"stc{v}", "mul", b=0.01)               # cent -> semitones
        b.e(f"{kp}.aus", f"{mu}.a")
        st = b.add(f"st{v}", f"{mu}.aus", oktave_st)
        b.n(f"rev{v}", "rueckwaerts", fb=0, mix=1, max=4000)
        b.e(f"{kd}.aus", f"rev{v}.zeit")
        for s in "lr":
            summe = b.add(f"in{v}{s}", dry[s], f"lb{v}{s}.aus")
            b.e(summe, f"rev{v}.{s}")
            b.n(f"p{v}{s}", "tonhoehe", fenster=50, koepfe=2, deglitch=0)
            b.e(f"rev{v}.{s}", f"p{v}{s}.x")
            b.e(st, f"p{v}{s}.st")
            fbm = b.mul(f"fm{v}{s}", f"p{v}{s}.aus", f"{kf}.aus")
            b.n(f"lb{v}{s}", "leitung", zeit=1, max=4)
            b.e(fbm, f"lb{v}{s}.x")
    for s in "lr":
        wet[s] = b.add(f"w{s}", b.mul(f"wa{s}", f"pa{s}.aus", g_a), b.mul(f"wb{s}", f"pb{s}.aus", g_b))
    b.n("hall", "fdn", pre=0, mod=0.3)
    b.e("k_rm.aus", "hall.mix")
    b.e("k_dc.aus", "hall.decay")
    for s in "lr":
        b.e(wet[s], f"hall.{s}")
    # global dry/wet mix, then a limiter at 0 dBFS, then the Out gain: the loop and the long reverb can never run away, and Out above 0 dB
    # boosts from that ceiling (at most +12 dB, so the output stays inside +-4). The limiter delays by its look-ahead, 0.5 ms.
    b.n("nmx", "mul", b=-1)
    b.e("k_mix.aus", "nmx.a")
    b.n("imx", "add", b=1)
    b.e("nmx.aus", "imx.a")
    b.n("lim", "limiter", decke=0, vorlauf=0.5, release=60)
    for s in "lr":
        d = b.mul(f"dm{s}", dry[s], "imx.aus")
        w = b.mul(f"wm{s}", f"hall.{s}", "k_mix.aus")
        b.e(b.add(f"mx{s}", d, w), f"lim.{s}")
        b.e(b.mul(f"og{s}", f"lim.{s}", gout), f"aus.{s}")

    def kn(cid, label, nr, fmt, **w):
        return knob(cid, label, nr, fmt, **{"default": knopf_von(nr, START[nr]), **w})

    cent = dict(unit="cent")
    p = panel("fx-rueck-pitch", "Reverse Shards", [["voice_a", "voice_b", "balsec"], ["hall", "outsec"]], [
        {"id": "voice_a", "title": "VOICE A", "cols": 1, "controls": [
            kn("pitch_a", "Pitch", K_PITCH_A, "raw", **cent), kn("delay_a", "Delay", K_DELAY_A, "ms"),
            kn("feedback_a", "Feedback", K_FB_A, "percent")]},
        {"id": "voice_b", "title": "VOICE B", "cols": 1, "controls": [
            kn("pitch_b", "Pitch", K_PITCH_B, "raw", **cent), kn("delay_b", "Delay", K_DELAY_B, "ms"),
            kn("feedback_b", "Feedback", K_FB_B, "percent")]},
        {"id": "balsec", "title": "VOICES", "cols": 1, "controls": [
            kn("balance", "Balance", K_BALANCE, "raw", einheitlos=True),
            wahl_steuerung("oktave", "Octave up", K_OKTAVE, ["Off", "On"], default=0)]},
        {"id": "hall", "title": "REVERB", "cols": 2, "controls": [
            kn("revmix", "Reverb", K_REVMIX, "percent"), kn("decay", "Decay", K_DECAY, "raw", unit="s")]},
        {"id": "outsec", "title": "OUT", "cols": 3, "controls": [
            kn("in", "In", K_IN, "db"), kn("mix", "Mix", K_MIX, "percent"), kn("out", "Out", K_OUT, "db")]},
    ])
    return graph("fx-rueck-pitch", NAMEN, b.kn, b.kt), p


GERAETE = {"fx-rueck-pitch": rueck_pitch}


def main():
    for name, fn in GERAETE.items():
        g, p = fn()
        schreibe(HIER / "demos" / f"{name}.json", g)
        schreibe(HIER / "paneele" / f"{name}.json", p)
        print(f"wrote {name}: {len(g['knoten'])} nodes, {len(g['kanten'])} edges")


if __name__ == "__main__":
    main()
