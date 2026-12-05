#!/usr/bin/env python3
"""Builds the Cypher device `fx-diatonik-vier` (title "Diatonic Four"): four pitch voices that follow a key and a scale set by hand. Each voice has
its own interval (in scale steps) and cents, delay with a feedback that closes behind the shifter, level and pan. The voice sum goes into a loop echo
that does not shift again, then the global dry/wet mix and a limiter.

Run after changing the tables:  python3 build_diatonik_vier.py   (writes demos/ and paneele/, deterministic).

Signal flow (the stereo input is summed to mono; every voice is one `tonhoehe` shifter):
    in -> In gain -> dry (stereo)
                  -> mono -> (+ Feedback v x delayed voice) -> `tonhoehe` (voice v: shift in semitones from the scale table, plus Master Tune,
                     plus Cents v and a little random cent) -> `leitung` (Delay v) -> x Level v -> `pan` (Pan v) -> left and right voice sums
                     the delayed voice goes back to the shifter's input: every repeat is shifted again (the cascade)
    wet = voice sum + Loop Feedback x loop `leitung` (Loop Delay), the loop's input is that same sum: the repeats are copies of the voice sum and are
          not shifted again (the shifters sit before the loop)
    out = limiter(dry x (1 - Mix) + wet x Mix) x Output gain
The steps (the Interval knobs, -14..+14 scale steps, rounded) are turned into semitones by a table, all in the graph and shared by the voices (the table
of `fx-diatonik-acht`): Key and Source (pitch classes 0..11, rounded) give r = (Source - Key) mod 12, the source's place above the tonic; the scale
(index 0..7 picks one of eight seven-note tables) gives the degree j of the source; a voice at step d sits on the degree e = j + d, which is octave
floor(e / 7) and degree e mod 7, and moves the source by T(e) - T(j) semitones. Step 0 is exactly 0 semitones, 7 steps are one octave in every scale.
There is no pitch detection: the source's pitch class is a knob (Source). Source = Key is the "tracking off" mode of the original, where the input
counts as the tonic. Master Tune (-200..+200 cent, the span of the original's 392..494 Hz around 440 Hz) moves every voice by that many cents (the
source is taken to be in tune with A = 440 Hz).
Tempo: the Delay and Loop Delay knobs read in milliseconds at 120 BPM and follow the tempo knob (delay x 120 / BPM), the "tempo based" mode of the
original. The factor 120 / BPM comes from a second `regler` node on the Tempo knob (same number, reversed range), so no division is needed. The
first node of the knob (the BPM itself) sets the speed of the random pitch drift: it runs at 2.3 + 0.7 v Hz per voice at 120 BPM and follows the tempo.
A `leitung` holds at most 2000 ms, so a time that the tempo stretches beyond that (Delay above 667 ms at 40 BPM, Loop Delay above 1000 ms at 60 BPM) stays at 2000 ms.
Glide: one `sh` node per voice samples the semitones at 500 Hz and ramps to them in Glide ms (an exponential approach with that time constant).
Crossfade is the shifter's window (the splice crossfade of its two heads), 10..100 ms.
Choices that are not measured (the source gives no range): Delay 0..1000 ms (the source's display limit), Loop Delay 0..2000 ms, Feedback 0..0.9
(the voices' loops are separate, each stable below 1, so the source's sum rule of 100 percent is not needed), Loop Feedback 0..0.95, Pan -1..1,
Mix 0..1, In and Out -12..+12 dB, Glide 0..500 ms, Crossfade 10..100 ms, Randomize up to +-40 cent, Tempo 40..240 BPM, Level -100..0 dB (the lowest
position is an inaudible -100 dB, not a mute switch).
"""
import math
import pathlib

from build_diatonik_acht import NOTEN, SKALEN, Diatonik
from build_modulation import graph, knob, panel, regler, schreibe, wahl_steuerung

HIER = pathlib.Path(__file__).parent
STIMMEN = 4

# knob numbers (the numbers of the design's control map k1..k36, Source added as k37): level v = v, pan 4 + v, delay 8 + v, feedback 12 + v,
# interval 16 + v, cents 20 + v, then the globals
K_MIX, K_IN, K_OUT, K_GLIDE, K_XFADE, K_RANDOM, K_LDELAY, K_LFB, K_KEY, K_SCALE, K_TEMPO, K_TUNE, K_SOURCE = range(25, 38)


def k_level(v): return v
def k_pan(v): return 4 + v
def k_delay(v): return 8 + v
def k_fb(v): return 12 + v
def k_int(v): return 16 + v
def k_cents(v): return 20 + v


NAMEN = {K_MIX: "Mix", K_IN: "Input", K_OUT: "Output", K_GLIDE: "Glide", K_XFADE: "Crossfade", K_RANDOM: "Randomize", K_LDELAY: "Loop Delay",
         K_LFB: "Loop Feedback", K_KEY: "Key", K_SCALE: "Scale", K_TEMPO: "Tempo", K_TUNE: "Master Tune", K_SOURCE: "Source"}
for _v in range(1, STIMMEN + 1):
    NAMEN[k_level(_v)] = f"Level {_v}"
    NAMEN[k_pan(_v)] = f"Pan {_v}"
    NAMEN[k_delay(_v)] = f"Delay {_v}"
    NAMEN[k_fb(_v)] = f"Feedback {_v}"
    NAMEN[k_int(_v)] = f"Interval {_v}"
    NAMEN[k_cents(_v)] = f"Cents {_v}"

# the knob mappings: (min, max, log, mitte); mitte is the value at knob position 0.5 (the position the graph starts at)
BEREICH = {K_MIX: (0, 1, 0, None), K_IN: (-12, 12, 0, 0), K_OUT: (-12, 12, 0, 0), K_GLIDE: (0, 500, 0, 50), K_XFADE: (10, 100, 0, 30),
           K_RANDOM: (0, 1, 0, None), K_LDELAY: (0, 2000, 0, 500), K_LFB: (0, 0.95, 0, 0.3), K_KEY: (0, 11, 0, None), K_SCALE: (0, 7, 0, None),
           K_TEMPO: (40, 240, 1, 120), K_TUNE: (-200, 200, 0, 0), K_SOURCE: (0, 11, 0, None)}
for _v in range(1, STIMMEN + 1):
    BEREICH[k_level(_v)] = (-100, 0, 0, -12)
    BEREICH[k_pan(_v)] = (-1, 1, 0, None)
    BEREICH[k_delay(_v)] = (0, 1000, 0, 250)
    BEREICH[k_fb(_v)] = (0, 0.9, 0, 0.3)
    BEREICH[k_int(_v)] = (-14, 14, 0, 0)
    BEREICH[k_cents(_v)] = (-100, 100, 0, 0)

# where the panel starts the knobs (physical values): C major, source C, four voices on (third, fifth, octave, fourth below), no voice feedback
START = {K_MIX: 0.6, K_IN: 0, K_OUT: 0, K_GLIDE: 20, K_XFADE: 30, K_RANDOM: 0.2, K_LDELAY: 500, K_LFB: 0.25, K_KEY: 0, K_SCALE: 0, K_TEMPO: 120,
         K_TUNE: 0, K_SOURCE: 0}
for _v, (_lv, _pn, _dl, _iv) in enumerate([(-6, -0.7, 0, 2), (-6, 0.7, 60, 4), (-9, -0.35, 130, 7), (-9, 0.35, 190, -3)], 1):
    START[k_level(_v)], START[k_pan(_v)], START[k_delay(_v)], START[k_int(_v)] = _lv, _pn, _dl, _iv
    START[k_fb(_v)] = 0.0
    START[k_cents(_v)] = 0

# the second `regler` node of Tempo (same knob number): the factor 120 / BPM (3 .. 0.5, geometric like the BPM)
TEMPO_FAKTOR = (3.0, 0.5, 1.0)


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


def diatonik_vier():
    b = Diatonik()
    b.n("ein", "eingang")
    b.n("aus", "ausgang")
    for nr in sorted(NAMEN):
        b.kn.append(feld(nr, f"k{nr}"))
    # the second regler nodes come after the first ones: the panel and the start positions read the first node of a number
    b.kn.append(regler(K_TEMPO, "k35f", min=TEMPO_FAKTOR[0], max=TEMPO_FAKTOR[1], mitte=TEMPO_FAKTOR[2], log=1))
    k = lambda nr: f"k{nr}.aus"
    tempo_faktor = "k35f.aus"                                              # 120 / BPM
    tune_st = b.skal("tune_st", k(K_TUNE), 0.01)                           # semitones of Master Tune

    # ---- the scale table, shared by the voices (the table of fx-diatonik-acht)
    key_q = b.runde("keyq", k(K_KEY), 5)
    src_q = b.runde("srcq", k(K_SOURCE), 5)
    x = b.add("xr", src_q, b.skal("keyn", key_q, -1))                      # -11..11
    wrap = b.krume("wrap", b.skal("wrapu", b.versatz("wrapv", x, -5.5), 1 / 12), 1)   # floor(x / 12): -1 or 0
    r = b.add("rr", x, b.skal("wrapn", wrap, -12))                          # 0..11
    ton = {0: b.konst(0)}
    for g in range(1, 7):
        ton[g] = b.wahl(f"ton{g}", 8, [b.konst(s[1][g]) for s in SKALEN], k(K_SCALE))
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
    mono = b.mul("mono_g", b.skal("mono2", b.add("monosum", "ein.l", "ein.r"), 0.5), gin)
    zufall = b.skal("zufall", k(K_RANDOM), 40)                              # random pitch depth in cent

    # ---- the four voices
    summe = {"l": [], "r": []}
    for v in range(1, STIMMEN + 1):
        p = f"v{v}"
        d = b.runde(f"{p}d", k(k_int(v)), 5)                                # whole scale steps, -14..14
        e = b.add(f"{p}e", d, j)                                            # the degree the voice sits on: -14..20
        okt = b.skal(f"{p}okt", b.krume(f"{p}ok", b.versatz(f"{p}eu", b.skal(f"{p}ei", e, 1 / 28), -3 / 28), 3), 4)    # floor(e / 7)
        m = b.add(f"{p}m", e, b.skal(f"{p}mn", okt, -7))                    # e mod 7: 0..6
        ton_m = b.wahl(f"{p}tm", 7, [ton[g] for g in range(7)], m)
        t = b.add(f"{p}t", b.skal(f"{p}t12", okt, 12), ton_m)
        # semitones plus Master Tune, glided by the Glide knob: `sh` samples at 500 Hz and ramps to the value in Glide ms
        b.n(f"{p}gl", "sh", rate=500)
        b.e(b.add(f"{p}sh", t, t_neg, tune_st), f"{p}gl.x")
        b.e(k(K_GLIDE), f"{p}gl.glatt")
        b.n(f"{p}rz", "sh", glatt=180)                                      # an own random value per voice (the node draws its own noise)
        b.e(b.skal(f"{p}rr", "k35.aus", (2.3 + 0.7 * v) / 120), f"{p}rz.rate")   # its rate follows the tempo: 2.3 + 0.7 v Hz at 120 BPM
        cents = b.add(f"{p}ce", k(k_cents(v)), b.mul(f"{p}rc", f"{p}rz.aus", zufall))
        b.n(f"{p}ps", "tonhoehe", fenster=50, koepfe=2, deglitch=0)
        b.e(f"{p}gl.aus", f"{p}ps.st")
        b.e(cents, f"{p}ps.cent")
        b.e(k(K_XFADE), f"{p}ps.fenster")
        # the feedback is taken behind the shifter and delay and goes back into the shifter: every repeat is shifted again
        b.n(f"{p}dl", "leitung", zeit=0, max=2000, glatt=40)
        b.n(f"{p}fb", "mul")
        b.e(f"{p}dl.aus", f"{p}fb.a")
        b.e(k(k_fb(v)), f"{p}fb.b")
        b.e(b.add(f"{p}in", mono, f"{p}fb.aus"), f"{p}ps.x")
        b.e(f"{p}ps.aus", f"{p}dl.x")
        b.e(b.mul(f"{p}dz", k(k_delay(v)), tempo_faktor), f"{p}dl.zeit")
        pegel = b.db_gain(f"{p}g", k(k_level(v)))
        b.n(f"{p}pn", "pan")
        b.e(b.mul(f"{p}lv", f"{p}dl.aus", pegel), f"{p}pn.x")
        b.e(k(k_pan(v)), f"{p}pn.pan")
        for s in "lr":
            summe[s].append(f"{p}pn.{s}")
    wet = {s: b.add(f"ws{s}", *summe[s]) for s in "lr"}

    # ---- loop echo behind the voice sum: sum = voices + Loop Feedback x delayed sum (Loop Delay follows the tempo)
    ld = b.mul("ldz", k(K_LDELAY), tempo_faktor)
    for s in "lr":
        b.n(f"lp{s}", "leitung", zeit=500, max=2000, glatt=50)
        schl = b.add(f"ls{s}", wet[s], f"lf{s}.aus")
        b.e(schl, f"lp{s}.x")
        b.e(ld, f"lp{s}.zeit")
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
            kn(f"cents{v}", "Cents", k_cents(v), "raw", unit="cent"),
            kn(f"level{v}", "Level", k_level(v), "db"),
            kn(f"pan{v}", "Pan", k_pan(v), "raw", einheitlos=True),
            kn(f"delay{v}", "Delay", k_delay(v), "ms"),
            kn(f"feedback{v}", "Feedback", k_fb(v), "percent")]})
    sektionen.append({"id": "tonart", "title": "KEY AND SCALE", "cols": 3, "controls": [
        kn("key", "Key", K_KEY, "raw", einheitlos=True, scale={"labels": NOTEN}),
        kn("source", "Source", K_SOURCE, "raw", einheitlos=True, scale={"labels": NOTEN}),
        kn("tune", "Master Tune", K_TUNE, "raw", unit="cent"),
        wahl_steuerung("scale", "Scale", K_SCALE, [s[0] for s in SKALEN], default=START[K_SCALE], span=3)]})
    sektionen.append({"id": "pitchsec", "title": "PITCH", "cols": 3, "controls": [
        kn("glide", "Glide", K_GLIDE, "ms"), kn("crossfade", "Crossfade", K_XFADE, "ms"), kn("randomize", "Randomize", K_RANDOM, "percent")]})
    sektionen.append({"id": "loop", "title": "LOOP", "cols": 3, "controls": [
        kn("loopdelay", "Loop Delay", K_LDELAY, "ms"), kn("loopfeedback", "Loop Feedback", K_LFB, "percent"),
        kn("tempo", "Tempo", K_TEMPO, "raw", unit="BPM")]})
    sektionen.append({"id": "outsec", "title": "OUT", "cols": 3, "controls": [
        kn("in", "Input", K_IN, "db"), kn("mix", "Mix", K_MIX, "percent"), kn("out", "Output", K_OUT, "db")]})
    zeilen = [[f"voice{v}" for v in range(1, 5)], ["tonart", "pitchsec", "loop", "outsec"]]
    return graph("fx-diatonik-vier", NAMEN, b.kn, b.kt), panel("fx-diatonik-vier", "Diatonic Four", zeilen, sektionen)


GERAETE = {"fx-diatonik-vier": diatonik_vier}


def main():
    for name, fn in GERAETE.items():
        g, p = fn()
        schreibe(HIER / "demos" / f"{name}.json", g)
        schreibe(HIER / "paneele" / f"{name}.json", p)
        print(f"wrote {name}: {len(g['knoten'])} nodes, {len(g['kanten'])} edges")


if __name__ == "__main__":
    main()
