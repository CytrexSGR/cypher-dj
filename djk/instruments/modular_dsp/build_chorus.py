#!/usr/bin/env python3
"""Builds the Triple Chorus device `fx-chor-drei` from existing blocks, with its front panel.

Three chorus voices (Left, Center, Right) are read from three modulated delay lines. One three-phase modulator drives them: its phases sit at
exactly 0 (Center), -120 (Left) and +120 degrees (Right) and cannot be moved. The modulator is a quadrature oscillator built from `add` and `mul`
blocks (the "magic circle": x += e y, y -= e x with e = 2 pi rate / 48000, started by a one sample impulse), because the `lfo` block has no phase
offset in free running mode; every phase is a fixed mix of its two states, so the offsets are exact at every rate. It assumes the 48 kHz of the studio.

Voice delay in Chorus mode: Delay + 6 ms * Depth * (1 + sin) / 2. Chorale mode adds a slow and a fast three-phase modulator to the main one (rates
0.37 and 3.7 times Rate, weights 1, 0.5, 0.35; the rates and levels are chosen, not measured) and turns the law round: Delay + 6 ms * (1 - Depth *
(1 + mod) / 2), so a deeper voice sits closer. A voice whose Depth is below 2 % is off (a ramp over 0..2 %); the voices left are scaled by
1 / sqrt(number of voices on), and a side without any voice stays dry. Left takes the left input, Right the right input, Center the mono sum;
Center feeds both sides at 0.707.

After the voices: Detune (two `tonhoehe` blocks, left +cents, right -cents, 20 ms window), Swirl (a `schieber` frequency shifter per side, left up and
right down by the Rate in Hz, blended by Swirl times the larger of the two mixes, here 1 - (1 - a)(1 - b)), then Tone (one high-pass or low-pass
corner: negative = Low Cut 20 Hz..500 Hz, positive = High Cut 21.6 kHz..1 kHz) and Source (adds a Low Cut offset and a Depth scale: General,
Synth 1.25x, Bass 160 Hz and 0.6x, Guitar 80 Hz and 0.85x). Env Mix and Env Rate follow a peak follower of the mono input (attack 5 ms, release
150 ms, threshold -18 dB): e = 1 - 2^(-4 level / threshold). Env Mix moves both mixes towards 100 % (positive) or 0 (negative); Env Rate scales Rate by up
to 2^(+-2).

Run after changing the tables:  python3 build_chorus.py   (writes demos/ and paneele/, deterministic).
"""
import math
import pathlib

from build_modulation import graph, knob, panel, regler, schreibe, wahl_steuerung

HIER = pathlib.Path(__file__).parent
NAME = "fx-chor-drei"

EXC_MS = 6.0                         # delay swing of a voice at Depth 1
E_PRO_HZ = 2.0 * math.pi / 48000.0   # magic circle step per Hz of rate
AKTIV_STEIGUNG = 50.0                # a voice is fully on from a Depth of 1 / 50
LANGSAM, SCHNELL = 0.37, 3.7         # Chorale: rates of the extra modulators relative to Rate
GEW = (1.0, 0.5, 0.35)               # Chorale: weights of main, slow, fast
SQ3_2 = math.sqrt(3.0) / 2.0
QUELLEN_HP = [0.0, 0.0, 36.0, 24.0]  # Source: Low Cut offset in semitones above 20 Hz (General, Synth, Bass, Guitar)
QUELLEN_TIEFE = [1.0, 1.25, 0.6, 0.85]
TON_HP_ST = 12 * math.log2(500 / 20)      # Tone -1: Low Cut at 500 Hz
TON_TP_ST = 12 * math.log2(21600 / 1000)  # Tone +1: High Cut at 1 kHz

NAMEN = {1: "Mix", 2: "Rate", 3: "Depth L", 4: "Depth C", 5: "Depth R", 6: "Delay", 7: "Detune Mix", 8: "Detune", 9: "Env Mix",
         10: "Env Rate", 11: "Tone", 12: "Mode", 13: "Swirl", 14: "Source"}


class Bau:
    """Collects nodes and edges; `mul`, `add` and `konst` make a node of that kind and return its output name."""

    def __init__(self):
        self.kn, self.kt = [], []

    def kante(self, von, nach, verz=0):
        k = {"von": von, "nach": nach}
        if verz:
            k["verzoegerung"] = 1
        self.kt.append(k)

    def knoten(self, i, art, **w):
        self.kn.append({"id": i, "art": art, **w})
        return i

    def mul(self, i, a, b):
        if isinstance(b, (int, float)):
            self.knoten(i, "mul", b=b)
        else:
            self.knoten(i, "mul")
            self.kante(b, f"{i}.b")
        self.kante(a, f"{i}.a")
        return f"{i}.aus"

    def add(self, i, *ein, b=None):
        self.knoten(i, "add", **({"b": b} if b is not None else {}))
        for port, q in zip("abcd", ein):
            self.kante(q, f"{i}.{port}")
        return f"{i}.aus"

    def konst(self, i, wert):
        self.knoten(i, "konst", wert=wert)
        return f"{i}.aus"

    def wahl(self, i, ein, wahl, blende=20, morph=False):
        w = {"n": len(ein), "blende": blende}
        if morph:
            w["modus"] = 1
        self.knoten(i, "wahl", **w)
        for n, q in enumerate(ein):
            self.kante(q, f"{i}.e{n + 1}")
        self.kante(wahl, f"{i}.wahl")
        return f"{i}.aus"

    def st(self, i, hz, st):
        """2^(st / 12) * hz through a `transponiere` block (hz and st may be edges)"""
        self.knoten(i, "transponiere", **({"hz": hz} if isinstance(hz, (int, float)) else {}))
        if not isinstance(hz, (int, float)):
            self.kante(hz, f"{i}.hz")
        self.kante(st, f"{i}.st")
        return f"{i}.aus"

    def quadratur(self, p, e, ne, seed):
        """magic circle: x += e y; y -= e x (new x). Returns (x, y): x = cos, y = -sin of the phase."""
        x, y = f"{p}x.aus", f"{p}y.aus"
        self.knoten(f"{p}x", "add")
        self.knoten(f"{p}y", "add")
        self.mul(f"{p}ey", y, e)           # reads y of the sample before (the edge below is delayed)
        self.kt[-1]["verzoegerung"] = 1    # the edge y -> {p}ey.a
        self.mul(f"{p}ex", x, ne)          # -e x of the new x
        self.kante(x, f"{p}x.a", 1)
        self.kante(f"{p}ey.aus", f"{p}x.b")
        self.kante(seed, f"{p}x.c")
        self.kante(y, f"{p}y.a", 1)
        self.kante(f"{p}ex.aus", f"{p}y.b")
        return x, y


def baue():
    b = Bau()
    kn = b.kn
    kn.append({"id": "ein", "art": "eingang"})
    kn += [regler(1, "mix", min=0, max=1),
           regler(2, "rate", min=0.1, max=20, log=1, mitte=1.0),
           regler(3, "dl", min=0, max=1), regler(4, "dc", min=0, max=1), regler(5, "dr", min=0, max=1),
           regler(6, "delay", min=0.39, max=200, log=1, mitte=6.0),
           regler(7, "dmix", min=0, max=1),
           regler(8, "detune", min=-40, max=40),
           regler(9, "envmix", min=-1, max=1), regler(10, "envrate", min=-1, max=1), regler(11, "tone", min=-1, max=1),
           regler(12, "mode", min=0, max=1), regler(13, "swirl", min=0, max=1),
           regler(14, "source", min=0, max=1),
           {"id": "aus", "art": "ausgang"}]
    eins = b.konst("eins", 1)
    null = b.konst("null", 0)

    # mono sum and the envelope e = 1 - 2^(-4 level / threshold) of it (peak follower, attack 5 ms, release 150 ms, threshold -18 dB)
    mono = b.mul("mh", b.add("ms", "ein.l", "ein.r"), 0.5)
    b.knoten("fo", "folger", an=5, ab=150)
    b.kante(mono, "fo.x")
    ev = b.add("ue", b.mul("ne", b.st("ex", 1, b.mul("es", b.mul("en", "fo.aus", 10 ** (18 / 20)), -48)), -1), b=1)
    # the rate after Env Rate: Rate * 2^(2 * EnvRate * e)
    re = b.st("re", "rate.aus", b.mul("rst", b.mul("rs", "envrate.aus", ev), 24))

    # three quadrature oscillators (main, slow, fast) sharing one start impulse (1 - the same constant one sample late)
    b.knoten("sd", "leitung", max=2, zeit=1000.0 / 48000.0)
    b.kante(eins, "sd.x")
    seed = b.add("seed", eins, b.mul("sdn", "sd.aus", -1))
    e0 = b.mul("e0", re, E_PRO_HZ)
    ne0 = b.mul("ne0", e0, -1)
    osz = [b.quadratur("q0", e0, ne0, seed),
           b.quadratur("q1", b.mul("e1", e0, LANGSAM), b.mul("ne1", ne0, LANGSAM), seed),
           b.quadratur("q2", b.mul("e2", e0, SCHNELL), b.mul("ne2", ne0, SCHNELL), seed)]
    norm = sum(GEW)
    xc = b.add("xc", *[b.mul(f"xw{i}", osz[i][0], GEW[i] / norm) for i in range(3)])
    yc = b.add("yc", *[b.mul(f"yw{i}", osz[i][1], GEW[i] / norm) for i in range(3)])
    # Mode picks the main modulator or the sum of three
    xs = b.wahl("xs", [osz[0][0], xc], "mode.aus")
    ys = b.wahl("ys", [osz[0][1], yc], "mode.aus")
    # the three phases: Center = y, Left = y at -120 degrees, Right = y at +120 degrees (y = -sin, x = cos: -sin(t + p) = y cos p - x sin p)
    yh = b.mul("yh", ys, -0.5)
    o = {"c": ys, "l": b.add("pl", yh, b.mul("xl", xs, SQ3_2)), "r": b.add("pq", yh, b.mul("xr", xs, -SQ3_2))}

    # Source: Low Cut offset and Depth scale
    qh = b.wahl("qh", [b.konst(f"qh{i}", v) for i, v in enumerate(QUELLEN_HP)], "source.aus")
    qt = b.wahl("qt", [b.konst(f"qt{i}", v) for i, v in enumerate(QUELLEN_TIEFE)], "source.aus")

    # voices: delay = Delay + 6 ms * f, Chorus f = Depth u, Chorale f = 1 - Depth u, u = (1 + mod) / 2; a = 1 once Depth >= 2 %
    tief = {"l": "dl", "c": "dc", "r": "dr"}
    eing = {"l": "ein.l", "c": mono, "r": "ein.r"}
    akt, ton = {}, {}
    for v in ("l", "c", "r"):
        akt[v] = b.wahl(f"a{v}", [null, eins], b.mul(f"pa{v}", f"{tief[v]}.aus", AKTIV_STEIGUNG), morph=True)
        u = b.add(f"u{v}", b.mul(f"uh{v}", o[v], 0.5), b=0.5)
        f_chor = b.mul(f"fx{v}", b.mul(f"dv{v}", f"{tief[v]}.aus", qt), u)
        f_chorale = b.add(f"fi{v}", b.mul(f"fn{v}", f_chor, -1), b=1)
        sel = b.wahl(f"fs{v}", [f_chor, f_chorale], "mode.aus")
        d = b.add(f"dz{v}", "delay.aus", b.mul(f"ex{v}", sel, EXC_MS))
        b.knoten(f"v{v}", "leitung", max=210, glatt=5)
        b.kante(eing[v], f"v{v}.x")
        b.kante(d, f"v{v}.zeit")
        ton[v] = f"v{v}.aus"
    # level: 1 / sqrt(n voices on), a side without a voice has no wet part
    nakt = b.add("nakt", akt["l"], akt["c"], akt["r"])
    g = b.wahl("gn", [eins, eins, b.konst("g3", math.sqrt(0.5)), b.konst("g4", math.sqrt(1 / 3))], b.mul("gp", nakt, 1 / 3), morph=True)
    gv = {v: b.mul(f"g{v}", akt[v], g) for v in ("l", "c", "r")}
    tc = b.mul("tc", ton["c"], b.mul("gc7", gv["c"], math.sqrt(0.5)))
    nass = {"l": b.add("wl", b.mul("tl", ton["l"], gv["l"]), tc), "r": b.add("wr", b.mul("tr", ton["r"], gv["r"]), tc)}
    seite = {}
    for s in ("l", "r"):
        pr = b.mul(f"pr{s}", akt[s], akt["c"])
        seite[s] = b.add(f"sa{s}", akt[s], akt["c"], b.mul(f"npr{s}", pr, -1))

    # Env Mix on both mixes: m' = m + t m (t < 0) or m + t (1 - m) (t > 0), t = EnvMix * e
    t = b.mul("tm", "envmix.aus", ev)
    pos = b.add("tpos", b.mul("tp", "envmix.aus", 25), b=0.5)

    def env_mix(p, basis):
        neg = b.add(f"{p}1", basis, b.mul(f"{p}bm", basis, t))
        poz = b.add(f"{p}2", basis, b.mul(f"{p}tm", t, b.add(f"{p}ib", b.mul(f"{p}nb", basis, -1), b=1)))
        return b.wahl(f"{p}s", [neg, poz], pos, morph=True)
    mx = env_mix("mx", "mix.aus")
    dm = env_mix("dx", "dmix.aus")

    # Detune: left +cents, right -cents, blended by Detune Mix; the shifted voice is the block's own output (20 ms window, 10 ms delay)
    idm = b.add("idm", b.mul("ndm", dm, -1), b=1)
    ndet = b.mul("ndt", "detune.aus", -1)
    # Swirl strength: Swirl * (1 - (1 - mix)(1 - detune mix)), the larger of the two mixes and a little more
    orm = b.add("orm", mx, dm, b.mul("npm", b.mul("pm", mx, dm), -1))
    sw = b.mul("sw", "swirl.aus", orm)
    isw = b.add("isw", b.mul("nsw", sw, -1), b=1)
    # Tone: one corner, Low Cut (negative) or High Cut (positive), plus the Source Low Cut
    hp_hz = b.st("hph", 20, b.add("hps", b.mul("tnh", "tone.aus", -TON_HP_ST), qh))
    tp_hz = b.st("tph", 21600, b.mul("tps", "tone.aus", -TON_TP_ST))
    for s in ("l", "r"):
        b.knoten(f"dt{s}", "tonhoehe", fenster=20, koepfe=2, deglitch=1)
        b.kante(nass[s], f"dt{s}.x")
        b.kante("detune.aus" if s == "l" else ndet, f"dt{s}.cent")
        wd = b.add(f"wd{s}", b.mul(f"d1{s}", nass[s], idm), b.mul(f"d2{s}", f"dt{s}.aus", dm))
        b.knoten(f"sh{s}", "schieber")
        b.kante(wd, f"sh{s}.x")
        b.kante(re, f"sh{s}.hz")
        ws = b.add(f"ws{s}", b.mul(f"s1{s}", wd, isw), b.mul(f"s2{s}", f"sh{s}.{'auf' if s == 'l' else 'ab'}", sw))
        b.knoten(f"hp{s}", "svf", reso=0)
        b.kante(ws, f"hp{s}.x")
        b.kante(hp_hz, f"hp{s}.cutoff")
        b.knoten(f"lp{s}", "svf", reso=0)
        b.kante(f"hp{s}.hp", f"lp{s}.x")
        b.kante(tp_hz, f"lp{s}.cutoff")
        # out = dry (1 - m) + wet m, with m = mix of this side, 0 when the side has no voice
        m = b.mul(f"m{s}", mx, seite[s])
        im = b.add(f"im{s}", b.mul(f"nm{s}", m, -1), b=1)
        b.kante(b.add(f"o{s}", b.mul(f"dr{s}", f"ein.{s}", im), b.mul(f"nw{s}", f"lp{s}.tp", m)), f"aus.{s}")

    wirkt_det = {"ueber": ["dmix", 0.01]}
    p = panel(NAME, "Triple Chorus", [["chorussec", "voicesec"], ["detunesec", "envsec", "tonesec"]], [
        {"id": "chorussec", "title": "CHORUS", "cols": 3, "controls": [
            knob("mix", "Mix", 1, "percent"), knob("rate", "Rate", 2, "hz"), knob("delay", "Delay", 6, "ms"),
            wahl_steuerung("mode", "Mode", 12, ["Chorus", "Chorale"], default=0, span=3)]},
        {"id": "voicesec", "title": "VOICES", "cols": 3, "controls": [
            knob("dl", "Depth L", 3, "percent"), knob("dc", "Depth C", 4, "percent"), knob("dr", "Depth R", 5, "percent")]},
        {"id": "detunesec", "title": "DETUNE", "cols": 3, "controls": [
            knob("dmix", "Detune Mix", 7, "percent", default=0.3),
            knob("detune", "Detune", 8, "raw", unit="cent", default=0.8, wirkt=wirkt_det, wirkt_text="Detune Mix is at zero: raise it"),
            knob("swirl", "Swirl", 13, "percent", default=0)]},
        {"id": "envsec", "title": "ENVELOPE", "cols": 2, "controls": [knob("envmix", "Env Mix", 9, "percent"), knob("envrate", "Env Rate", 10, "percent")]},
        {"id": "tonesec", "title": "TONE", "cols": 2, "controls": [
            knob("tone", "Tone", 11, "percent"),
            wahl_steuerung("source", "Source", 14, ["General", "Synth", "Bass", "Guitar"], default=0)]},
    ])
    return graph(NAME, NAMEN, b.kn, b.kt), p


def main():
    g, p = baue()
    schreibe(HIER / "demos" / f"{NAME}.json", g)
    schreibe(HIER / "paneele" / f"{NAME}.json", p)
    print(f"wrote {NAME}: {len(g['knoten'])} nodes, {len(g['kanten'])} edges")


if __name__ == "__main__":
    main()
