#!/usr/bin/env python3
"""Builds the Chord Resonator device `fx-chord-resonator` (five tuned resonators that make drums, noise or a loop sing a chord) from
existing blocks, with its front panel.

Run after changing the tables:  python3 build_chord_resonator.py   (writes demos/ and paneele/, deterministic).

Signal flow:

    in -> mono sum -> excitation high-pass -> 5 x [ comb (kamm) <-> modal bank (resonator), blended by Inharmonic ] x level, pan
       -> above 120 Hz only -> level keeper (against the input) -> peak limit -> duck by the input -> x Mix
    out = that + input, whose part above 120 Hz is scaled by 1 - Mix^2 (kick and bass stay where they are)

* Pitch of voice i = C2 x 2^((Root + 12 x Octave + chord step + inversion + spread) / 12). Root and Octave are rounded to whole
  semitones (`krume` as a rounding stage), so a hardware encoder can never leave a resonator out of tune; a step glides (`glatt`).
* Level keeper (`komp` with `match`): a resonator amplifies a held tone on its own pitch by about 23 dB. The keeper turns the
  resonators down as soon as their short-term level stands more than 1.5 dB above the input's; it never turns them up.
* Decay is the time to fall by 60 dB. The comb gets the feedback 10^(-3 / (f x T60)) of its own pitch, computed in the graph; the
  block stops at 0.995, so high notes ring shorter (about 1.4 s at 1 kHz).
* The comb scales its output down with the feedback; the make-up `(f x T60)^0.25` keeps long and short decays in one range.
* Inharmonic blends from the comb (a string: all harmonics) to a bell bank (`resonator`, set `glocke` with its own partials).
* Movement drifts every voice by a few cent and moves it in the stereo field, each at its own slow speed.
"""
import math
import pathlib

from build_channel_strip import Bau
from build_modulation import graph, knob, panel, schreibe, wahl_steuerung

HIER = pathlib.Path(__file__).parent
NAME = "fx-chord-resonator"

(K_ROOT, K_CHORD, K_DECAY, K_MIX, K_BRIGHT, K_SPREAD, K_INHARM, K_MOVE, K_INVERSION, K_EXCITE, K_DUCK, K_OCTAVE) = range(1, 13)
NAMEN = {K_ROOT: "Root", K_CHORD: "Chord", K_DECAY: "Decay", K_MIX: "Mix", K_BRIGHT: "Brightness", K_SPREAD: "Spread",
         K_INHARM: "Inharmonic", K_MOVE: "Movement", K_INVERSION: "Inversion", K_EXCITE: "Excite HP", K_DUCK: "Duck",
         K_OCTAVE: "Octave"}

ROOTS = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
OCTAVES = ["Low", "Mid", "High"]
# semitones above the root, ascending, five voices
CHORDS = [
    ("Minor", [0, 7, 12, 15, 19]),
    ("Min7", [0, 7, 10, 15, 19]),
    ("Min9", [0, 7, 10, 14, 15]),
    ("Sus4", [0, 7, 12, 17, 19]),
    ("Major", [0, 7, 12, 16, 19]),
    ("Fifths", [0, 7, 14, 19, 26]),
    ("Octaves", [0, 0, 12, 12, 24]),
    ("Phrygian", [0, 1, 7, 12, 13]),
]
INVERSIONS = ["Root", "1st", "2nd", "3rd"]
# extra semitones per voice
SPREADS = [("Tight", [0, 0, 0, 0, 0]), ("Open", [0, 12, 0, 12, 0]), ("Wide", [0, 12, 0, 12, 24])]

# time constant of the glide on Root and Octave
GLIDE_S = 0.006
# level keeper on the resonators (komp with `match`): in short-term level they stay at most MARGIN_DB above the input, whose
# loudest moment is kept for HOLD_MS so the ring of a hit is judged against the hit
MARGIN_DB = 1.5
WINDOW_MS = 50
HOLD_MS = 2000
# below this the input passes untouched: the resonators are only added above it
LOW_HZ = 120
# peak limit of the resonators in dBFS
CEILING_DB = -3

C2 = 440.0 * 2 ** ((36 - 69) / 12)
T60_MIN, T60_MAX = 0.05, 8.0
DAEMPF_MAX = 0.6
# feedback = 10^(-3 / (f T60)) = 2^(FB_ST / (f T60) / 12)
FB_ST = -3 * 12 * math.log2(10)
# the loss factor of the modal bank: T60 = 2.198 / (eta f), material = log10(0.1 / eta) / 4
MAT_KONST = math.log10(0.1 * C2 / (3 * math.log(10) / math.pi))
# fixed per voice: stereo place, drift speed (Hz) and level
PLAETZE = [0.0, -0.65, 0.65, -0.35, 0.35]
TEMPI = [0.071, 0.113, 0.137, 0.173, 0.229]
# a few cent apart (scaled by Movement) so that two voices on one note (chord Octaves) beat slowly instead of adding to one
FESTCENT = [0.0, 2.5, 0.0, -2.5, 0.0]

# panel start positions: A minor 7 from A2, decay about 1.2 s. The panel carries them; an effect graph keeps the bare 0.5 fill.
START = {K_ROOT: round(9 / 11, 6), K_CHORD: round(1 / 7, 6), K_DECAY: 0.625, K_MIX: 0.55, K_BRIGHT: 0.3, K_SPREAD: 0.5,
         K_INHARM: 0.0, K_MOVE: 0.35, K_INVERSION: 0.0, K_EXCITE: 0.4, K_DUCK: 0.25, K_OCTAVE: 0.5}


def resonator():
    g = Bau()

    regler = g.regler

    def rechne(art, kid, a, b):
        g.knoten(kid, art, **({"b": b} if isinstance(b, (int, float)) else {}))
        g.kante(a, f"{kid}.a")
        if isinstance(b, str):
            g.kante(b, f"{kid}.b")
        return f"{kid}.aus"

    def mul(kid, a, b):
        return rechne("mul", kid, a, b)

    def add(kid, a, b):
        return rechne("add", kid, a, b)

    def wahl(kid, n, werte, wahl_von, blende):
        g.knoten(kid, "wahl", n=n, norm=0, blende=blende, **{f"e{i + 1}": v for i, v in enumerate(werte)})
        g.kante(wahl_von, f"{kid}.wahl")
        return f"{kid}.aus"

    def trans(kid, hz, st=None, cent=None):
        g.knoten(kid, "transponiere")
        g.kante(hz, f"{kid}.hz")
        if st is not None:
            g.kante(st, f"{kid}.st")
        if cent is not None:
            g.kante(cent, f"{kid}.cent")
        return f"{kid}.aus"

    def konst(kid, wert):
        g.knoten(kid, "konst", wert=wert)
        return f"{kid}.aus"

    # ------------------------------------------------------------------------------------------------------ knobs
    root = regler(K_ROOT, "root", min=0, max=len(ROOTS) - 1, rastet=1)
    octave = regler(K_OCTAVE, "octave", min=0, max=2, rastet=1)
    chord = regler(K_CHORD, "chord", min=0, max=len(CHORDS) - 1, rastet=1)
    inversion = regler(K_INVERSION, "inversion", min=0, max=len(INVERSIONS) - 1, rastet=1)
    spread = regler(K_SPREAD, "spread", min=0, max=len(SPREADS) - 1, rastet=1)
    # Decay: the panel shows seconds; the graph needs 1 / T60, T60^0.25 and log10 T60 of the same position
    g.anzeige(K_DECAY, "decay_s", min=T60_MIN, max=T60_MAX, log=1)
    inv_t = regler(K_DECAY, "decay_inv", min=1 / T60_MIN, max=1 / T60_MAX, log=1)
    t_vier = regler(K_DECAY, "decay_q", min=T60_MIN ** 0.25, max=T60_MAX ** 0.25, log=1)
    t_log = regler(K_DECAY, "decay_log", min=math.log10(T60_MIN), max=math.log10(T60_MAX))
    mix = regler(K_MIX, "mix", min=0, max=1)
    bright = regler(K_BRIGHT, "bright", min=0, max=1)
    inharm = regler(K_INHARM, "inharm", min=0, max=1)
    move = regler(K_MOVE, "move", min=0, max=1)
    excite = regler(K_EXCITE, "excite", min=30, max=6000, log=1, mitte=250)
    duck = regler(K_DUCK, "duck", min=0, max=1)

    # ------------------------------------------------------------------------------------------------------ input, excitation
    mono = mul("m_half", add("m_sum", "ein.l", "ein.r"), 0.5)
    g.knoten("exc", "svf", reso=0, pole=2)
    g.kante(mono, "exc.x")
    g.kante(excite, "exc.cutoff")
    x = "exc.hp"

    # root and octave as whole semitones: krume rounds to steps of 1/64
    def runde(kid, quelle):
        kl = mul(f"{kid}_k", quelle, 1 / 64)
        g.knoten(kid, "krume", bits=7, rate=96000)
        g.kante(kl, f"{kid}.x")
        return mul(f"{kid}_g", f"{kid}.aus", 64)

    # a step of Root or Octave glides over a few ms: a comb whose delay jumps clicks
    g.knoten("basis", "glatt", zeit=GLIDE_S)
    g.kante(add("basis_target", runde("r_root", root), mul("okt12", runde("r_okt", octave), 12)), "basis.x")
    basis = "basis.aus"
    # damping of the comb: 0 (bright) .. DAEMPF_MAX (dark). The block's low-pass then sits 2^(1 + 5 (1 - d)) above the pitch and takes
    # sqrt(1 + r^2) off the fundamental per round (r = pitch / corner, r^2 = 2^-6 x 2^(-6 bright)): the feedback makes that up, so
    # Decay means the same from dark to bright
    damp = mul("damp", add("nb1", mul("nb", bright, -1), 1), DAEMPF_MAX)
    r_quadrat = trans("rq", konst("rq_k", 1 / 64), mul("rq_st", bright, -72))
    ausgleich = mul("ausgleich", r_quadrat, 6 / math.log(2))

    # the bell banks are only computed while Inharmonic is up: a selector skips the branch nobody reads
    g.knoten("glocken_an", "wahl", n=2, e1=0, e2=1, blende=0)
    g.kante(mul("glocken_k", inharm, 500), "glocken_an.wahl")

    # ------------------------------------------------------------------------------------------------------ voices
    summen = {"l": [], "r": []}
    for i in range(5):
        n = i + 1
        schritt = wahl(f"c{n}", len(CHORDS), [c[1][i] for c in CHORDS], chord, 6)
        inv = wahl(f"i{n}", len(INVERSIONS), [12 if i < k else 0 for k in range(len(INVERSIONS))], inversion, 6)
        spr = wahl(f"s{n}", len(SPREADS), [s[1][i] for s in SPREADS], spread, 6)
        st = add(f"st{n}", add(f"st{n}a", basis, schritt), add(f"st{n}b", inv, spr))
        # movement: slow drift in cent and in the stereo field
        g.knoten(f"lfo{n}", "lfo", form=0, rate=TEMPI[i])
        g.knoten(f"lfp{n}", "lfo", form=0, rate=TEMPI[i] * 1.37, phase=round(0.19 * n, 3))
        # Movement 0 is exactly in tune; up, each voice drifts and the two voices on even places stand a few cent apart
        cent = mul(f"cm{n}", add(f"cd{n}", mul(f"cl{n}", f"lfo{n}.aus", 9), FESTCENT[i]), move)
        hz = trans(f"hz{n}", konst(f"c2_{n}", C2), st, cent)
        # comb: feedback from the pitch and the decay time, make-up (f T60)^0.25
        inv_f = trans(f"if{n}", konst(f"ic2_{n}", 1 / C2), mul(f"neg{n}", st, -1))
        fbst = add(f"fbsa{n}", mul(f"fbst{n}", mul(f"it{n}", inv_t, inv_f), FB_ST), ausgleich)
        fb = trans(f"fb{n}", konst(f"eins{n}", 1.0), fbst)
        g.knoten(f"k{n}", "kamm", mix=1)
        g.kante(x, f"k{n}.x")
        g.kante(hz, f"k{n}.hz")
        g.kante(fb, f"k{n}.fb")
        g.kante(damp, f"k{n}.daempf")
        f_vier = trans(f"fv{n}", konst(f"c2v{n}", C2 ** 0.25), mul(f"stv{n}", st, 0.25))
        wurzel4 = mul(f"aufm{n}", f_vier, t_vier)
        saite = mul(f"kg{n}", f"k{n}.aus", mul(f"auf{n}", wurzel4, 0.24))
        # bell bank, tuned to the same pitch
        mat = mul(f"mat{n}", add(f"matb{n}", add(f"mata{n}", mul(f"matst{n}", st, math.log10(2) / 12), t_log), MAT_KONST), 0.25)
        g.knoten(f"b{n}", "resonator", satz=2, moden=12, position=0.35, inharmonie=1.0, anregung=0)
        g.kante(x, f"b{n}.x")
        g.kante(hz, f"b{n}.hz")
        g.kante(mat, f"b{n}.material")
        g.kante(add(f"hell{n}", mul(f"hm{n}", bright, 0.5), 0.45), f"b{n}.helligkeit")
        # the bank's input shrinks with the ring time, so its make-up grows with sqrt(f T60)
        glocke = mul(f"bg{n}", f"b{n}.aus", mul(f"bga{n}", mul(f"bgq{n}", wurzel4, wurzel4), 1.3))
        # blend: saite + Inharmonic x (glocke - saite); at Inharmonic 0 the selector takes the string alone
        misch = add(f"v{n}", saite, mul(f"bl{n}", add(f"diff{n}", glocke, mul(f"ns{n}", saite, -1)), inharm))
        g.knoten(f"wg{n}", "wahl", n=2, norm=0, blende=20)
        g.kante(saite, f"wg{n}.e1")
        g.kante(misch, f"wg{n}.e2")
        g.kante("glocken_an.aus", f"wg{n}.wahl")
        ton = f"wg{n}.aus"
        g.knoten(f"p{n}", "pan", breite=1)
        g.kante(ton, f"p{n}.x")
        ort = add(f"ort{n}", mul(f"om{n}", f"lfp{n}.aus", mul(f"on{n}", move, 0.35)), PLAETZE[i])
        g.kante(ort, f"p{n}.pan")
        for c in "lr":
            summen[c].append(f"p{n}.{c}")

    # ------------------------------------------------------------------------------------------------------ sum, level keeper
    # the resonators speak above LOW_HZ only: below it the input keeps the kick and the bass (and the low end is mono as it came)
    for c in "lr":
        s4 = f"sum4_{c}"
        g.knoten(s4, "add")
        for j in range(4):
            g.kante(summen[c][j], f"{s4}." + "abcd"[j])
        summe = add(f"sum_{c}", f"{s4}.aus", summen[c][4])
        g.knoten(f"kr_{c}", "kreuz", fc1=LOW_HZ, baender=2)
        g.kante(summe, f"kr_{c}.x")
    # a held note or chord in the resonators' own key would come out many times louder than it went in
    g.knoten("keeper", "komp", match=1, margin=MARGIN_DB, window=WINDOW_MS, ref_window=WINDOW_MS, ref_hold=HOLD_MS)
    g.kante("kr_l.hi", "keeper.l")
    g.kante("kr_r.hi", "keeper.r")
    g.kante("ein.l", "keeper.kl")
    g.kante("ein.r", "keeper.kr")

    # duck by the input: envelope follower, shaped to 0..1
    g.knoten("fg", "folger", an=3, ab=140)
    g.kante(mono, "fg.x")
    g.knoten("fs", "saett", antrieb=12)
    g.kante("fg.aus", "fs.x")
    tor = add("tor", mul("tn", mul("td", "fs.aus", duck), -1), 1)

    w2 = mul("mix2", mix, mix)
    trocken = add("trocken", mul("nq", w2, -1), 1)
    # the dry path gives way above LOW_HZ only; at Mix 0 the split is faded out and the input passes bit for bit
    g.knoten("split", "wahl", n=2, e1=0, e2=1, blende=20)
    g.kante(mul("split_k", mix, 1000), "split.wahl")
    g.knoten("aus", "ausgang")
    # peaks: the keeper matches short-term levels, a ring of five sines can still peak higher than the drums that feed it
    g.knoten("top", "kennlinie", funktion=1, schwelle=CEILING_DB, attack=0.1, release=120)
    g.kante("keeper.l", "top.l")
    g.kante("keeper.r", "top.r")
    for c in "lr":
        g.knoten(f"xo_{c}", "kreuz", fc1=LOW_HZ, baender=2)
        g.kante(f"ein.{c}", f"xo_{c}.x")
        split_dry = add(f"sd_{c}", f"xo_{c}.lo", mul(f"sh_{c}", f"xo_{c}.hi", trocken))
        dry_c = add(f"dr_{c}", f"ein.{c}", mul(f"db_{c}", add(f"du_{c}", split_dry, mul(f"dn_{c}", f"ein.{c}", -1)), "split.aus"))
        g.kante(add(f"o_{c}", dry_c, mul(f"ow_{c}", mul(f"oduck_{c}", f"top.{c}", tor), mix)), f"aus.{c}")
    return graph(NAME, NAMEN, g.kn, g.ka)


def panel_resonator():
    def k(cid, label, nr, fmt, **w):
        return knob(cid, label, nr, fmt, default=START[nr], **w)

    def wahl(cid, label, nr, optionen, **w):
        return wahl_steuerung(cid, label, nr, optionen, default=round(START[nr] * (len(optionen) - 1)), **w)

    sek = [
        # eight columns: the section takes the whole width of the effect window, so the eight chord names stand in one line
        {"id": "chord", "title": "CHORD", "cols": 8, "controls": [
            # twelve notes are more than a selector takes: a stepped knob with the note names
            k("root", "Root", K_ROOT, "raw", einheitlos=True, scale={"labels": ROOTS}), wahl("octave", "Octave", K_OCTAVE, OCTAVES),
            wahl("chord", "Chord", K_CHORD, [c[0] for c in CHORDS], span=6),
            wahl("inversion", "Inversion", K_INVERSION, INVERSIONS), wahl("spread", "Spread", K_SPREAD, [s[0] for s in SPREADS])]},
        {"id": "ring", "title": "RING", "cols": 2, "controls": [
            k("decay", "Decay", K_DECAY, "raw", unit="s"), k("bright", "Brightness", K_BRIGHT, "percent"),
            k("inharm", "Inharmonic", K_INHARM, "percent"), k("move", "Movement", K_MOVE, "percent")]},
        {"id": "outsec", "title": "IN AND OUT", "cols": 1, "controls": [
            k("excite", "Excite HP", K_EXCITE, "hz"), k("duck", "Duck", K_DUCK, "percent"), k("mix", "Mix", K_MIX, "percent")]},
    ]
    for s in sek:
        s["schema"] = f"{NAME}.{s['id']}"
    return panel(NAME, "Chord Resonator", [["chord", "ring", "outsec"]], sek)


def main():
    gr = resonator()
    schreibe(HIER / "demos" / f"{NAME}.json", gr)
    schreibe(HIER / "paneele" / f"{NAME}.json", panel_resonator())
    print(f"wrote {NAME}: {len(gr['knoten'])} nodes, {len(gr['kanten'])} edges, {len(NAMEN)} knobs")


if __name__ == "__main__":
    main()
