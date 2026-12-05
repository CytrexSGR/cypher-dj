#!/usr/bin/env python3
"""Builds the Cypher device `fx-diatonik-acht` (title "Diatonic Eight"): eight pitch voices that follow a key and a scale set by hand, each with its
own delay, level and pan, summed into a loop echo that does not shift again, then the global dry/wet mix and a limiter.

Run after changing the tables:  python3 build_diatonik_acht.py   (writes demos/ and paneele/, deterministic).

Signal flow (the stereo input is summed to mono; every voice is one `tonhoehe` shifter, so eight shifters run, not sixteen):
    in -> In gain -> dry (stereo)
                  -> mono -> `tonhoehe` (voice v: shift in semitones from the scale table, plus a little random cent) -> `leitung` (Delay v)
                     -> x Level v -> `pan` (Pan v) -> left and right voice sums
    wet = voice sum + Loop Feedback x loop `leitung` (Loop Delay), the loop's input is that same sum: the repeats are copies of the voice sum and are
          not shifted again (the shifters sit before the loop)
    out = limiter(dry x (1 - Mix) + wet x Mix) x Output gain
The steps (the Interval knobs, -14..+14 scale steps, rounded) are turned into semitones by a table, all in the graph and shared by the voices:
    Key and Source (pitch classes 0..11, rounded) give r = (Source - Key) mod 12, the source's place above the tonic. The scale (index 0..7 picks one of
    eight seven-note tables) gives the degree j of the source: j = the number of scale tones 1..6 at or below r (a source between two scale tones counts as the
    tone below). A voice at step d sits on the degree e = j + d, which is octave floor(e / 7) and degree e mod 7 of the scale, and moves the source by
    T(e) - T(j) semitones, T(e) = 12 floor(e / 7) + tone[e mod 7]. Step 0 is exactly 0 semitones, 7 steps are exactly one octave in every scale.
There is no pitch detection: the source's pitch class is a knob (Source). The rounding uses `krume` (a bit-depth quantiser) as a floor and round function:
round(x) = krume(x / 2^(b-1)) at b bits times 2^(b-1), so the whole table is knob arithmetic, no allocation, no extra node kind.
The shifter adds half its window (25 ms) to every voice; the dry path is not delayed. `Programm::latenz` is 23 samples: the look-ahead of the limiter.
Choices that are not measured (the source gives no range): Delay 0..2000 ms, Loop Delay 0..2000 ms, Loop Feedback 0..0.95, Pan -1..1, random pitch up to
+-40 cent, In and Out -60..+12 dB, Level -100..0 dB (the lowest position is an inaudible -100 dB, not a mute switch).
"""
import math
import pathlib

from build_modulation import graph, knob, panel, regler, schreibe, wahl_steuerung
from build_rueck_pitch import Bau

HIER = pathlib.Path(__file__).parent
STIMMEN = 8

# the eight scales (the Scale selector, index 0..7): the semitone offset of each of the seven degrees above the tonic
SKALEN = [
    ("Major", [0, 2, 4, 5, 7, 9, 11]), ("Natural Minor", [0, 2, 3, 5, 7, 8, 10]), ("Dorian", [0, 2, 3, 5, 7, 9, 10]),
    ("Phrygian", [0, 1, 3, 5, 7, 8, 10]), ("Lydian", [0, 2, 4, 6, 7, 9, 11]), ("Mixolydian", [0, 2, 4, 5, 7, 9, 10]),
    ("Harmonic Minor", [0, 2, 3, 5, 7, 8, 11]), ("Melodic Minor", [0, 2, 3, 5, 7, 9, 11]),
]
NOTEN = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]

# knob numbers: level v = v, pan v = 8 + v, delay v = 16 + v, interval v = 24 + v, then the globals
K_IN, K_OUT, K_MIX, K_LDELAY, K_LFB, K_RANDOM, K_KEY, K_SCALE, K_SOURCE = range(33, 42)


def k_level(v): return v
def k_pan(v): return 8 + v
def k_delay(v): return 16 + v
def k_int(v): return 24 + v


NAMEN = {K_IN: "Input", K_OUT: "Output", K_MIX: "Mix", K_LDELAY: "Loop Delay", K_LFB: "Loop Feedback", K_RANDOM: "Randomize",
         K_KEY: "Key", K_SCALE: "Scale", K_SOURCE: "Source"}
for _v in range(1, STIMMEN + 1):
    NAMEN[k_level(_v)] = f"Level {_v}"
    NAMEN[k_pan(_v)] = f"Pan {_v}"
    NAMEN[k_delay(_v)] = f"Delay {_v}"
    NAMEN[k_int(_v)] = f"Interval {_v}"

# the knob mappings: (min, max, log, mitte); mitte is the value at knob position 0.5 (the position the graph starts at)
BEREICH = {K_IN: (-60, 12, 0, 0), K_OUT: (-60, 12, 0, 0), K_MIX: (0, 1, 0, None), K_LDELAY: (0, 2000, 0, 500), K_LFB: (0, 0.95, 0, 0.3),
           K_RANDOM: (0, 1, 0, None), K_KEY: (0, 11, 0, None), K_SCALE: (0, 7, 0, None), K_SOURCE: (0, 11, 0, None)}
for _v in range(1, STIMMEN + 1):
    BEREICH[k_level(_v)] = (-100, 0, 0, -12)
    BEREICH[k_pan(_v)] = (-1, 1, 0, None)
    BEREICH[k_delay(_v)] = (0, 2000, 0, 250)
    BEREICH[k_int(_v)] = (-14, 14, 0, 0)

# where the panel starts the knobs (physical values): C major, source C, four voices on (third, fifth, octave, fourth below), four off but set
START = {K_IN: 0, K_OUT: 0, K_MIX: 0.6, K_LDELAY: 500, K_LFB: 0.25, K_RANDOM: 0.2, K_KEY: 0, K_SCALE: 0, K_SOURCE: 0}
for _v, (_lv, _pn, _dl, _iv) in enumerate([(-6, -0.7, 0, 2), (-6, 0.7, 60, 4), (-9, -0.35, 130, 7), (-9, 0.35, 190, -3),
                                           (-100, -0.9, 260, 1), (-100, 0.9, 320, 5), (-100, -0.5, 380, -5), (-100, 0.5, 440, 9)], 1):
    START[k_level(_v)], START[k_pan(_v)], START[k_delay(_v)], START[k_int(_v)] = _lv, _pn, _dl, _iv

DB_ZU_ST = 1.9931535      # semitones per dB: 12 * log2(10) / 20, so `transponiere` (hz 1) is a gain of 10^(dB/20)


def knopf_von(nr, wert):
    """Inverse of the regler mapping of knob `nr` (centre value at 0.5, each half linear)."""
    lo, hi, _log, mitte = BEREICH[nr]
    if mitte is None:
        mitte = (lo + hi) / 2
    if wert == mitte:
        return 0.5
    von, bis, off = (lo, mitte, 0.0) if wert < mitte else (mitte, hi, 0.5)
    t = (wert - von) / (bis - von)
    return round(off + 0.5 * min(max(t, 0.0), 1.0), 4)


def feld(nr, kid):
    lo, hi, _log, mitte = BEREICH[nr]
    w = {"min": lo, "max": hi}
    if mitte is not None:
        w["mitte"] = mitte
    return regler(nr, kid, **w)


class Diatonik(Bau):
    """The graph builder: `Bau` of the reverse device (n, e, mul, add, db_gain) plus the helpers of the scale table."""
    def konst(self, wert):
        kid = f"c{wert}".replace("-", "m").replace(".", "_")
        if not any(k["id"] == kid for k in self.kn):
            self.n(kid, "konst", wert=wert)
        return f"{kid}.aus"

    def skal(self, kid, quelle, faktor):
        """quelle x faktor"""
        self.n(kid, "mul", b=faktor)
        self.e(quelle, f"{kid}.a")
        return f"{kid}.aus"

    def versatz(self, kid, quelle, summand):
        self.n(kid, "add", b=summand)
        self.e(quelle, f"{kid}.a")
        return f"{kid}.aus"

    def krume(self, kid, quelle, bits):
        self.n(kid, "krume", bits=bits, rate=1e6)
        self.e(quelle, f"{kid}.x")
        return f"{kid}.aus"

    def runde(self, kid, quelle, bits):
        """round(quelle) for |quelle| < 2^(bits-1): a quantiser with step one, scaled in and out"""
        q = 2 ** (bits - 1)
        return self.skal(f"{kid}_o", self.krume(f"{kid}_k", self.skal(f"{kid}_i", quelle, 1 / q), bits), q)

    def wahl(self, kid, n, kandidaten, wahl_quelle):
        self.n(kid, "wahl", n=n, norm=0, blende=0)
        for i, q in enumerate(kandidaten, 1):
            self.e(q, f"{kid}.e{i}")
        self.e(wahl_quelle, f"{kid}.wahl")
        return f"{kid}.aus"


def diatonik_acht():
    b = Diatonik()
    b.n("ein", "eingang")
    b.n("aus", "ausgang")
    for nr in sorted(NAMEN):
        b.kn.append(feld(nr, f"k{nr}"))
    k = lambda nr: f"k{nr}.aus"

    # ---- the scale table, shared by the eight voices
    # source place above the tonic: r = (Source - Key) mod 12 with both rounded to whole pitch classes
    key_q = b.runde("keyq", k(K_KEY), 5)
    src_q = b.runde("srcq", k(K_SOURCE), 5)
    x = b.add("xr", src_q, b.skal("keyn", key_q, -1))                      # -11..11
    wrap = b.krume("wrap", b.skal("wrapu", b.versatz("wrapv", x, -5.5), 1 / 12), 1)   # floor(x / 12): -1 or 0
    r = b.add("rr", x, b.skal("wrapn", wrap, -12))                          # 0..11
    # tone[k] of the chosen scale, degrees 1..6 (degree 0 is always 0): one selector over the eight scales per degree
    ton = {0: b.konst(0)}
    for g in range(1, 7):
        ton[g] = b.wahl(f"ton{g}", 8, [b.konst(s[1][g]) for s in SKALEN], k(K_SCALE))
    # degree of the source: the number of tones 1..6 at or below r; step(r - tone >= 0) = krume((r - tone - 5.5) / 12) + 1
    schritte = []
    for g in range(1, 7):
        y = b.add(f"jy{g}", r, b.skal(f"jn{g}", ton[g], -1), c=-5.5)
        schritte.append(b.krume(f"js{g}", b.skal(f"jq{g}", y, 1 / 12), 1))
    j = b.add("jsum", b.add("jsa", *schritte[:4]), b.add("jsb", *schritte[4:]), c=6)    # 0..6
    t_quelle = b.wahl("tj", 7, [ton[g] for g in range(7)], j)              # tone of the source's degree
    t_neg = b.skal("tjn", t_quelle, -1)

    # ---- input: mono sum and dry
    gin = b.db_gain("gin", k(K_IN))
    gout = b.db_gain("gout", k(K_OUT))
    dry = {s: b.mul(f"dry{s}", f"ein.{s}", gin) for s in "lr"}
    mono = b.skal("mono2", b.add("monosum", "ein.l", "ein.r"), 0.5)
    mono = b.mul("mono_g", mono, gin)
    zufall = b.skal("zufall", k(K_RANDOM), 40)                              # random pitch depth in cent

    # ---- the eight voices
    summe = {"l": [], "r": []}
    for v in range(1, STIMMEN + 1):
        p = f"v{v}"
        d = b.runde(f"{p}d", k(k_int(v)), 5)                                # whole scale steps, -14..14
        e = b.add(f"{p}e", d, j)                                            # the degree the voice sits on: -14..20
        okt = b.skal(f"{p}okt", b.krume(f"{p}ok", b.versatz(f"{p}eu", b.skal(f"{p}ei", e, 1 / 28), -3 / 28), 3), 4)    # floor(e / 7) = round((e - 3) / 7)
        m = b.add(f"{p}m", e, b.skal(f"{p}mn", okt, -7))                    # e mod 7: 0..6
        ton_m = b.wahl(f"{p}tm", 7, [ton[g] for g in range(7)], m)
        t = b.add(f"{p}t", b.skal(f"{p}t12", okt, 12), ton_m)
        st = b.n(f"{p}st", "glatt", zeit=0.02)
        b.e(b.add(f"{p}sh", t, t_neg), f"{st}.x")                           # semitones, glided over 20 ms between steps
        b.n(f"{p}rz", "sh", rate=2.3 + 0.7 * v, glatt=180)                  # an own random value per voice (the node draws its own noise)
        b.n(f"{p}ps", "tonhoehe", fenster=50, koepfe=2, deglitch=0)
        b.e(mono, f"{p}ps.x")
        b.e(f"{st}.aus", f"{p}ps.st")
        b.e(b.mul(f"{p}rc", f"{p}rz.aus", zufall), f"{p}ps.cent")
        b.n(f"{p}dl", "leitung", zeit=0, max=2000, glatt=40)
        b.e(f"{p}ps.aus", f"{p}dl.x")
        b.e(k(k_delay(v)), f"{p}dl.zeit")
        pegel = b.db_gain(f"{p}g", k(k_level(v)))
        b.n(f"{p}pn", "pan")
        b.e(b.mul(f"{p}lv", f"{p}dl.aus", pegel), f"{p}pn.x")
        b.e(k(k_pan(v)), f"{p}pn.pan")
        for s in "lr":
            summe[s].append(f"{p}pn.{s}")
    wet = {}
    for s in "lr":
        wet[s] = b.add(f"ws{s}", b.add(f"wa{s}", *summe[s][:4]), b.add(f"wb{s}", *summe[s][4:]))

    # ---- loop echo behind the voice sum: sum = voices + Loop Feedback x delayed sum
    for s in "lr":
        b.n(f"lp{s}", "leitung", zeit=500, max=2000, glatt=50)
        schl = b.add(f"ls{s}", wet[s], f"lf{s}.aus")
        b.e(schl, f"lp{s}.x")
        b.e(k(K_LDELAY), f"lp{s}.zeit")
        b.n(f"lf{s}", "mul")
        b.e(f"lp{s}.aus", f"lf{s}.a")
        b.e(k(K_LFB), f"lf{s}.b")
        wet[s] = schl

    # ---- dry/wet mix, limiter at 0 dBFS, Output gain (at most +12 dB, so the output stays inside +-4)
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

    sektionen = []
    for v in range(1, STIMMEN + 1):
        sektionen.append({"id": f"voice{v}", "title": f"VOICE {v}", "cols": 2, "controls": [
            kn(f"interval{v}", "Interval", k_int(v), "raw", unit="steps", scale={"ticks": 15}),
            kn(f"level{v}", "Level", k_level(v), "db"),
            kn(f"delay{v}", "Delay", k_delay(v), "ms"),
            kn(f"pan{v}", "Pan", k_pan(v), "raw", einheitlos=True)]})
    sektionen.append({"id": "tonart", "title": "KEY AND SCALE", "cols": 3, "controls": [
        kn("key", "Key", K_KEY, "raw", einheitlos=True, scale={"labels": NOTEN}),
        kn("source", "Source", K_SOURCE, "raw", einheitlos=True, scale={"labels": NOTEN}),
        wahl_steuerung("scale", "Scale", K_SCALE, [s[0] for s in SKALEN], default=START[K_SCALE], span=3)]})
    sektionen.append({"id": "loop", "title": "LOOP", "cols": 3, "controls": [
        kn("loopdelay", "Loop Delay", K_LDELAY, "ms"), kn("loopfeedback", "Loop Feedback", K_LFB, "percent"),
        kn("randomize", "Randomize", K_RANDOM, "percent")]})
    sektionen.append({"id": "outsec", "title": "OUT", "cols": 3, "controls": [
        kn("in", "Input", K_IN, "db"), kn("mix", "Mix", K_MIX, "percent"), kn("out", "Output", K_OUT, "db")]})
    zeilen = [[f"voice{v}" for v in range(1, 5)], [f"voice{v}" for v in range(5, 9)], ["tonart", "loop", "outsec"]]
    return graph("fx-diatonik-acht", NAMEN, b.kn, b.kt), panel("fx-diatonik-acht", "Diatonic Eight", zeilen, sektionen)


GERAETE = {"fx-diatonik-acht": diatonik_acht}


def main():
    for name, fn in GERAETE.items():
        g, p = fn()
        schreibe(HIER / "demos" / f"{name}.json", g)
        schreibe(HIER / "paneele" / f"{name}.json", p)
        print(f"wrote {name}: {len(g['knoten'])} nodes, {len(g['kanten'])} edges")


if __name__ == "__main__":
    main()
