#!/usr/bin/env python3
"""Builds the Taps device `fx-taps` (a tap delay with chop, pre-delay, spread, taper, width, tone and smear) out of existing Baukasten
blocks, with its front panel.

Run after changing the tables:  python3 build_taps.py   (writes demos/ and paneele/, deterministic).

Signal flow, left to right (the order of chop and pre-delay and of tone and smear is a choice, the rebuild document does not give it):

    in -> chop (gain from the mode) -> pre-delay (leitung) -> multitap (taps, length, spread, taper) -> wet = tap output - its input
       -> width (side swap and mid/side) -> tone (two shelves, a tilt) -> smear (random detune and a small diffusion, cross faded by Slurm)
       -> wet * curve + dry * (1 - Mix) -> out

How the knobs reach the blocks:
* The `multitap` block mixes its own input back in (out = in + mix * wet), so the device takes the wet signal as the block output minus
  the block input and applies its own Mix curve behind tone and smear (the block runs at mix 1).
* Taper: the block rises with a positive taper, the knob follows the rebuild document (negative = fade-up), so one `mul` flips it.
* Width is signed: the block always puts tap 1 on the left and alternates hard; a positive knob swaps the two sides (`wahl`), the size of
  the knob is the mid/side width of a `pan` block behind it (0 = every tap in the centre, 1 = hard alternating).
* Chop mode (0..7: Off, Triangle, Saw, Ramp, Square, Random, Swell, Trigger) picks a gain signal 0..1 in one `wahl` (eight
  candidates). The four wave shapes each have one free lfo and seven lfos locked to the host beat; with Tempo sync on
  the Chop time knob picks the note value, with it off the knob is the rate in Hz. Swell and Trigger are a `funktion` block following a
  level detector (envelope follower into a saturator): Swell rises over the Chop time after every onset, Trigger holds the gate open
  and closes over the Chop time when the signal ends.
* Smear: one `tonhoehe` per side whose detune wanders with a slow random `drift` (depth 40 cent times Slurm), then a small `fdn` for
  diffusion; Slurm cross fades the clean wet signal and the smeared one, so Slurm 0 is exactly the clean taps.
Where the rebuild document has no range the range is chosen, not measured (see docs/presets/devices/GERAET-fx-taps.md).
"""
from build_channel_strip import Bau
from build_modulation import TAKT_BEATS, knob, panel, schreibe, wahl_steuerung
import pathlib

HIER = pathlib.Path(__file__).parent

K_MIX, K_LENGTH, K_TAPS, K_PRE, K_SPREAD, K_TAPER, K_WIDTH, K_TONE, K_SLURM, K_MODE, K_TIME, K_SYNC = range(1, 13)
NAMEN = {K_MIX: "Mix", K_LENGTH: "Length", K_TAPS: "Taps", K_PRE: "Pre-delay", K_SPREAD: "Spread", K_TAPER: "Taper", K_WIDTH: "Width",
         K_TONE: "Tone", K_SLURM: "Slurm", K_MODE: "Chop mode", K_TIME: "Chop time", K_SYNC: "Tempo sync"}
MODI = ["Off", "Triangle", "Sawtooth", "Ramp", "Square", "Random", "Swell", "Trigger"]

# chosen constants (the document gives none)
LENGTH_MIN_MS, LENGTH_MAX_MS, LENGTH_MITTE_MS = 10.0, 10000.0, 800.0
PRE_MAX_MS = 1000.0
TONE_DB = 9.0                 # each shelf of the tilt moves this far, so the ends differ by twice this
TONE_HZ = 900.0
SLURM_CENT = 40.0             # depth of the random detune at Slurm 1
DETEKTOR_DB = 34.0            # level detector: saturator drive after the follower, a knee near -40 dBFS
SWELL_MIN_S, SWELL_SPAN_S = 0.02, 3.0
GATE_MIN_S, GATE_SPAN_S = 0.02, 2.0
RATE_MIN_HZ, RATE_SPAN_HZ = 0.1, 20.0


def taps():
    g = Bau()
    # ------------------------------------------------------------------------------------------------------------- knobs
    mix = g.regler(K_MIX, "mix", min=0, max=1)
    laenge = g.regler(K_LENGTH, "laenge", min=LENGTH_MIN_MS, max=LENGTH_MAX_MS, log=1, mitte=LENGTH_MITTE_MS)
    tps = g.regler(K_TAPS, "taps", min=1, max=64, log=1, mitte=8)
    pre = g.regler(K_PRE, "pre", min=0, max=PRE_MAX_MS)
    spread = g.regler(K_SPREAD, "spread", min=-1, max=1)
    taper = g.regler(K_TAPER, "taper", min=-1, max=1)
    width = g.regler(K_WIDTH, "width", min=-1, max=1)
    tone = g.regler(K_TONE, "tone", min=-1, max=1)
    slurm = g.regler(K_SLURM, "slurm", min=0, max=1)
    mode = g.regler(K_MODE, "mode", min=0, max=7)
    zeit = g.regler(K_TIME, "zeit", min=0, max=1)
    sync = g.regler(K_SYNC, "sync", min=0, max=1)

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

    # ------------------------------------------------------------------------------------------------------------- chop
    # level detector on the mono sum: follower, then a saturator (tanh) so the level reads as 0..1
    s = add("det_sum", "ein.l", "ein.r")
    h = mul("det_half", s, b=0.5)
    g.knoten("det_folger", "folger", an=2, ab=40)
    g.kante(h, "det_folger.x")
    g.knoten("det", "saett", antrieb=DETEKTOR_DB)
    g.kante("det_folger.aus", "det.x")
    # Swell: rises over the Chop time after each onset, drops fast when the signal is gone
    g.knoten("swell", "funktion", fallen=0.05)
    g.kante("det.aus", "swell.x")
    g.kante(add("swell_t", mul("swell_tm", zeit, b=SWELL_SPAN_S), b=SWELL_MIN_S), "swell.steigen")
    # Trigger: opens fast, closes over the Chop time once the signal has gone
    g.knoten("gate", "funktion", steigen=0.003)
    g.kante("det.aus", "gate.x")
    g.kante(add("gate_t", mul("gate_tm", zeit, b=GATE_SPAN_S), b=GATE_MIN_S), "gate.fallen")
    # rate of the free lfos (Hz): quadratic over the knob; the note value of the synced ones: zone 1..7 of eight, zone 0 is the free lfo
    rate = add("rate", mul("rate_m", mul("rate_q", zeit, zeit), b=RATE_SPAN_HZ), b=RATE_MIN_HZ)
    zone = mul("zone", add("zone_a", mul("zone_m", zeit, b=0.875), b=0.125), sync)

    def formsatz(p, form):
        """one wave shape: a free lfo and seven locked to the beat, picked by `zone`; returns the -1..1 output"""
        g.knoten(f"{p}0", "lfo", form=form)
        g.kante(rate, f"{p}0.rate")
        for i, t in enumerate(TAKT_BEATS):
            g.knoten(f"{p}{i + 1}", "lfo", form=form, takt=t)
        g.knoten(f"{p}w", "wahl", n=8, blende=30)
        for i in range(8):
            g.kante(f"{p}{i}.aus", f"{p}w.e{i + 1}")
        g.kante(zone, f"{p}w.wahl")
        return f"{p}w.aus"

    def einpolig(kid, bipolar):
        return add(f"{kid}_u", mul(f"{kid}_h", bipolar, b=0.5), b=0.5)

    tri, saw, quad, zuf = (formsatz("lt", 1), formsatz("ls", 2), formsatz("lq", 3), formsatz("lz", 4))
    kn_tri, kn_saw = einpolig("ct", tri), einpolig("cs", saw)
    kn_ramp = einpolig("cr", mul("cr_n", saw, b=-1))
    kn_quad, kn_zuf = einpolig("cq", quad), einpolig("cz", zuf)
    # eight candidates: Off, Triangle, Sawtooth, Ramp, Square, Random, Swell, Trigger
    g.knoten("cw_a", "wahl", n=8, norm=0, blende=10, e1=1)
    for i, q in enumerate([kn_tri, kn_saw, kn_ramp, kn_quad, kn_zuf, "swell.aus", "gate.aus"]):
        g.kante(q, f"cw_a.e{i + 2}")
    g.kante(mode, "cw_a.wahl")
    gewinn = "cw_a.aus"
    # ---------------------------------------------------------------------------------------------------------- pre-delay
    for c in "lr":
        mul(f"ch_{c}", f"ein.{c}", gewinn)
        g.knoten(f"pd_{c}", "leitung", max=PRE_MAX_MS, glatt=50)
        g.kante(f"ch_{c}.aus", f"pd_{c}.x")
        g.kante(pre, f"pd_{c}.zeit")
    # ------------------------------------------------------------------------------------------------------------ the taps
    g.knoten("q", "multitap", max=LENGTH_MAX_MS, mix=1)
    g.kante("pd_l.aus", "q.l")
    g.kante("pd_r.aus", "q.r")
    g.kante(tps, "q.taps")
    g.kante(laenge, "q.laenge")
    g.kante(spread, "q.spread")
    g.kante(mul("taper_n", taper, b=-1), "q.taper")
    nass = {}
    for c in "lr":
        mul(f"wn_{c}", f"pd_{c}.aus", b=-1)
        nass[c] = add(f"wet_{c}", f"q.{c}", f"wn_{c}.aus")
    # ----------------------------------------------------------------------------------------------------------------- width
    s01 = add("w01", mul("w01_h", width, b=0.5), b=0.5)
    g.knoten("w_vz", "wahl", n=2, e1=-1, e2=1, blende=20)
    g.kante(s01, "w_vz.wahl")
    betrag = mul("w_abs", width, "w_vz.aus")
    g.knoten("w_sl", "wahl", n=2, blende=20)
    g.knoten("w_sr", "wahl", n=2, blende=20)
    for kid, (e1, e2) in (("w_sl", ("l", "r")), ("w_sr", ("r", "l"))):
        g.kante(nass[e1], f"{kid}.e1")
        g.kante(nass[e2], f"{kid}.e2")
        g.kante(s01, f"{kid}.wahl")
    g.knoten("pan", "pan")
    g.kante("w_sl.aus", "pan.l")
    g.kante("w_sr.aus", "pan.r")
    g.kante(betrag, "pan.breite")
    # ------------------------------------------------------------------------------------------------------------------ tone
    g.knoten("ton", "eq", t1=2, f1=TONE_HZ, q1=0.707, t2=3, f2=TONE_HZ, q2=0.707)
    g.kante("pan.l", "ton.l")
    g.kante("pan.r", "ton.r")
    g.kante(mul("ton_g1", tone, b=-TONE_DB), "ton.g1")
    g.kante(mul("ton_g2", tone, b=TONE_DB), "ton.g2")
    # ------------------------------------------------------------------------------------------------------------------ smear
    tiefe = {}
    for i, c in enumerate("lr"):
        g.knoten(f"dr_{c}", "drift", rate=0.35, fest=0, saat=i + 1)
        tiefe[c] = mul(f"dt_{c}", mul(f"dm_{c}", f"dr_{c}.aus", slurm), b=SLURM_CENT)
        g.knoten(f"tv_{c}", "tonhoehe", fenster=40, mix=0.5)
        g.kante(f"ton.{c}", f"tv_{c}.x")
        g.kante(tiefe[c], f"tv_{c}.cent")
    g.knoten("diff", "fdn", mix=0.6, decay=0.5, groesse=0.4, hoch=6000, mod=0.3, pre=0, max_groesse=1)
    g.kante("tv_l.aus", "diff.l")
    g.kante("tv_r.aus", "diff.r")
    sl_n = mul("sl_n", slurm, b=-1)
    sl_r = add("sl_r", sl_n, b=1)
    glatt = {}
    for c in "lr":
        a = mul(f"sa_{c}", f"ton.{c}", sl_r)
        b = mul(f"sb_{c}", f"diff.{c}", slurm)
        glatt[c] = add(f"sw_{c}", a, b)
    # ------------------------------------------------------------------------------------------------------------------- mix
    # dry gain 1 - m, wet gain m * (2 - m): most of the knob travel sits in the usable range (the document gives no curve, this one is chosen)
    m_n = mul("mx_n", mix, b=-1)
    trocken = add("mx_d", m_n, b=1)
    nass_g = mul("mx_w", mix, add("mx_w2", m_n, b=2))
    for c in "lr":
        d = mul(f"od_{c}", f"ein.{c}", trocken)
        w = mul(f"ow_{c}", glatt[c], nass_g)
        add(f"o_{c}", d, w)
    g.knoten("aus", "ausgang")
    for c in "lr":
        g.kante(f"o_{c}.aus", f"aus.{c}")
    return g


def panel_taps():
    sek = [
        {"id": "taps", "title": "TAPS", "cols": 3, "controls": [
            knob("taps", "Taps", K_TAPS, "raw", einheitlos=True), knob("laenge", "Length", K_LENGTH, "ms"),
            knob("pre", "Pre-delay", K_PRE, "ms", default=0)]},
        {"id": "shape", "title": "SHAPE", "cols": 3, "controls": [
            knob("spread", "Spread", K_SPREAD, "raw", einheitlos=True), knob("taper", "Taper", K_TAPER, "raw", einheitlos=True),
            knob("width", "Width", K_WIDTH, "raw", einheitlos=True, default=1)]},
        {"id": "color", "title": "COLOR", "cols": 2, "controls": [
            knob("tone", "Tone", K_TONE, "raw", einheitlos=True), knob("slurm", "Slurm", K_SLURM, "percent", default=0.3)]},
        {"id": "chop", "title": "CHOP", "cols": 2, "controls": [
            wahl_steuerung("mode", "Mode", K_MODE, MODI, default=0, span=2),
            knob("zeit", "Time", K_TIME, "percent", wirkt={"ist": ["mode", [1, 2, 3, 4, 5, 6, 7]]}, wirkt_text="Pick a chop mode first"),
            {"id": "sync", "type": "switch", "label": "Tempo sync", "bind": {"param": f"k{K_SYNC}"}, "default": 0}]},
        {"id": "outsec", "title": "OUT", "cols": 1, "controls": [knob("mix", "Mix", K_MIX, "percent")]},
    ]
    return panel("fx-taps", "Taps", [["taps", "shape", "color"], ["chop", "outsec"]], sek)


def main():
    g = taps()
    from build_modulation import graph
    gr = graph("fx-taps", NAMEN, g.kn, g.ka)
    p = panel_taps()
    schreibe(HIER / "demos" / "fx-taps.json", gr)
    schreibe(HIER / "paneele" / "fx-taps.json", p)
    print(f"wrote fx-taps: {len(gr['knoten'])} nodes, {len(gr['kanten'])} edges, {len(NAMEN)} knobs")


if __name__ == "__main__":
    main()
