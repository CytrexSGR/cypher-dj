#!/usr/bin/env python3
"""Builds the Drive Stage device `fx-zerrstufe` from existing blocks, with its front panel.

Signal path, per channel and stereo linked where a block needs one control signal:

    In gain -> octave layer (mono sum shifted -12 and +12 st, added to both sides) -> Grit (low shelf, `eq`)
      -> Sustain, pre zone (`kennlinie` as compressor + make-up) -> Drive (`saett`, with the Sag bias and ceiling) -> DC block
      -> Sustain, post zone (second `kennlinie` + make-up) -> three band tone (`eq`) -> Mix with the clean signal
      -> Gate (gain from a detector on the device input) -> Out gain -> output soft clip at +12 dBFS

Knobs (the ranges the source document does not give are chosen, see the device document):
    k1  Mix           0 .. 1 (clean .. dirty), start 0.8
    k2  Drive         0 .. 1 -> 0 .. 40 dB of gain into the saturator, with a level trim of -0.45 dB per dB, start 0.4
    k3  Sustain       -1 .. +1, middle 0; negative = compressor before the Drive, positive = after it; the size sets the amount; start 0 (neutral)
    k4  Sag           0 .. 1 (0 = off): a slow envelope of the load moves the saturator bias and lowers its ceiling
    k5  Octave down   0 .. 1 level of the signal one octave down (mono sum, added before the saturator)
    k6  Octave up     0 .. 1 level of the signal one octave up
    k7  Grit          0 .. +12 dB low shelf at 150 Hz before the saturator
    k8  Gate          0 / 1, start 1
    k9  Gate attack   0 / 1 = Slow (50 ms) / Fast (5 ms), start Fast
    k10 Threshold     -60 .. 0 dBFS, start -50 (read on the device input)
    k11 Bass          -15 .. +15 dB, low shelf at 120 Hz
    k12 Mids          -15 .. +15 dB, bell, Q 0.9
    k13 Mids freq     200 .. 8000 Hz (log), middle 1000
    k14 Treble        -15 .. +15 dB, high shelf at 3.5 kHz
    k15 In            -60 .. +12 dB
    k16 Out           -60 .. +12 dB

Run after changing the tables:  python3 build_zerrstufe.py   (writes demos/ and paneele/, deterministic).
"""
import math
import pathlib

from build_modulation import graph, knob, panel, regler, schreibe, wahl_steuerung

HIER = pathlib.Path(__file__).parent
NAME = "fx-zerrstufe"
DB_ZU_ST = 1.9931535       # semitones per dB: `transponiere` with hz 1 is a gain of 10^(dB/20)
DRIVE_DB = 40.0            # drive gain at knob 1
TRIM_PRO_DB = -0.45        # level trim per dB of drive gain (see the device document: keeps a -12 dBFS sine within about 5 dB)
SUS_SCHARF_DB = 40.0       # drive of the comparator that splits Sustain into its zones: 40 dB, so the split is sharp within +-0.03
SUSTAIN_F = 0.9            # slope code of the compressors at full Sustain (ratio 10:1)
PRE_SCHWELLE = -36.0       # compressor thresholds (dBFS) and make-up at full Sustain (dB); chosen so a -12 dBFS sine keeps its level
PRE_MAKEUP = 20.0
POST_SCHWELLE = -24.0
POST_MAKEUP = 13.0
SAG_BIAS = 1.0             # bias of the saturator at full Sag, as a share of the followed input level
SAG_DECKE = 0.6            # ceiling drop at full Sag and full load
GATE_SCHARF_DB = 20.0      # the gate comparison is a tanh of 10 x (level / threshold - 1)
GATE_LANGSAM, GATE_SCHNELL = 50.0, 5.0

# (nr, id, panel label, regler values, format); the starts are knob positions computed from physical values by `pos`
K = [
    (1, "mix", "Mix", dict(min=0, max=1), 0.8),
    (2, "drive", "Drive", dict(min=0, max=1), 0.4),
    (3, "sus", "Sustain", dict(min=-1, max=1, mitte=0), 0.0),
    (4, "sag", "Sag", dict(min=0, max=1), 0.0),
    (5, "odn", "Octave down", dict(min=0, max=1), 0.0),
    (6, "oup", "Octave up", dict(min=0, max=1), 0.0),
    (7, "grit", "Grit", dict(min=0, max=12), 0.0),
    (8, "gate", "Gate", dict(min=0, max=1, rastet=1), 1.0),
    (9, "gatt", "Gate attack", dict(min=0, max=1, rastet=1), 1.0),
    (10, "thr", "Threshold", dict(min=-60, max=0), -50.0),
    (11, "bass", "Bass", dict(min=-15, max=15), 0.0),
    (12, "mids", "Mids", dict(min=-15, max=15), 0.0),
    (13, "midf", "Mids freq", dict(min=200, max=8000, log=1, mitte=1000), 1000.0),
    (14, "treb", "Treble", dict(min=-15, max=15), 0.0),
    (15, "ein", "In", dict(min=-60, max=12, mitte=0), 0.0),
    (16, "aus", "Out", dict(min=-60, max=12, mitte=0), 0.0),
]
STUFEN = ("gate", "gatt")


def pos(w, v):
    """knob position 0..1 of the physical value `v` under the regler law of `w` (min, max, log, mitte)"""
    lo, hi, mid = w["min"], w["max"], w.get("mitte")
    f = math.log if w.get("log") else (lambda x: x)
    if mid is None:
        t = (f(v) - f(lo)) / (f(hi) - f(lo))
    elif (v - mid) * (hi - mid) >= 0 and v != lo:
        t = 0.5 + 0.5 * (f(v) - f(mid)) / (f(hi) - f(mid))
    else:
        t = 0.5 * (f(v) - f(lo)) / (f(mid) - f(lo))
    assert -1e-9 <= t <= 1 + 1e-9, (v, w)
    return round(min(max(t, 0.0), 1.0), 6) + 0.0


def reglerknoten():
    out = []
    for nr, kid, _, w, start in K:
        out.append(regler(nr, f"k_{kid}", **dict(w)))   # no `vorgabe`: the start values live in the panel (see `panel_bauen`)
    return out


class B:
    """collects nodes and edges"""

    def __init__(self):
        self.kn, self.kt = [], []

    def n(self, kid, art, **w):
        self.kn.append({"id": kid, "art": art, **w})
        return kid

    def e(self, von, nach):
        self.kt.append({"von": von, "nach": nach})

    def gain(self, kid, db_quelle, vorzeichen=1.0):
        """linear gain of a dB signal: `transponiere` with hz 1 and st = dB * 1.9931535"""
        st = self.n(f"{kid}_st", "mul", b=round(vorzeichen * DB_ZU_ST, 7))
        self.e(db_quelle, f"{st}.a")
        g = self.n(kid, "transponiere", hz=1)
        self.e(f"{st}.aus", f"{g}.st")
        return f"{g}.aus"

    def mul(self, kid, a, b=None, wert=None):
        self.n(kid, "mul", **({} if wert is None else {"b": wert}))
        self.e(a, f"{kid}.a")
        if b is not None:
            self.e(b, f"{kid}.b")
        return f"{kid}.aus"

    def add(self, kid, a, b=None, wert=None):
        self.n(kid, "add", **({} if wert is None else {"b": wert}))
        self.e(a, f"{kid}.a")
        if b is not None:
            self.e(b, f"{kid}.b")
        return f"{kid}.aus"


def zerrstufe():
    namen = {nr: name for nr, _, name, _, _ in K}
    b = B()
    b.kn += [{"id": "ein", "art": "eingang"}] + reglerknoten()
    k = {kid: f"k_{kid}.aus" for _, kid, _, _, _ in K}
    # Sustain is one knob, -1 .. +1. A sharp tanh comparator on its sign splits it into the two zones, each 0 .. 1 and exactly 0 at the middle:
    # post = s for s > 0, pre = -s for s < 0
    b.n("sus_k", "konst", wert=SUS_SCHARF_DB)
    b.n("sus_sg", "saett")
    b.e(k["sus"], "sus_sg.x")
    b.e("sus_k.aus", "sus_sg.antrieb")
    sus_h = b.add("sus_h", b.mul("sus_hm", "sus_sg.aus", wert=0.5), wert=0.5)     # 0 below the middle .. 1 above
    sus_post = b.mul("sus_post", k["sus"], sus_h)
    sus_pre = b.mul("sus_pre", k["sus"], b.add("sus_hn", sus_h, wert=-1))
    ausgang = b.n("aus", "ausgang")

    # ---- In gain
    gin = b.gain("gin", k["ein"])
    a = {s: b.mul(f"a{s}", f"ein.{s}", gin) for s in "lr"}

    # ---- octave layer: the mono sum shifted down and up, levelled by knobs 5 and 6, added to both sides before the saturator
    mono = b.mul("mono", b.add("mono_s", a["l"], a["r"]), wert=0.5)
    b.n("odn_t", "tonhoehe", st=-12, fenster=40, koepfe=2, deglitch=1, mix=1)
    b.n("oup_t", "tonhoehe", st=12, fenster=25, koepfe=2, deglitch=1, mix=1)
    b.e(mono, "odn_t.x")
    b.e(mono, "oup_t.x")
    okt = b.add("okt", b.mul("odn_p", "odn_t.aus", k["odn"]), b.mul("oup_p", "oup_t.aus", k["oup"]))
    v = {s: b.add(f"v{s}", a[s], okt) for s in "lr"}

    # ---- Grit: a low shelf in front of the saturator
    b.n("grit_eq", "eq", t1=2, f1=150, q1=0.707)
    b.e(v["l"], "grit_eq.l")
    b.e(v["r"], "grit_eq.r")
    b.e(k["grit"], "grit_eq.g1")

    # ---- Sustain, pre zone: a compressor on the signal (no dry/wet), then its make-up
    pre_f = b.mul("pre_f", sus_pre, wert=SUSTAIN_F)
    b.n("pre_k", "kennlinie", schwelle=PRE_SCHWELLE, attack=5, release=150, daempf_max=40, gain_max=0)
    b.e("grit_eq.l", "pre_k.l")
    b.e("grit_eq.r", "pre_k.r")
    b.e(pre_f, "pre_k.funktion")
    pre_m = b.gain("pre_m", b.mul("pre_mdb", sus_pre, wert=PRE_MAKEUP))
    u = {s: b.mul(f"u{s}", f"pre_k.{s}", pre_m) for s in "lr"}

    # ---- Drive: the saturator gain in dB, the level trim, and the Sag
    dd = b.mul("dd", k["drive"], wert=DRIVE_DB)
    trim = b.gain("trim", b.mul("trim_db", k["drive"], wert=round(DRIVE_DB * TRIM_PRO_DB, 6)))
    # Sag: two slow followers (10 ms up, 250 ms down) of the mono sum of the stage input. The raw one moves the bias of the saturator in
    # proportion to the playing level (so a note that decays faster than the follower ends up biased far past its own size: the
    # stage stutters and dies); the saturated one (the load, at most 1) pulls the ceiling down. At Sag 0 the bias is 0 and the ceiling 1.
    sm = b.mul("sag_m", b.add("sag_s", u["l"], u["r"]), wert=0.5)
    b.n("sag_fu", "folger", an=10, ab=250)
    b.e(sm, "sag_fu.x")
    b.n("sag_sat", "saett")
    b.e(sm, "sag_sat.x")
    b.e(dd, "sag_sat.antrieb")
    b.n("sag_f", "folger", an=10, ab=250)
    b.e("sag_sat.aus", "sag_f.x")
    bias = b.mul("sag_bias", b.mul("sag_lu", "sag_fu.aus", k["sag"]), wert=SAG_BIAS)
    last = b.mul("sag_last", "sag_f.aus", k["sag"])
    decke = b.add("sag_decke", b.mul("sag_dm", last, wert=-SAG_DECKE), wert=1)
    ziel = b.mul("sag_ziel", trim, decke)
    d = {}
    for s in "lr":
        x = b.add(f"dx{s}", u[s], bias)
        b.n(f"dsat{s}", "saett")
        b.e(x, f"dsat{s}.x")
        b.e(dd, f"dsat{s}.antrieb")
        b.n(f"dhp{s}", "svf", cutoff=15, reso=0)       # DC block: the Sag bias leaves an offset behind
        b.e(f"dsat{s}.aus", f"dhp{s}.x")
        d[s] = b.mul(f"d{s}", f"dhp{s}.hp", ziel)

    # ---- Sustain, post zone
    post_f = b.mul("post_f", sus_post, wert=SUSTAIN_F)
    b.n("post_k", "kennlinie", schwelle=POST_SCHWELLE, attack=5, release=150, daempf_max=40, gain_max=0)
    b.e(d["l"], "post_k.l")
    b.e(d["r"], "post_k.r")
    b.e(post_f, "post_k.funktion")
    post_m = b.gain("post_m", b.mul("post_mdb", sus_post, wert=POST_MAKEUP))
    w = {s: b.mul(f"w{s}", f"post_k.{s}", post_m) for s in "lr"}

    # ---- three band tone: low shelf, bell with a moving centre, high shelf
    b.n("ton", "eq", t1=2, f1=120, q1=0.707, t2=1, q2=0.9, t3=3, f3=3500, q3=0.707)
    b.e(w["l"], "ton.l")
    b.e(w["r"], "ton.r")
    b.e(k["bass"], "ton.g1")
    b.e(k["midf"], "ton.f2")
    b.e(k["mids"], "ton.g2")
    b.e(k["treb"], "ton.g3")

    # ---- Mix: clean = the input after In gain, dirty = the tone stage
    imx = b.add("imx", b.mul("nmx", k["mix"], wert=-1), wert=1)
    m = {}
    for s in "lr":
        m[s] = b.add(f"m{s}", b.mul(f"mc{s}", a[s], imx), b.mul(f"md{s}", f"ton.{s}", k["mix"]))

    # ---- Gate: the detector reads the device input, the gain acts at the end
    b.n("gfl", "folger", an=1, ab=40)
    b.n("gfr", "folger", an=1, ab=40)
    b.e("ein.l", "gfl.x")
    b.e("ein.r", "gfr.x")
    det = b.mul("g_det", b.add("g_sum", "gfl.aus", "gfr.aus"), wert=0.5)
    inv = b.gain("g_inv", k["thr"], vorzeichen=-1.0)        # 10^(-threshold / 20)
    rel = b.add("g_rel", b.mul("g_ratio", det, inv), wert=-1)     # 0 at the threshold, +1 at twice the threshold level
    b.n("g_k", "konst", wert=GATE_SCHARF_DB)
    b.n("g_sat", "saett")
    b.e(rel, "g_sat.x")
    b.e("g_k.aus", "g_sat.antrieb")
    offen = b.add("g_offen", b.mul("g_half", "g_sat.aus", wert=0.5), wert=0.5)    # 0 closed .. 1 open
    atk = b.add("g_atk", b.mul("g_atk_m", k["gatt"], wert=GATE_SCHNELL - GATE_LANGSAM), wert=GATE_LANGSAM)
    b.n("g_glatt", "folger", ab=100)
    b.e(offen, "g_glatt.x")
    b.e(atk, "g_glatt.an")
    b.n("g_eins", "konst", wert=1)
    b.n("g_wahl", "wahl", n=2, blende=20)
    b.e("g_eins.aus", "g_wahl.e1")
    b.e("g_glatt.aus", "g_wahl.e2")
    b.e(k["gate"], "g_wahl.wahl")
    out = b.gain("g_out", k["aus"])
    gg = b.mul("g_gesamt", "g_wahl.aus", out)

    # ---- Out: the gate and Out gain, then a soft clip at +12 dBFS (4 tanh(x / 4): 0.2 dB down at full scale)
    for s in "lr":
        y = b.mul(f"y{s}", m[s], gg)
        q = b.mul(f"cq{s}", y, wert=0.25)
        b.n(f"cs{s}", "saett")
        b.e(q, f"cs{s}.x")
        b.e(b.mul(f"co{s}", f"cs{s}.aus", wert=4), f"{ausgang}.{s}")
    return namen, b.kn, b.kt


def panel_bauen():
    def vorgabe(kid):
        _, _, _, w, start = next(x for x in K if x[1] == kid)
        return start if kid in STUFEN else pos(w, start)

    def kn(kid, label, fmt, **w):
        nr = next(x[0] for x in K if x[1] == kid)
        return knob(kid, label, nr, fmt, default=vorgabe(kid), **w)

    sek = [
        {"id": "kern", "title": "DRIVE", "cols": 3, "controls": [
            kn("drive", "Drive", "percent"), kn("sus", "Sustain", "raw", einheitlos=True), kn("sag", "Sag", "percent")]},
        {"id": "zufuhr", "title": "FEED", "cols": 3, "controls": [
            kn("odn", "Octave down", "percent"), kn("oup", "Octave up", "percent"), kn("grit", "Grit", "db")]},
        {"id": "ton", "title": "TONE", "cols": 4, "controls": [
            kn("bass", "Bass", "db"), kn("mids", "Mids", "db"), kn("midf", "Mids freq", "hz"), kn("treb", "Treble", "db")]},
        {"id": "tor", "title": "GATE", "cols": 3, "controls": [
            {"id": "gate", "type": "switch", "label": "Gate", "bind": {"param": "k8"}, "default": 1},
            wahl_steuerung("gatt", "Attack", 9, ["Slow", "Fast"], default=1),
            kn("thr", "Threshold", "db")]},
        {"id": "pegel", "title": "LEVEL", "cols": 3, "controls": [
            kn("ein", "In", "db"), kn("mix", "Mix", "percent"), kn("aus", "Out", "db")]},
    ]
    return panel(NAME, "Drive Stage", [["zufuhr", "kern", "ton"], ["tor", "pegel"]], sek)


def main():
    namen, kn, kt = zerrstufe()
    g = graph(NAME, namen, kn, kt)
    schreibe(HIER / "demos" / f"{NAME}.json", g)
    schreibe(HIER / "paneele" / f"{NAME}.json", panel_bauen())
    print(f"wrote {NAME}: {len(g['knoten'])} nodes, {len(g['kanten'])} edges")


if __name__ == "__main__":
    main()
