#!/usr/bin/env python3
"""Builds the Rotor device `fx-rotor` from existing blocks, with its front panel.

A rotating speaker cabinet in two systems. The mono sum of the input is split by a Linkwitz-Riley crossover (`kreuz`, Standard 800 Hz, Giant 600 Hz)
into the lows (the rotor, a drum) and the highs (the horn). Each system turns at its own speed (0.1 .. 20 Hz, geometric) and is heard by two virtual
microphones 60 degrees either side of the front. A quadrature oscillator (the "magic circle" x += e y, y -= e x of `build_chorus.py`, built from `add`
and `mul`) gives cos and sin of the angle; the level toward a microphone is a + b cos(angle - microphone angle) (the horn swings 80 %, the rotor
45 % of its level, normalised to the same mean power) and the same cosine swings a short delay line (`leitung`, Doppler: 0.7 ms at the rotor, 0.45 ms
at the horn, 1.5 times that in Giant). The horn turns the other way round. Both systems are summed per side by Balance (1 - b rotor, 1 + b horn), then
Hicut (a 12 dB low-pass, 20 kHz down to 500 Hz) and Mix. Mix 0 passes the input untouched.

The second source (nine shapes, `quelle` of `build_tremolo_fm.py`) runs at Mod Rate (1/8 .. 8) times the Rotor Speed and frequency modulates BOTH speeds by
2^(2 Mod Amount m) (plus and minus two octaves at full amount). Under Envelope and ADSR the Mod Rate knob is the sensitivity of the source (3 times the
knob value, so 0.4 .. 24). Slow divides both speeds by four; Brake glides a factor (1 - g)^2 with g running to 1 in a time constant of 0.4 s, so both
systems come to a stand in about a second and the phases hold; Retrigger held keeps both systems and the LFOs of the second source at the start of
their cycle (the oscillators restart when it is released).

The ranges, depths, delays, the crossover, Slow, Brake time and the microphone angle are chosen, not measured. Run after changing the tables:
python3 build_rotor.py   (writes demos/ and paneele/, deterministic).
"""
import math
import pathlib

from build_chorus import Bau
from build_modulation import graph, knob, panel, regler, schreibe, wahl_steuerung
from build_tremolo_fm import MARKEN, quelle

HIER = pathlib.Path(__file__).parent
NAME = "fx-rotor"

E_PRO_HZ = 2.0 * math.pi / 48000.0   # magic circle step per Hz
TRENN = (800.0, 600.0)               # crossover: Standard, Giant
MIKRO = math.radians(60.0)           # the two microphones sit this far either side of the front
TIEFE = {"r": 0.45, "h": 0.8}        # level swing of the rotor and of the horn
DOPPLER_MS = {"r": 0.7, "h": 0.45}   # delay swing at Standard
GROSS_FAKTOR = 0.5                   # Giant: delay swing 1.5 times
GRUND_MS = 0.1                       # smallest delay
SLOW_FAKTOR = 0.25
BREMSE_S = 0.4
FM_OKTAVEN = 2.0
ENV_SENS = 3.0                       # Mod Rate value times this = sensitivity under Envelope and ADSR
HICUT_OFFEN, HICUT_ZU = 20000.0, 500.0
V_ROTOR, V_HORN = 0.8, 6.5           # start speeds in Hz


def pos(hz):
    return round(math.log(hz / 0.1) / math.log(20.0 / 0.1), 4)


NAMEN = {1: "Mix", 2: "Type", 3: "Rotor Speed", 4: "Horn Speed", 5: "Balance", 6: "Hicut", 7: "Mod Amount", 8: "Mod Rate", 9: "Mod Source",
         10: "Slow", 11: "Brake", 12: "Retrigger"}


def kreisel(b, p, rate, seed):
    """One gated quadrature oscillator: x = cos, y = -sin of the angle, turning at `rate` Hz. While the knob `retrigger` is on, x is 1 and y is 0."""
    e = b.mul(f"{p}e", rate, E_PRO_HZ)
    ne = b.mul(f"{p}ne", e, -1)
    for i, art in (("s", "add"), ("g", "mul"), ("x", "add"), ("ex", "mul"), ("t", "add"), ("y", "mul"), ("ey", "mul")):
        b.knoten(f"{p}{i}", art)
    k = b.kante
    k(f"{p}y.aus", f"{p}ey.a", 1)
    k(e, f"{p}ey.b")
    k(f"{p}x.aus", f"{p}s.a", 1)          # x + e y + seed
    k(f"{p}ey.aus", f"{p}s.b")
    k(seed, f"{p}s.c")
    k(f"{p}s.aus", f"{p}g.a")             # held low while Retrigger is on
    k("halten.aus", f"{p}g.b")
    k(f"{p}g.aus", f"{p}x.a")
    k("retrigger.aus", f"{p}x.b")         # ... and 1
    k(f"{p}x.aus", f"{p}ex.a")            # the new x
    k(ne, f"{p}ex.b")
    k(f"{p}y.aus", f"{p}t.a", 1)          # y - e x
    k(f"{p}ex.aus", f"{p}t.b")
    k(f"{p}t.aus", f"{p}y.a")
    k("halten.aus", f"{p}y.b")
    return f"{p}x.aus", f"{p}y.aus"


def baue():
    b = Bau()
    kn = b.kn
    kn.append({"id": "ein", "art": "eingang"})
    kn += [regler(1, "mix", min=0, max=1), regler(2, "typ", min=0, max=1),
           regler(3, "rotor", min=0.1, max=20, log=1), regler(4, "horn", min=0.1, max=20, log=1),
           regler(5, "balance", min=-1, max=1), regler(6, "hicut", min=HICUT_OFFEN, max=HICUT_ZU, log=1),
           regler(7, "modamount", min=0, max=1), regler(8, "modrate", min=0.125, max=8, log=1),
           regler(9, "modsource", min=0, max=1), regler(10, "slow", min=0, max=1),
           regler(11, "brake", min=0, max=1), regler(12, "retrigger", min=0, max=1),
           {"id": "aus", "art": "ausgang"}]
    eins = b.konst("eins", 1)
    halten = b.add("halten", b.mul("nr", "retrigger.aus", -1), b=1)   # 1 - Retrigger

    mono = b.mul("mh", b.add("ms", "ein.l", "ein.r"), 0.5)
    b.knoten("fo", "folger", an=5, ab=120)
    b.kante(mono, "fo.x")

    # speeds after Slow and Brake
    slow = b.wahl("sl", [eins, b.konst("sl4", SLOW_FAKTOR)], "slow.aus", blende=50)
    b.knoten("bg", "glatt", zeit=BREMSE_S)
    b.kante("brake.aus", "bg.x")
    ib = b.add("ib", b.mul("nb", "bg.aus", -1), b=1)
    faktor = b.mul("fk", slow, b.mul("fq", ib, ib))
    rotor = b.mul("rb", "rotor.aus", faktor)
    horn = b.mul("hb", "horn.aus", faktor)

    # second source at Mod Rate times Rotor Speed; its lfos restart while Retrigger is on
    mm = quelle(b, "m", b.mul("mr", rotor, "modrate.aus"), "fo.aus", b.mul("sm", "modrate.aus", ENV_SENS), "modsource.aus")
    for f in range(5):
        n = next(k for k in kn if k["id"] == f"ml{f}")
        n["neustart"] = 1
        b.kante("retrigger.aus", f"ml{f}.trig")
    fm = b.mul("fm", b.mul("fa", mm, "modamount.aus"), 12.0 * FM_OKTAVEN)
    rr = b.st("rr", rotor, fm)
    hr = b.st("hr", horn, fm)

    # the two systems
    b.knoten("sd", "leitung", max=2, zeit=1000.0 / 48000.0)
    b.kante(eins, "sd.x")
    seed = b.add("seed", eins, b.mul("sdn", "sd.aus", -1))
    sys_ = {"r": kreisel(b, "r", rr, seed), "h": kreisel(b, "h", hr, seed)}

    # crossover and cabinet size
    fc = b.add("fc", b.mul("ft", "typ.aus", TRENN[1] - TRENN[0]), b=TRENN[0])
    b.knoten("xo", "kreuz", baender=2)
    b.kante(mono, "xo.x")
    b.kante(fc, "xo.fc1")
    band = {"r": "xo.lo", "h": "xo.hi"}
    gross = b.add("gr", b.mul("gt", "typ.aus", GROSS_FAKTOR), b=1)   # 1 or 1.5
    aus = {}
    for s in ("r", "h"):
        c, y = sys_[s]
        a = TIEFE[s]
        norm = 1.0 / math.sqrt((1 - a / 2) ** 2 + a * a / 8)         # the same mean power for both
        dd = b.mul(f"{s}dd", gross, DOPPLER_MS[s] / 2)               # half the delay swing in ms
        off = b.konst(f"{s}of", GRUND_MS)
        vorz = 1 if s == "h" else -1   # the horn turns the other way
        for ch, w in (("l", vorz), ("r", -vorz)):
            u = b.add(f"{s}u{ch}", b.mul(f"{s}uc{ch}", c, math.cos(MIKRO)), b.mul(f"{s}us{ch}", y, w * math.sin(MIKRO)))
            amp = b.add(f"{s}a{ch}", b.mul(f"{s}am{ch}", u, norm * a / 2), b=norm * (1 - a / 2))
            z = b.add(f"{s}z{ch}", dd, b.mul(f"{s}zn{ch}", b.mul(f"{s}zu{ch}", u, dd), -1), off)
            kn.append({"id": f"{s}d{ch}", "art": "leitung", "max": 5, "zeit": GRUND_MS})
            b.kante(band[s], f"{s}d{ch}.x")
            b.kante(z, f"{s}d{ch}.zeit")
            aus[s, ch] = b.mul(f"{s}o{ch}", f"{s}d{ch}.aus", amp)

    # balance, Hicut, Mix (dry 1 - m, wet 1 - (1 - m)^2)
    gr_ = b.add("bgr", b.mul("bnr", "balance.aus", -1), b=1)
    gh_ = b.add("bgh", "balance.aus", b=1)
    im = b.add("im", b.mul("nm", "mix.aus", -1), b=1)
    wet_g = b.add("wg", b.mul("w2", b.mul("w1", im, im), -1), b=1)
    for ch in ("l", "r"):
        w = b.add(f"w{ch}", b.mul(f"wr{ch}", aus["r", ch], gr_), b.mul(f"wh{ch}", aus["h", ch], gh_))
        kn.append({"id": f"lp{ch}", "art": "svf", "reso": 0})
        b.kante(w, f"lp{ch}.x")
        b.kante("hicut.aus", f"lp{ch}.cutoff")
        b.kante(b.add(f"o{ch}", b.mul(f"dr{ch}", f"ein.{ch}", im), b.mul(f"wt{ch}", f"lp{ch}.tp", wet_g)), f"aus.{ch}")

    sel = lambda cid, label, k, opts, d=0: wahl_steuerung(cid, label, k, opts, default=d)
    formenknopf = lambda cid, label, k, i: knob(cid, label, k, "raw", default=i / 8, scale={"labels": MARKEN}, einheitlos=True)
    p = panel(NAME, "Rotor", [["speedsec", "cabsec"], ["modsec", "motionsec", "outsec"]], [
        {"id": "speedsec", "title": "SPEED", "cols": 3, "controls": [
            knob("rotor", "Rotor Speed", 3, "hz", default=pos(V_ROTOR)),
            knob("horn", "Horn Speed", 4, "hz", default=pos(V_HORN)),
            knob("balance", "Balance", 5, "raw", default=0.5, einheitlos=True)]},
        {"id": "cabsec", "title": "CABINET", "cols": 2, "controls": [
            sel("typ", "Type", 2, ["Standard", "Giant"]),
            knob("hicut", "Hicut", 6, "hz", default=0.2)]},
        {"id": "modsec", "title": "MODULATION", "cols": 3, "controls": [
            knob("modamount", "Mod Amount", 7, "percent", default=0.2),
            knob("modrate", "Mod Rate", 8, "raw", unit="x Rotor", default=0.5),
            formenknopf("modsource", "Mod Source", 9, 0)]},
        {"id": "motionsec", "title": "MOTION", "cols": 3, "controls": [
            sel("slow", "Slow", 10, ["Off", "On"]), sel("brake", "Brake", 11, ["Off", "On"]), sel("retrigger", "Retrigger", 12, ["Off", "On"])]},
        {"id": "outsec", "title": "OUT", "cols": 1, "controls": [knob("mix", "Mix", 1, "percent", default=0.9)]},
    ])
    return graph(NAME, NAMEN, b.kn, b.kt), p


def main():
    g, p = baue()
    schreibe(HIER / "demos" / f"{NAME}.json", g)
    schreibe(HIER / "paneele" / f"{NAME}.json", p)
    print(f"wrote {NAME}: {len(g['knoten'])} nodes, {len(g['kanten'])} edges")


if __name__ == "__main__":
    main()
