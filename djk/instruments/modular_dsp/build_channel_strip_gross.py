#!/usr/bin/env python3
"""Builds the Channel Strip XL device `fx-kanalzug-gross`: the channel strip of `build_channel_strip.py` (input gain, gate, compressor with
de-esser and saturation, five band EQ, output gain, transformer stage) plus a second, heavy compressor with a bass cut in its key path, a
two voice detune section and two stereo delays whose feedback can return into one of four sections of the strip. 61 knobs.

Run after changing the tables:  python3 build_channel_strip_gross.py   (writes demos/ and paneele/, deterministic).

It reuses the helper class `Bau` of `build_channel_strip.py` (read the header there first: how a knob reaches a block that has no port for it,
the gate and the compressor as `kennlinie`, the de-esser, the on/off switches as cross fades). What is new here:

* Squash (the heavy compressor) is a second `kennlinie`. Its detector listens to a copy of the signal that went through a high-pass
  (`svf`, the Bass cut knob): the high-pass sits in the key path only, the audio path stays full range.
* Detune: two `tonhoehe` voices, the left channel up and the right channel down by Size cents (0 .. 30). Depth delays the right voice (a
  `leitung`, 0 .. 30 ms, scaled by Mix so Mix 0 stays dry). Width is the mid/side width of a `pan` block behind the voices
  (width 1 keeps the two channels apart, 0 sums them to mono); the width the block sees is 1 - Mix * (1 - Width), so Mix 0 is untouched.
  The `tonhoehe` Mix input blends the dry signal, delayed by the half window (15 ms), so wet and dry stay in time.
* Delays: one `leitung` per side (up to 600 ms), fed by the mono sum of the strip. The time is either the knob (milliseconds) or, with
  Tempo sync on, the knob picks one of eight note lengths (1, 2, 3, 4, 6, 8, 12, 16 sixteenths) at the Tempo knob. The feedback of both
  lines is added to the input of ONE section chosen by the destination knob (Input, Gate, Comp, Squash), so it passes the rest of the
  strip before it reaches the delay again: through the gate it gives gated repeats, through the compressors ducked ones. The loop is legal
  because it runs through a `leitung`; the line clamps at +-4. Both lines hear the same input, so their feedbacks add up in the loop: each
  feedback knob stops at +-0.475, which keeps the summed loop gain of the two lines at or below 0.95.

Loop gain (fixed 2026-12-05: the factory preset "Vocal Throw" held its echo for 12 bars). The lines are only half of the loop, the strip is
the other half. A make-up gain inside the loop (Input gain +12 dB, Comp makeup +24 dB, Squash makeup +30 dB, an EQ band at +24 dB) multiplies
the fed back signal on every round trip: 0.8 of feedback and +3 dB of comp make-up made a loop gain of 1.13, so the echo grew until the
compressor held it at a steady level. The feedback that enters in front of a section is therefore divided by the largest gain the sections
behind it can add (`ausgleich_knopf`, `ausgleich_wenn`): 1 / max(1, gain) for Input gain, for Comp makeup and Squash makeup (each only while
its section is on) and for every EQ band that is on (and the EQ with it). Gate, de-esser, compressor, squash, saturation and an EQ at 0 dB
add no gain, so the loop gain of the whole path stays at or below 0.95 at every setting, also with the compressors fully released.
The EQ bands are the exception to "add no gain" only through their resonance: a bell peaks exactly at its gain knob, but an RBJ shelf with a
high Q overshoots its nominal gain at the corner (about a * Q, also at negative gain, where the compensation does nothing). So the Q knob of
the two shelves (bands 1 and 5) stops at 0.8, where the peak is at most 0.2 dB above max(0 dB, gain); the bells keep Q up to 18. With all
make-ups at 0 dB nothing changes; a boost inside the loop shortens the repeats by that boost instead of building them up.
"""
import pathlib

from build_channel_strip import Bau, BAENDER, DE_BREITE, GATE_STEIGUNG, GATE_TIEFE_DB, GATE_VERSATZ, schalter_knopf
from build_modulation import graph, knob, panel, schreibe, wahl_steuerung

HIER = pathlib.Path(__file__).parent
NAME = "fx-kanalzug-gross"
SIXTEENTEL = [1, 2, 3, 4, 6, 8, 12, 16]   # note lengths in sixteenths picked by the time knob with Tempo sync on
DETUNE_CENT = 30.0       # Size 100 % = 30 cents per voice (chosen)
DETUNE_FENSTER = 30.0    # window of the voices in ms; the dry path is delayed by half of it
DEPTH_MS = 30.0          # Depth 100 % = right voice delayed by 30 ms (chosen)
FB_MAX = 0.95   # the largest summed loop gain of the two lines
FB_LINIE = FB_MAX / 2   # the range of one feedback knob
DEST = ["Input", "Gate", "Comp", "Squash"]

# Knob numbers (contiguous; the rebuild document's 64 minus the two side chain switches and the knee)
K_IN, K_POL = 1, 2
K_GATE, K_GTH, K_GREL = 3, 4, 5
K_COMP, K_CTH, K_CRATIO, K_CATT, K_CREL, K_CMAKE, K_SAT = 6, 7, 8, 9, 10, 11, 12
K_DEESS, K_DEFREQ = 13, 14
K_SQ, K_STH, K_SRATIO, K_SATT, K_SREL, K_SMAKE, K_BASS = 15, 16, 17, 18, 19, 20, 21
K_EQ = 22
def k_band(b):   # b = 0..4: on, freq, gain, Q
    return 23 + 4 * b
K_MP, K_MSIZE, K_MWIDTH, K_MDEPTH, K_MMIX = 43, 44, 45, 46, 47
K_DEL, K_TL, K_TR, K_LL, K_LR, K_FL, K_FR, K_PL, K_PR, K_SYNC, K_BPM, K_DEST = 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59
K_OUT, K_TRAFO = 60, 61

NAMEN = {K_IN: "Input gain", K_POL: "Invert phase", K_GATE: "Gate on", K_GTH: "Gate threshold", K_GREL: "Gate release",
         K_COMP: "Comp on", K_CTH: "Comp threshold", K_CRATIO: "Comp ratio", K_CATT: "Comp attack", K_CREL: "Comp release",
         K_CMAKE: "Comp makeup", K_SAT: "Saturate", K_DEESS: "De-ess on", K_DEFREQ: "De-ess freq",
         K_SQ: "Squash on", K_STH: "Squash threshold", K_SRATIO: "Squash ratio", K_SATT: "Squash attack", K_SREL: "Squash release",
         K_SMAKE: "Squash makeup", K_BASS: "Bass cut", K_EQ: "EQ on",
         K_MP: "Detune on", K_MSIZE: "Detune size", K_MWIDTH: "Detune width", K_MDEPTH: "Detune depth", K_MMIX: "Detune mix",
         K_DEL: "Delays on", K_TL: "Delay L time", K_TR: "Delay R time", K_LL: "Delay L level", K_LR: "Delay R level",
         K_FL: "Delay L feedback", K_FR: "Delay R feedback", K_PL: "Delay L pan", K_PR: "Delay R pan", K_SYNC: "Tempo sync",
         K_BPM: "Tempo", K_DEST: "Feedback to", K_OUT: "Output gain", K_TRAFO: "Transformer"}
for _b, (_i, _t, *_r) in enumerate(BAENDER):
    NAMEN[k_band(_b)], NAMEN[k_band(_b) + 1] = f"{_t} on", f"{_t} freq"
    NAMEN[k_band(_b) + 2], NAMEN[k_band(_b) + 3] = f"{_t} gain", f"{_t} Q"


def ratio_tabelle(hoechst):
    """The eight `funktion` values (slope 1 - 1/ratio) at eight equal steps of a geometric 1..`hoechst` ratio knob."""
    return [round(1.0 - hoechst ** (-i / 7.0), 5) for i in range(8)]


def gain_knopf(g, nr, kid, lo, hi, mitte=0.0):
    """a dB knob: the display regler (dB) and the linear gain regler (geometric halves around 1); returns the linear port"""
    g.anzeige(nr, f"{kid}_db", min=lo, max=hi, mitte=mitte)
    return g.regler(nr, f"{kid}_lin", min=10 ** (lo / 20), max=10 ** (hi / 20), log=1, mitte=10 ** (mitte / 20))


Q_SHELF_MAX = 0.8   # top of the Q knob of a shelf band, see the loop gain note in the header

EINS_UND_WENIG = 1.00001   # a `regler` with `mitte` needs min != mitte: the flat lower half runs from 1.00001 to 1


def ausgleich_knopf(g, nr, kid, hoch_db):
    """the factor 1 / max(1, gain) of a dB knob with 0 dB at its centre and `hoch_db` at its top: flat 1 on the lower half, then geometric
    down to 10 ** (-hoch_db / 20), the same shape as the linear gain of the knob, so above the centre it cancels that gain exactly"""
    return g.regler(nr, kid, min=EINS_UND_WENIG, max=10 ** (-hoch_db / 20), log=1, mitte=1.0)


def ausgleich_wenn(g, kid, faktor, an):
    """`faktor` while the switch signal `an` is 1, 1 while it is 0"""
    g.knoten(f"{kid}_m1", "add", b=-1.0)
    g.kante(faktor, f"{kid}_m1.a")
    t = g.mul(f"{kid}_t", f"{kid}_m1.aus", an)
    g.knoten(kid, "add", b=1.0)
    g.kante(t, f"{kid}.a")
    return f"{kid}.aus"


def summe(g, kid, a, b=None):
    """an `add` of a and b; without b the `.b` port stays free for an edge added later (the feedback)"""
    g.knoten(kid, "add")
    g.kante(a, f"{kid}.a")
    if b is not None:
        g.kante(b, f"{kid}.b")
    return f"{kid}.aus"


def kanalzug_gross():
    g = Bau()
    # ------------------------------------------------------------------------------------------------------ feedback destinations
    # `rueck[i]` is the feedback signal (mono) that enters the strip in front of section i: 0 input gain, 1 gate, 2 compressor, 3 squash.
    # The signal itself is defined further down (it needs the delay lines); the edges into the entry sums are added there.
    # --------------------------------------------------------------------------------------------------------------- input
    g.anzeige(K_IN, "gain_db", min=-60, max=12, mitte=0)
    gain_lin = g.regler(K_IN, "gain_lin", min=0.001, max=3.981072, log=1, mitte=1)
    g.knoten("pol", "wahl", n=3, e1=1, e2=1, e3=-1, blende=5)
    g.regler_in(K_POL, "pol.wahl")
    g.knoten("pol_g", "mul")
    g.kante(gain_lin, "pol_g.a")
    g.kante("pol.aus", "pol_g.b")
    ein_summe = {}
    eing = []
    for s, c in enumerate("lr"):
        ein_summe[c] = summe(g, f"e0_{c}", f"ein.{c}")   # the feedback edge into `.b` is added below
        eing.append(g.mul(f"in_{c}", ein_summe[c], "pol_g.aus"))
    eing = tuple(eing)

    # ---------------------------------------------------------------------------------------------------------------- gate
    gate_an, gate_aus = g.schalter(K_GATE, "gate")
    g.regler(K_GTH, "gth", min=-55, max=0, mitte=-40)
    g.knoten("gth_blk", "add", b=-GATE_VERSATZ)
    g.kante("gth.aus", "gth_blk.a")
    g.regler(K_GREL, "grel", min=5, max=500, log=1, mitte=100)
    dampf = 10 ** (-GATE_TIEFE_DB / 20)
    g.knoten("gate", "kennlinie", funktion=GATE_STEIGUNG, knie=0, attack=0.5, gain_max=GATE_TIEFE_DB, daempf_max=1, key=1)
    gin = tuple(summe(g, f"e1_{c}", eing[s]) for s, c in enumerate("lr"))
    for s, c in enumerate("lr"):
        g.knoten(f"gate_vor_{c}", "mul", b=dampf)
        g.kante(gin[s], f"gate_vor_{c}.a")
        g.kante(f"gate_vor_{c}.aus", f"gate.{c}")
        g.kante(gin[s], f"gate.k{c}")
    g.kante("gth_blk.aus", "gate.schwelle")
    g.kante("grel.aus", "gate.release")
    nach_gate = g.blende("gate_mix", gin, ("gate.l", "gate.r"), gate_an, gate_aus)

    # ------------------------------------------------------------------------------------------------------------ compressor
    comp_an, comp_aus = g.schalter(K_COMP, "comp")
    g.regler(K_CTH, "cth", min=-60, max=0, mitte=-24)
    g.anzeige(K_CRATIO, "cratio", min=1, max=20, log=1)
    g.regler(K_CATT, "catt", min=0.1, max=50, log=1, mitte=10)
    g.regler(K_CREL, "crel", min=5, max=500, log=1, mitte=120)
    make_lin = gain_knopf(g, K_CMAKE, "cmake", -24, 24)
    g.knoten("cslope", "wahl", n=8, modus=1, **{f"e{i + 1}": v for i, v in enumerate(ratio_tabelle(20.0))})
    g.regler_in(K_CRATIO, "cslope.wahl")
    g.knoten("comp", "kennlinie", knie=6, daempf_max=40, gain_max=0)
    g.kante("cslope.aus", "comp.funktion")
    g.kante("cth.aus", "comp.schwelle")
    g.kante("catt.aus", "comp.attack")
    g.kante("crel.aus", "comp.release")
    cin = tuple(summe(g, f"e2_{c}", nach_gate[s]) for s, c in enumerate("lr"))
    for s, c in enumerate("lr"):
        g.kante(cin[s], f"comp.{c}")
    cm = tuple(g.mul(f"cmake_{c}", f"comp.{c}", make_lin) for c in "lr")
    comp_ag = ausgleich_wenn(g, "ag_comp", ausgleich_knopf(g, K_CMAKE, "cmake_ag", 24), comp_an)

    de_an, de_aus = g.schalter(K_DEESS, "deess")
    g.regler(K_DEFREQ, "defreq", min=4000, max=9000)
    g.knoten("def1", "mul", b=1 / DE_BREITE)
    g.knoten("def2", "mul", b=DE_BREITE)
    g.kante("defreq.aus", "def1.a")
    g.kante("defreq.aus", "def2.a")
    g.knoten("deess", "kennlinie", funktion=0.9, schwelle=-38, knie=6, attack=0.5, release=30, daempf_max=18, gain_max=0)
    for s, c in enumerate("lr"):
        g.knoten(f"dx_{c}", "kreuz", baender=3)
        g.kante(cm[s], f"dx_{c}.x")
        g.kante("def1.aus", f"dx_{c}.fc1")
        g.kante("def2.aus", f"dx_{c}.fc2")
        g.kante(f"dx_{c}.mid", f"deess.{c}")
    ds = []
    for s, c in enumerate("lr"):
        g.knoten(f"dsum_{c}", "add")
        g.kante(f"dx_{c}.lo", f"dsum_{c}.a")
        g.kante(f"dx_{c}.hi", f"dsum_{c}.b")
        g.kante(f"deess.{c}", f"dsum_{c}.c")
        ds.append(f"dsum_{c}.aus")
    nach_de = g.blende("deess_mix", cm, tuple(ds), de_an, de_aus)

    sat_an, sat_aus = g.schalter(K_SAT, "sat")
    sat = []
    for s, c in enumerate("lr"):
        g.knoten(f"sat_{c}", "saett")
        g.kante(nach_de[s], f"sat_{c}.x")
        sat.append(f"sat_{c}.aus")
    nach_sat = g.blende("sat_mix", nach_de, tuple(sat), sat_an, sat_aus)
    nach_comp = g.blende("comp_mix", cin, nach_sat, comp_an, comp_aus)

    # ------------------------------------------------------------------------------------------------------------- squash
    sq_an, sq_aus = g.schalter(K_SQ, "squash")
    g.regler(K_STH, "sth", min=-50, max=0, mitte=-20)
    g.anzeige(K_SRATIO, "sratio", min=1, max=100, log=1)
    g.regler(K_SATT, "satt", min=0.1, max=50, log=1, mitte=3)
    g.regler(K_SREL, "srel", min=5, max=500, log=1, mitte=80)
    smake = gain_knopf(g, K_SMAKE, "smake", -30, 30)
    g.regler(K_BASS, "bass", min=20, max=1000, log=1, mitte=120)
    g.knoten("sslope", "wahl", n=8, modus=1, **{f"e{i + 1}": v for i, v in enumerate(ratio_tabelle(100.0))})
    g.regler_in(K_SRATIO, "sslope.wahl")
    g.knoten("squash", "kennlinie", knie=3, daempf_max=40, gain_max=0, key=1)
    g.kante("sslope.aus", "squash.funktion")
    g.kante("sth.aus", "squash.schwelle")
    g.kante("satt.aus", "squash.attack")
    g.kante("srel.aus", "squash.release")
    sin = tuple(summe(g, f"e3_{c}", nach_comp[s]) for s, c in enumerate("lr"))
    for s, c in enumerate("lr"):
        g.knoten(f"skey_{c}", "svf", pole=2, reso=0)   # the bass cut: a high-pass in the key path only
        g.kante(sin[s], f"skey_{c}.x")
        g.kante("bass.aus", f"skey_{c}.cutoff")
        g.kante(sin[s], f"squash.{c}")
        g.kante(f"skey_{c}.hp", f"squash.k{c}")
    sm = tuple(g.mul(f"smake_{c}", f"squash.{c}", smake) for c in "lr")
    squash_ag = ausgleich_wenn(g, "ag_squash", ausgleich_knopf(g, K_SMAKE, "smake_ag", 30), sq_an)
    nach_sq = g.blende("squash_mix", sin, sm, sq_an, sq_aus)

    # ---------------------------------------------------------------------------------------------------------------- EQ
    eq_an, _ = g.schalter(K_EQ, "eqon")
    eq_ag = []   # per band 1 / max(1, gain) while the band and the EQ are on
    qa = {"id": "eqa", "art": "eq"}
    qb = {"id": "eqb", "art": "eq"}
    for b, (sid, titel, typ, f0, f1, fm, qm) in enumerate(BAENDER):
        nr = k_band(b)
        an, _aus = g.schalter(nr, f"b{b + 1}on")
        g.regler(nr + 1, f"f{b + 1}", min=f0, max=f1, log=1, mitte=fm)
        g.regler(nr + 2, f"g{b + 1}", min=-24, max=24, mitte=0)
        # a shelf's Q stops at 0.8: the shelf prototype is monotone up to 0.707 and at 0.8 its corner overshoots max(0 dB, nominal gain) by
        # at most 0.2 dB over the whole gain range (computed on the analog prototype), which the 0.95 margin of the loop absorbs; at 1 it is
        # 1.1 dB and at 18 about +19 dB at -6 dB gain
        g.regler(nr + 3, f"q{b + 1}", min=0.5, max=Q_SHELF_MAX if typ != 1 else 18, log=1, mitte=qm)
        both = g.mul(f"bon{b + 1}", an, eq_an)
        gm = g.mul(f"bg{b + 1}", f"g{b + 1}.aus", both)
        eq_ag.append(ausgleich_wenn(g, f"ag_b{b + 1}", ausgleich_knopf(g, nr + 2, f"g{b + 1}_ag", 24), both))
        ziel, i = (qa, b + 1) if b < 4 else (qb, 1)
        ziel[f"t{i}"] = typ
        g.kante(f"f{b + 1}.aus", f"{ziel['id']}.f{i}")
        g.kante(gm, f"{ziel['id']}.g{i}")
        g.kante(f"q{b + 1}.aus", f"{ziel['id']}.q{i}")
    g.kn += [qa, qb]
    for s, c in enumerate("lr"):
        g.kante(nach_sq[s], f"eqa.{c}")
        g.kante(f"eqa.{c}", f"eqb.{c}")
    streifen = ("eqb.l", "eqb.r")   # the strip's output: the two parallel branches read it

    # ---------------------------------------------------------------------------------------------------------------- detune
    mp_an, mp_aus = g.schalter(K_MP, "mp")
    g.anzeige(K_MSIZE, "msize", min=0, max=1)
    g.regler(K_MSIZE, "mcent", min=0, max=DETUNE_CENT)
    g.regler(K_MWIDTH, "mwidth", min=0, max=1)
    g.regler(K_MDEPTH, "mdepth", min=0, max=1)
    g.regler(K_MMIX, "mmix", min=0, max=1)
    g.knoten("mcent_neg", "mul", b=-1)
    g.kante("mcent.aus", "mcent_neg.a")
    # delay of the right voice: Depth * Mix * 30 ms
    dm = g.mul("mdm", "mdepth.aus", "mmix.aus")
    g.knoten("mdz", "mul", b=DEPTH_MS)
    g.kante(dm, "mdz.a")
    g.knoten("mdl", "leitung", max=40, glatt=30)
    g.kante(streifen[1], "mdl.x")
    g.kante("mdz.aus", "mdl.zeit")
    for kid, quelle, cent in (("mva", streifen[0], "mcent.aus"), ("mvb", "mdl.aus", "mcent_neg.aus")):
        g.knoten(kid, "tonhoehe", koepfe=2, deglitch=1, fenster=DETUNE_FENSTER)
        g.kante(quelle, f"{kid}.x")
        g.kante(cent, f"{kid}.cent")
        g.kante("mmix.aus", f"{kid}.mix")
    # width seen by the pan block: 1 - Mix * (1 - Width)
    g.knoten("mw_n", "mul", b=-1)
    g.kante("mmix.aus", "mw_n.a")
    g.knoten("mw_i", "add", b=1)
    g.kante("mw_n.aus", "mw_i.a")
    mw = g.mul("mw_m", "mmix.aus", "mwidth.aus")
    breite = summe(g, "mw_b", "mw_i.aus", mw)
    g.knoten("mpan", "pan")
    g.kante("mva.aus", "mpan.l")
    g.kante("mvb.aus", "mpan.r")
    g.kante(breite, "mpan.breite")
    nach_mp = g.blende("mp_bl", streifen, ("mpan.l", "mpan.r"), mp_an, mp_aus)

    # --------------------------------------------------------------------------------------------------------------- delays
    del_an, _ = g.schalter(K_DEL, "del")
    sync_an, sync_aus = g.schalter(K_SYNC, "sync")
    g.anzeige(K_BPM, "bpm", min=20, max=300, log=1, mitte=120)
    g.regler(K_BPM, "sx", min=750, max=50, log=1, mitte=125)   # milliseconds of one sixteenth at the Tempo knob
    g.knoten("tmono", "add")
    g.kante(streifen[0], "tmono.a")
    g.kante(streifen[1], "tmono.b")
    g.knoten("tin", "mul", b=0.5)
    g.kante("tmono.aus", "tin.a")
    seiten = []
    for c, nt, nl, nf, np in (("l", K_TL, K_LL, K_FL, K_PL), ("r", K_TR, K_LR, K_FR, K_PR)):
        g.regler(nt, f"t{c}", min=2, max=600, log=1, mitte=250)
        g.knoten(f"stp_{c}", "wahl", n=8, blende=20, **{f"e{i + 1}": float(v) for i, v in enumerate(SIXTEENTEL)})
        g.regler_in(nt, f"stp_{c}.wahl")
        takt_ms = g.mul(f"tk_{c}", f"stp_{c}.aus", "sx.aus")
        zeit = summe(g, f"tz_{c}", g.mul(f"tf_{c}", f"t{c}.aus", sync_aus), g.mul(f"ts_{c}", takt_ms, sync_an))
        g.knoten(f"dl_{c}", "leitung", max=600, glatt=40)
        g.kante("tin.aus", f"dl_{c}.x")
        g.kante(zeit, f"dl_{c}.zeit")
        g.anzeige(nl, f"l{c}_db", min=-100, max=0, mitte=-12)
        lvl = g.regler(nl, f"l{c}_lin", min=1e-5, max=1, log=1, mitte=0.25)
        g.regler(nf, f"f{c}x", min=-FB_LINIE, max=FB_LINIE)
        g.regler(np, f"p{c}x", min=-1, max=1)
        nass = g.mul(f"dw_{c}", f"dl_{c}.aus", lvl)
        g.knoten(f"dp_{c}", "pan")
        g.kante(nass, f"dp_{c}.x")
        g.kante(f"p{c}x.aus", f"dp_{c}.pan")
        seiten.append(c)
    dl_l = summe(g, "dsl", "dp_l.l", "dp_r.l")
    dl_r = summe(g, "dsr", "dp_l.r", "dp_r.r")
    dly = (g.mul("dly_l", dl_l, del_an), g.mul("dly_r", dl_r, del_an))
    # the feedback: both lines, each by its own amount, only while the delays are on; into the chosen section only
    fl = g.mul("fbl", "dl_l.aus", "flx.aus")
    fr = g.mul("fbr", "dl_r.aus", "frx.aus")
    rueck = g.mul("rueck", summe(g, "fbs", fl, fr), del_an)
    # the gain the sections behind the entry can add, undone on the way in (see the header): Input sees all, Gate and Comp the make-ups
    # of Comp, Squash and the EQ, Squash the make-up of Squash and the EQ
    ag_eq = eq_ag[0]
    for b in range(1, 5):
        ag_eq = g.mul(f"ag_eq{b + 1}", ag_eq, eq_ag[b])
    ag_3 = g.mul("ag_s3", squash_ag, ag_eq)
    ag_12 = g.mul("ag_s12", comp_ag, ag_3)
    ag_0 = g.mul("ag_s0", ausgleich_knopf(g, K_IN, "gain_ag", 12), ag_12)
    ausgleich = [ag_0, ag_12, ag_12, ag_3]
    for i in range(4):
        g.knoten(f"dest{i}", "wahl", n=4, blende=20, **{f"e{j + 1}": 1.0 if j == i else 0.0 for j in range(4)})
        g.regler_in(K_DEST, f"dest{i}.wahl")
        fb = g.mul(f"rk{i}", g.mul(f"rkg{i}", rueck, ausgleich[i]), f"dest{i}.aus")
        for c in "lr":
            g.kante(fb, f"e{i}_{c}.b")
    summen = (summe(g, "xo_l", nach_mp[0], dly[0]), summe(g, "xo_r", nach_mp[1], dly[1]))

    # -------------------------------------------------------------------------------------------------------------- output
    g.anzeige(K_OUT, "out_db", min=-60, max=12, mitte=0)
    out_lin = g.regler(K_OUT, "out_lin", min=0.001, max=3.981072, log=1, mitte=1)
    trafo_an = g.regler(K_TRAFO, "trafo", min=0, max=1)
    trafo_aus = g.regler(K_TRAFO, "trafo_aus", min=1, max=0)
    zurueck = 10 ** (-3 / 20)
    pegel = tuple(g.mul(f"out_{c}", summen[s], out_lin) for s, c in enumerate("lr"))
    tr = []
    for s, c in enumerate("lr"):
        g.knoten(f"tr_{c}", "saett", antrieb=3)
        g.kante(pegel[s], f"tr_{c}.x")
        g.knoten(f"trz_{c}", "mul", b=zurueck)
        g.kante(f"tr_{c}.aus", f"trz_{c}.a")
        tr.append(f"trz_{c}.aus")
    fertig = g.blende("trafo_mix", pegel, tuple(tr), trafo_an, trafo_aus)
    g.knoten("aus", "ausgang")
    g.kante(fertig[0], "aus.l")
    g.kante(fertig[1], "aus.r")
    return graph(NAME, NAMEN, g.kn, g.ka)


def panel_gross():
    sek = [
        {"id": "input", "title": "INPUT", "cols": 2, "controls": [
            knob("in_gain", "Gain", K_IN, "db"), schalter_knopf("in_pol", "Invert", K_POL, 0)]},
        {"id": "gate", "title": "GATE", "cols": 3, "controls": [
            schalter_knopf("g_on", "On", K_GATE, 0), knob("g_th", "Threshold", K_GTH, "db"), knob("g_rel", "Release", K_GREL, "ms")]},
        {"id": "comp", "title": "COMPRESSOR", "cols": 4, "controls": [
            schalter_knopf("c_on", "On", K_COMP, 1), knob("c_th", "Threshold", K_CTH, "db"),
            knob("c_ratio", "Ratio", K_CRATIO, "raw", unit=":1"), knob("c_make", "Makeup", K_CMAKE, "db"),
            knob("c_att", "Attack", K_CATT, "ms"), knob("c_rel", "Release", K_CREL, "ms"),
            schalter_knopf("c_sat", "Saturate", K_SAT, 0)]},
        {"id": "deess", "title": "DE-ESS", "cols": 2, "controls": [
            schalter_knopf("d_on", "On", K_DEESS, 0), knob("d_freq", "Freq", K_DEFREQ, "hz")]},
        {"id": "squash", "title": "SQUASH", "cols": 4, "controls": [
            schalter_knopf("s_on", "On", K_SQ, 0), knob("s_th", "Threshold", K_STH, "db"),
            knob("s_ratio", "Ratio", K_SRATIO, "raw", unit=":1"), knob("s_make", "Makeup", K_SMAKE, "db"),
            knob("s_att", "Attack", K_SATT, "ms"), knob("s_rel", "Release", K_SREL, "ms"),
            knob("s_bass", "Bass cut", K_BASS, "hz", default=0)]},
    ]
    eq = [{"id": "eq", "title": "EQ", "cols": 1, "controls": [schalter_knopf("e_on", "On", K_EQ, 1)]}]
    for b, (sid, titel, *_r) in enumerate(BAENDER):
        nr = k_band(b)
        eq.append({"id": sid, "title": titel.upper(), "cols": 1, "controls": [
            schalter_knopf(f"{sid}_on", "On", nr, 1), knob(f"{sid}_f", "Freq", nr + 1, "hz"),
            knob(f"{sid}_g", "Gain", nr + 2, "db"), knob(f"{sid}_q", "Q", nr + 3, "raw", einheitlos=True)]})
    det = [{"id": "detune", "title": "DETUNE", "cols": 5, "controls": [
        schalter_knopf("m_on", "On", K_MP, 0), knob("m_size", "Size", K_MSIZE, "percent"),
        knob("m_width", "Width", K_MWIDTH, "percent"), knob("m_depth", "Depth", K_MDEPTH, "percent"),
        knob("m_mix", "Mix", K_MMIX, "percent", default=0.5)]}]
    dly = [
        {"id": "delays", "title": "DELAYS", "cols": 2, "controls": [
            schalter_knopf("y_on", "On", K_DEL, 0), schalter_knopf("y_sync", "Tempo sync", K_SYNC, 0),
            knob("y_bpm", "Tempo", K_BPM, "raw", unit=" BPM"),
            wahl_steuerung("y_dest", "Feedback to", K_DEST, DEST, default=0)]},
        {"id": "dl", "title": "DELAY L", "cols": 2, "controls": [
            knob("l_time", "Time", K_TL, "ms"), knob("l_level", "Level", K_LL, "db"),
            knob("l_fb", "Feedback", K_FL, "percent"), knob("l_pan", "Pan", K_PL, "raw", einheitlos=True)]},
        {"id": "dr", "title": "DELAY R", "cols": 2, "controls": [
            knob("r_time", "Time", K_TR, "ms"), knob("r_level", "Level", K_LR, "db"),
            knob("r_fb", "Feedback", K_FR, "percent"), knob("r_pan", "Pan", K_PR, "raw", einheitlos=True)]},
    ]
    aus = [{"id": "out", "title": "OUTPUT", "cols": 2, "controls": [
        knob("o_gain", "Gain", K_OUT, "db"), knob("o_trafo", "Transformer", K_TRAFO, "percent", default=0)]}]
    layout = [["input", "gate", "comp", "deess"], ["squash", "detune", "out"], [s["id"] for s in eq], ["delays", "dl", "dr"]]
    return panel(NAME, "Channel Strip XL", layout, sek + eq + det + dly + aus)


GERAETE = {NAME: (kanalzug_gross, panel_gross)}


def main():
    for name, (fg, fp) in GERAETE.items():
        g, p = fg(), fp()
        schreibe(HIER / "demos" / f"{name}.json", g)
        schreibe(HIER / "paneele" / f"{name}.json", p)
        print(f"wrote {name}: {len(g['knoten'])} nodes, {len(g['kanten'])} edges, {len(NAMEN)} knobs")


if __name__ == "__main__":
    main()
