#!/usr/bin/env python3
"""Builds the device `stab`: one key, one pad or one step gives a whole chord with the short character of a sampled chord stab.

    python3 build_stab.py        # writes demos/stab.json and paneele/stab.json (deterministic)

Signal path, 6 voices, one voice is one chord:

  note -> pitch (Shift, attack Drop, tail Fall, mod wheel vibrato) -> four chord tones (root offsets from the chord table, Inversion, Spread)
  each tone: a `wavetable` with its own three-frame table (saw, pulse 25 %, organ), two copies apart by Detune, all copies start at phase 0
  so that every hit is the same, as a sample is
  -> sum -> resonant low-pass (`sem`, tracks the pitch, so a chord played higher is brighter as a pitched sample is; its own decay)
  -> amp envelope (one-shot from the strike: a tap plays the whole Decay; Hold keeps it up while the key is down)
  -> Grit (rate 48 kHz .. 6 kHz, 14 .. 6 bit; inaudible at 0) -> Drive (tanh) -> velocity (the studio's law, unity at 100)
  -> the side signal is high-passed twice at 200 Hz (mono below)
  sum: the mono of all chords goes into a tempo ping-pong echo (Echo = how much is sent in, so closing it lets the tail ring out) and, with
  the echoes, into a spring. Both sends at 0: nothing is added.

The chord, the inversion and the spread are taken at the strike (`sh`) and are latched knobs (`rastet`), so a sequencer can set them per step
and a chord that rings keeps what it was struck with.
"""
import math

import ausbau as A
from build_modulation import knob, main_aus, wahl_steuerung

NAME = "stab"
STIMMEN = 6
C4_HZ = 261.6255653

# ---- chords: semitones above the played key, four tones each --------------------------------------------------------------------------
AKKORDE = [("Min", [0, 3, 7, 12]), ("Min7", [0, 3, 7, 10]), ("Min9", [0, 3, 10, 14]), ("Sus4", [0, 5, 7, 12]), ("Sus2", [0, 2, 7, 12]),
           ("Maj7", [0, 4, 7, 11]), ("Fifth", [0, 7, 12, 19]), ("Fourths", [0, 5, 10, 15]), ("Octave", [0, 12, 0, 12])]
UMKEHRUNGEN = ["Root", "1st", "2nd", "3rd"]
# Octave has one pitch class only, so its inversions are written out: two tones on a pitch at most, and none that a spread stacks to three
OKTAVE = [[0, 12, 0, 12], [0, 12, 12, 24], [12, 24, 12, 24], [12, 24, 24, 36]]
# spread: per step which tones move by how much
WEITEN = [("Close", [0, 0, 0, 0]), ("Open", [0, 12, 0, 0]), ("Wide", [0, 12, 0, 12]), ("Deep", [-12, 12, 0, 12])]
ZEITEN = [("1/8", 0.5), ("3/16", 0.75), ("1/4", 1.0), ("3/8", 1.5)]

PEGEL = 0.35         # output trim: the project level on a played stab figure, not on a held chord (tests/stab.rs); measured, never a knob default
DECKE = 0.7          # ceiling of the output, -3 dBFS
TON_PEGEL = 0.1447   # per chord tone before the filter
TEILTOENE = 256
# the velocity law of the studio's instruments (the same nodes and constants, so that one test can hold every graph to it): gain v*(P + v*(Q + v*R)),
# v = velocity / 127, which is exactly 1.0 at velocity 100, -12 dB at 40 and +2 dB at 127; smoothed over 0.5 ms
VP, VQ, VR = 0.101630017, 2.6932, -1.5359


def umkehrung(c, k):
    """The four tones of chord `c` in inversion `k`, in the order the oscillator pairs take them (Spread moves by that order). Four different
    pitch classes: the k first tones go up an octave. A chord that doubles a tone an octave up takes the next four rungs of its own ladder, so
    that the doubling moves on (minor, 1st: 3 7 12 15). The fifth has two pitch classes and interleaves them, so that a spread stacks none."""
    basis = AKKORDE[c][1]
    if AKKORDE[c][0] == "Octave":
        return OKTAVE[k]
    klassen = []
    for t in basis:
        if t % 12 not in [u % 12 for u in klassen]:
            klassen.append(t)
    n = len(klassen)
    if n == 4:
        return [basis[t] + (12 if t < k else 0) for t in range(4)]
    leiter = [klassen[(k + i) % n] + 12 * ((k + i) // n) for i in range(4)]
    return [leiter[i] for i in (0, 2, 1, 3)] if n == 2 else leiter


def spektren():
    """Three frames, each scaled to the power of the saw: saw, pulse with 25 % duty, a drawbar organ (8', 4', 2 2/3', 2', 1 1/3', 1')."""
    saege = [2 / (math.pi * h) for h in range(1, TEILTOENE + 1)]
    puls = [2 / (math.pi * h) * math.sin(math.pi * h * 0.25) for h in range(1, TEILTOENE + 1)]
    zug = {1: 1.0, 2: 0.75, 3: 0.6, 4: 0.45, 6: 0.25, 8: 0.3}
    orgel = [zug.get(h, 0.0) for h in range(1, 9)]
    ziel = math.sqrt(sum(a * a for a in saege))
    norm = lambda f: [round(a * ziel / math.sqrt(sum(b * b for b in f)), 5) for a in f]
    return [[round(a, 5) for a in saege], norm(puls), norm(orgel)]


# ---- knobs: (nr, key, name, min, max, log, centre or None, start value in knob units, latched) ----------------------------------------
# selectors have min 0 and max n-1; the start value is the option index
K = [
    (1, "chord", "Chord", 0, len(AKKORDE) - 1, 0, None, 0, 1),
    (2, "cutoff", "Cutoff", 100, 10000, 1, 900, 900, 0),      # a knob with a centre value starts at that centre (the graph rule for `mitte`)
    (3, "reso", "Resonance", 0, 0.85, 0, None, 0.3, 0),
    (4, "env", "Env amount", 0, 60, 0, None, 28, 0),
    (5, "decay", "Decay", 0.04, 2.5, 1, 0.35, 0.35, 0),
    (6, "echo", "Echo", 0, 1, 0, None, 0.3, 0),
    (7, "fb", "Feedback", 0, 0.9, 0, None, 0.45, 0),
    (8, "drive", "Drive", 0, 24, 0, 6, 6, 0),
    (9, "wave", "Wave", 0, 1, 0, None, 0, 0),
    (10, "inv", "Inversion", 0, len(UMKEHRUNGEN) - 1, 0, None, 0, 1),
    (11, "spread", "Spread", 0, len(WEITEN) - 1, 0, None, 0, 1),
    (12, "shift", "Shift", -12, 12, 0, None, 0, 0),
    (13, "detune", "Detune", 0, 40, 0, 9, 9, 0),
    (14, "hold", "Hold", 0, 1, 0, None, 0, 0),
    (15, "drop", "Pitch drop", 0, 24, 0, None, 0, 0),
    (16, "fall", "Pitch fall", 0, 12, 0, None, 0, 0),
    (17, "grit", "Grit", 0, 1, 0, None, 0.15, 0),
    (18, "etime", "Echo time", 0, len(ZEITEN) - 1, 0, None, 1, 0),
    (19, "etone", "Echo tone", 500, 9000, 1, 2500, 2500, 0),
    (20, "spring", "Spring", 0, 1, 0, None, 0.12, 0),
    (21, "level", "Level", -12, 12, 0, None, 0, 0),
]
KK = {k[1]: k for k in K}
AUSWAHL = {"chord": [n for n, _ in AKKORDE], "inv": UMKEHRUNGEN, "spread": [n for n, _ in WEITEN], "etime": [n for n, _ in ZEITEN]}


def stellung(k):
    """Knob position 0..1 of the start value (inverse of the `regler` mapping, the centre value at 0.5)."""
    _, key, _, lo, hi, log, mitte, wert, _ = k
    if key in AUSWAHL:
        return round(wert / (hi - lo), 6)
    m = mitte if mitte is not None else (math.sqrt(lo * hi) if log else (lo + hi) / 2)
    if wert == m:
        return 0.5
    von, bis, off = (lo, m, 0.0) if wert < m else (m, hi, 0.5)
    t = math.log(wert / von) / math.log(bis / von) if log else (wert - von) / (bis - von)
    return round(off + 0.5 * t, 6)


def regler_knoten():
    out = []
    for k in K:
        nr, key, _, lo, hi, log, mitte, _, rastet = k
        n = {"id": f"k_{key}", "art": "regler", "nr": nr, "min": lo, "max": hi, "vorgabe": stellung(k)}
        if log:
            n["log"] = 1
        if mitte is not None:
            n["mitte"] = mitte
        if rastet:
            n["rastet"] = 1
        out.append(n)
    return out


def graph():
    g = {"format": "baukasten/2", "name": NAME, "stimmen": STIMMEN, "regler_namen": {str(k[0]): k[2] for k in K},
         "knoten": [{"id": "note", "art": "note"}, *regler_knoten(), {"id": "aus", "art": "ausgang"}], "kanten": []}
    kn = lambda i, art, **w: A.knoten(g, i, art, **w)
    kante = lambda von, nach: A.kante(g, von, nach)
    mul = lambda i, a, b: A.mul(g, i, a, b)
    add = lambda i, *q: A.add(g, i, *q)

    def wahl(i, n, werte, ein):
        """A hard switch over constants (or edges) by the plain index `ein`."""
        kn(i, "wahl", n=n, norm=0, blende=0, **{f"e{j + 1}": w for j, w in enumerate(werte) if not isinstance(w, str)})
        for j, w in enumerate(werte):
            if isinstance(w, str):
                kante(w, f"{i}.e{j + 1}")
        kante(ein, f"{i}.wahl")
        return f"{i}.aus"

    def gehalten(i, quelle):
        """The value of `quelle` at the strike of each voice."""
        kn(i, "sh")
        kante(quelle, f"{i}.x")
        kante("note.trig", f"{i}.trig")
        return f"{i}.aus"

    akkord = gehalten("sh_akkord", "k_chord.aus")
    umkehr = gehalten("sh_umkehr", "k_inv.aus")
    weite = gehalten("sh_weite", "k_spread.aus")

    # ---- envelopes: one-shot from the strike; with Hold the level stays at Hold while the key is down ----
    halte = mul("halte", "note.gate", "k_hold.aus")

    def huelle(i, fallen, form, x=None):
        kn(i, "funktion", steigen=0.0001 if i != "env" else 0.0015, form=form, **({} if isinstance(fallen, str) else {"fallen": fallen}))
        kante("note.trig", f"{i}.trig")
        if isinstance(fallen, str):
            kante(fallen, f"{i}.fallen")
        if x:
            kante(x, f"{i}.x")
        return f"{i}.aus"

    env = huelle("env", "k_decay.aus", -0.45, halte)
    sturz = huelle("env_drop", 0.09, -0.9)
    ende = huelle("env_fall", "k_decay.aus", 0.3, halte)

    # ---- pitch: Shift like a sample, Drop from above at the strike, Fall away as the chord dies, mod wheel vibrato ----
    drop_st = mul("drop_st", sturz, "k_drop.aus")
    fall_st = mul("fall_st", add("fall_inv", ende, -1), "k_fall.aus")
    # Shift in whole semitones, so that the chord stays in tune with the bass: a 5 bit quantiser over -16..16 rounds to the semitone
    kn("shift_q", "krume", bits=5.0, rate=192000.0)
    kante(mul("shift_klein", "k_shift.aus", 0.0625), "shift_q.x")
    shift = mul("shift_st", "shift_q.aus", 16.0)
    kn("ton", "transponiere", cent=0.0)       # the mod wheel adds its cents to this value
    kante("note.hz", "ton.hz")
    kante(add("ton_st", shift, drop_st, fall_st), "ton.st")
    A.modrad(g, "ton.cent", "cent")
    ton = "ton.aus"

    # ---- four chord tones ----
    ist_oktave = wahl("okt_flag", 8, [0, 0, 0, 0, 0, 0, 0, 1], add("okt_i", akkord, -1))
    tabelle = spektren()
    seiten = {"l": [], "r": []}
    for t in range(4):
        # the tone of this oscillator pair: one row of the eight chords per inversion, the inversion picks the row, Octave has its own
        reihen = [wahl(f"tab{t}_{k}", 8, [umkehrung(c, k)[t] for c in range(8)], akkord) for k in range(4)]
        um = wahl(f"um{t}", 4, reihen, umkehr)
        okt = wahl(f"okt{t}", 4, [umkehrung(8, k)[t] for k in range(4)], umkehr)
        ak = wahl(f"ak{t}", 2, [um, okt], ist_oktave)
        we = wahl(f"we{t}", 4, [w[t] for _, w in WEITEN], weite)
        kn(f"hz{t}", "transponiere")
        kante(ton, f"hz{t}.hz")
        kante(add(f"st{t}", ak, we), f"hz{t}.st")
        kn(f"osz{t}", "wavetable", kopien=2, breite=0.7, zufall=0.0, spektren=tabelle)
        kante(f"hz{t}.aus", f"osz{t}.hz")
        kante("note.trig", f"osz{t}.trig")
        kante("k_wave.aus", f"osz{t}.pos")
        kante("k_detune.aus", f"osz{t}.verstimmung")
        for s in seiten:
            seiten[s].append(f"osz{t}.{s}")

    # ---- filter, amp, grit, drive per side ----
    grund = mul("cut_grund", mul("key", ton, round(1 / C4_HZ, 9)), "k_cutoff.aus")
    fenv = mul("fenv", env, env)
    kn("cut", "transponiere")
    kante(grund, "cut.hz")
    kante(mul("cut_st", fenv, "k_env.aus"), "cut.st")

    # velocity: the studio's law, behind Grit and Drive, so that it sets the level of the hit and not the amount of distortion
    kn("vlaw_a", "mul", b=VR)
    kn("vlaw_b", "add", b=VQ)
    kn("vlaw_c", "mul")
    kn("vlaw_d", "add", b=VP)
    kn("vlaw_raw", "mul")
    kn("vlaw_gain", "glatt", zeit=0.0005)
    for von, nach in [("note.vel", "vlaw_a.a"), ("vlaw_a.aus", "vlaw_b.a"), ("note.vel", "vlaw_c.a"), ("vlaw_b.aus", "vlaw_c.b"),
                      ("vlaw_c.aus", "vlaw_d.a"), ("note.vel", "vlaw_raw.a"), ("vlaw_d.aus", "vlaw_raw.b"), ("vlaw_raw.aus", "vlaw_gain.x"),
                      ("note.erste", "vlaw_gain.setzen")]:
        kante(von, nach)

    kn("rate", "transponiere", hz=48000.0)
    kante(mul("rate_st", "k_grit.aus", -36.0), "rate.st")
    bits = add("bits", mul("bits_t", "k_grit.aus", -8.0), 14.0)
    # drive make-up: -0.4 dB of output per 1 dB into the curve, as a factor 2^(st/12), so that Drive colours without a jump in level
    kn("komp", "transponiere", hz=1.0)
    kante(mul("komp_st", "k_drive.aus", -0.8), "komp.st")

    for s in ("l", "r"):
        summe = mul(f"sum_{s}", add(f"add_{s}", *seiten[s]), TON_PEGEL)
        kn(f"flt_{s}", "sem", form=0.0)
        kante(summe, f"flt_{s}.x")
        kante("cut.aus", f"flt_{s}.cutoff")
        kante("k_reso.aus", f"flt_{s}.reso")
        vca = mul(f"vca_{s}", f"flt_{s}.aus", env)
        kn(f"grit_{s}", "krume")
        kante(vca, f"grit_{s}.x")
        kante(bits, f"grit_{s}.bits")
        kante("rate.aus", f"grit_{s}.rate")
        vor = mul(f"vor_{s}", f"grit_{s}.aus", 1.4)
        kn(f"drv_{s}", "saett")
        kante(vor, f"drv_{s}.x")
        kante("k_drive.aus", f"drv_{s}.antrieb")
        mul(f"anschlag_{s}", mul(f"nach_{s}", f"drv_{s}.aus", "komp.aus"), "vlaw_gain.aus")

    # ---- mono below 200 Hz: the side signal is high-passed twice ----
    mitte = mul("mitte", add("m_add", "anschlag_l.aus", "anschlag_r.aus"), 0.5)
    seite = mul("seite", add("s_add", "anschlag_l.aus", mul("neg_r", "anschlag_r.aus", -1.0)), 0.5)
    kn("seite_hp", "svf", cutoff=200.0, reso=0.0)
    kante(seite, "seite_hp.x")
    kn("seite_hp2", "svf", cutoff=200.0, reso=0.0)
    kante("seite_hp.hp", "seite_hp2.x")
    # the mid through a 20 Hz high-pass: a chord that starts at phase 0 and dies away carries a low bump
    kn("mitte_hp", "svf", cutoff=20.0, reso=0.0)
    kante(mitte, "mitte_hp.x")
    trocken_l = add("tr_l", "mitte_hp.hp", "seite_hp2.hp")
    trocken_r = add("tr_r", "mitte_hp.hp", mul("neg_s", "seite_hp2.hp", -1.0))

    # ---- echo: a send into a tempo ping-pong; spring behind dry and echo ----
    kn("echo_hp", "svf", cutoff=200.0, reso=0.0)
    kante(mul("echo_in", mitte, "k_echo.aus"), "echo_hp.x")
    zeit = wahl("ezeit", 4, [b for _, b in ZEITEN], "k_etime.aus")
    # Echo tone darkens what goes in (so the first repeat already has it) and every turn of the loop again
    kn("echo_tp", "svf", reso=0.0)
    kante("echo_hp.hp", "echo_tp.x")
    kante("k_etone.aus", "echo_tp.cutoff")
    kn("echo", "delay", zeit_beats=1, mix=1.0, pingpong=1, max=4000, tief=250.0, glatt=60.0)
    kante("echo_tp.tp", "echo.x")
    kante(zeit, "echo.zeit")
    kante("k_fb.aus", "echo.fb")
    kante("k_etone.aus", "echo.daempf")
    echo_m = mul("echo_m", add("echo_add", "echo.l", "echo.r"), 0.5)
    kn("spring", "feder", federn=2, decay=1.8, spannung=0.55, hoch=4500.0, tief=250.0, mix=1.0, nass=1.6)
    kante(mul("spring_in", add("spring_q", mitte, echo_m), "k_spring.aus"), "spring.x")

    # Level in dB as a factor 2^(st/12), in front of the ceiling
    kn("laut_aus", "transponiere", hz=1.0)
    kante(mul("laut_st", "k_level.aus", 1.99315686), "laut_aus.st")
    # the ceiling: all voices are summed (a `kennlinie` at funktion 0 passes bit for bit and puts the sum in one lane), then one soft
    # clip, so that no number of chords goes over DECKE. A single chord stays in its linear part.
    kn("summe", "kennlinie", funktion=0.0)
    for s, trocken in (("l", trocken_l), ("r", trocken_r)):
        fest = mul(f"pegel_{s}", add(f"end_{s}", trocken, f"echo.{s}", f"spring.{s}"), PEGEL)
        laut_s = mul(f"pegel_aus_{s}", fest, "laut_aus.aus")
        kante(mul(f"norm_{s}", laut_s, 1 / DECKE), f"summe.{s}")
    for s in ("l", "r"):
        kn(f"clip_{s}", "saett", antrieb=0.0)
        kante(f"summe.{s}", f"clip_{s}.x")
        mul(f"decke_{s}", f"clip_{s}.aus", DECKE)
        kante(f"decke_{s}.aus", f"aus.{s}")
    return g


def panel():
    def k(key, fmt, label=None, **w):
        kk = KK[key]
        return knob(key, label or kk[2], kk[0], fmt, default=stellung(kk), **w)

    def wk(key, **w):
        # a knob with stages drawn as a select: the step face of a box sets and locks knobs, the controllers put a select on a button
        return k(key, "raw", einheitlos=True, steps=len(AUSWAHL[key]), display="select", scale={"labels": AUSWAHL[key]}, **w)

    # nine chords are more than a selector holds (8): a detented knob that reads the chord name
    akkord = k("chord", "raw", span=2, einheitlos=True, steps=len(AKKORDE),
               scale={"labels": ["min", "min7", "min9", "sus4", "sus2", "maj7", "5th", "4ths", "oct"]})

    return {"format": "cypherdj-panel/2", "geraet": {"art": "bk", "graph": NAME}, "title": "Cypher Stab", "akzent": "blau",
            # the controllers take the boxes in reading order: the first eight encoders are Chord, Cutoff, Resonance, Env, Decay, Echo, Feedback, Drive
            "layout": {"rows": [["chordsec", "filtersec", "echosec", "drivesec"], ["tonesec", "pitchsec", "dirtsec", "spacesec"]]},
            "sections": [
                # two columns per stage knob, so that the names around neighbouring knobs do not touch on a narrow screen
                {"id": "chordsec", "title": "CHORD", "cols": 6, "controls": [
                    akkord, wk("inv", span=2), wk("spread", span=2),
                    {"id": "chint", "type": "label", "span": 6, "text": "One key, one chord; lockable per step"}]},
                {"id": "filtersec", "title": "FILTER", "cols": 4, "controls": [
                    k("cutoff", "hz"), k("reso", "percent"), k("env", "raw", unit="st"), k("decay", "raw", unit="s")]},
                {"id": "echosec", "title": "ECHO", "cols": 2, "controls": [k("echo", "percent"), k("fb", "percent")]},
                {"id": "drivesec", "title": "DRIVE", "cols": 1, "controls": [k("drive", "db")]},
                {"id": "tonesec", "title": "TONE", "cols": 3, "controls": [
                    k("wave", "percent"), k("detune", "raw", unit="ct"), k("hold", "percent"),
                    {"id": "whint", "type": "label", "span": 3, "text": "Wave: saw, pulse, organ"}]},
                {"id": "pitchsec", "title": "PITCH", "cols": 3, "controls": [
                    k("shift", "raw", unit="st", steps=25, readout="st_int"),k("drop", "raw", "Drop", unit="st"), k("fall", "raw", "Fall", unit="st")]},
                {"id": "dirtsec", "title": "GRIT + LEVEL", "cols": 2, "controls": [k("grit", "percent"), k("level", "db")]},
                {"id": "spacesec", "title": "ECHO TIME + SPRING", "cols": 3, "controls": [
                    wk("etime"), k("etone", "hz", "Tone"), k("spring", "percent")]},
            ]}


def bauen():
    return graph(), panel()


if __name__ == "__main__":
    main_aus({NAME: bauen})
