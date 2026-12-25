#!/usr/bin/env python3
"""Builds the effect `fx-press` from existing blocks, with its front panel: one main knob (`Press`) turns a percussion loop, a box or a
whole drum channel into a dense, distorted, pumping wall.

A crossover (`kreuz`) keeps everything below `Low cut` out of the chain: no drive, no density, no pump. Above it: drive (tape, fold or
crush), a mid bite and a high cut (`eq`), the one-knob density compressor `dichte`, a short room, the highs spread by a short delayed
copy that cancels in mono, a level match and a pump locked to the beat. `Press` moves drive, density, bite, room, width and pump
together; each of them has its own knob for how far it goes.

The chain takes the band above Low cut at one level (its peak set to -12 dBFS), and behind it the loudness is matched back to the
input of the band, so `Press` changes the sound and not the level, on a quiet loop as on a hot one. Both peak and power are
read by the detectors inside `kennlinie` blocks, so the device still sleeps with a silent input.

Run after changing the tables:  python3 build_press.py   (writes demos/ and paneele/, deterministic).
"""
from build_modulation import graph, knob, main_aus, regler, wahl_steuerung
from build_rumble import Bau, relativ

# an effect graph has no start positions (every knob 0.5 without the panel): Tape and 1/4 stand where the middle lands; the panel
# names the start values (Mix full)
CHARACTERS = ["Fold", "Tape", "Crush"]
PUMP_RATES = ["1/8", "1/4"]
NAMEN = {1: "Press", 2: "Mix", 3: "Low cut", 4: "Bite", 5: "Tone", 6: "Pump", 7: "Pump rate", 8: "Room", 9: "Character", 10: "Drive",
         11: "Width", 12: "Output"}


def leistung(b, kid, l, r):
    """The power of two signals, K-weighted (a high shelf as in the loudness measure), times 1000; the `kennlinie` that reads it
    takes the mean."""
    b.n(f"{kid}k", "eq", t1=3, f1=1681, g1=4, q1=0.707)
    b.k(l, f"{kid}k.l")
    b.k(r, f"{kid}k.r")
    quadrat = b.plus(f"{kid}q", b.mal(f"{kid}ql", f"{kid}k.l", f"{kid}k.l"), b.mal(f"{kid}qr", f"{kid}k.r", f"{kid}k.r"))
    return b.mal(f"{kid}p", quadrat, 1000.0)


def pegelgleich(b, nass, gemessen, soll):
    """`nass` (l, r) as loud as `soll`: gain = sqrt(power of soll / power of gemessen). Four `kennlinie` stages keyed by the two
    powers do the square root and the division: two take a quarter of the dB of the wet power away each, two add a quarter of the
    input's each. Their detector, rise and fall alike at 200 ms, is the mean. Below about -60 dBFS a stage rests, so silence stays
    silence."""
    ist, ziel = leistung(b, "ist", *gemessen), leistung(b, "ziel", *soll)
    x = nass
    for i, (funktion, pegel) in enumerate(((0.25, ist), (0.25, ist), (-0.25, ziel), (-0.25, ziel))):
        b.n(f"gl{i}", "kennlinie", funktion=funktion, schwelle=-60, knie=0, attack=200, release=200, daempf_max=40, gain_max=30, key=1)
        for port, quelle in (("l", x[0]), ("r", x[1]), ("kl", pegel), ("kr", pegel)):
            b.k(quelle, f"gl{i}.{port}")
        x = (f"gl{i}.l", f"gl{i}.r")
    return dict(zip("lr", x))


def fx_press():
    b = Bau()
    b.n("ein", "eingang")
    for nr, kid, w in (
            (1, "press", dict(min=0, max=1)),
            (2, "mix", dict(min=0, max=1)),
            (3, "lowcut", dict(min=60, max=500, log=1, mitte=160)),
            (4, "bite", dict(min=0, max=12)),
            (5, "tone", dict(min=2500, max=20000, log=1, mitte=11000)),
            (6, "pump", dict(min=0, max=1)),
            (7, "prate", dict(min=0, max=1, rastet=1)),
            (8, "room", dict(min=0, max=0.5, mitte=0.14)),
            (9, "char", dict(min=0, max=1, rastet=1)),
            (10, "drive", dict(min=0, max=36, mitte=20)),
            (11, "width", dict(min=0, max=1)),
            (12, "out", dict(min=-12, max=12))):
        b.knoten.append(regler(nr, kid, **w))
    b.n("aus", "ausgang")

    db = b.mal("drive_db", "press.aus", "drive.aus")
    # make-up of the drive: a saturator leaves a quiet signal louder by up to about 10 dB; tanh follows that curve
    kurve = b.saett("komp_k", b.mal("komp_x", db, 1 / 11.0), 0)
    komp = b.mal("komp_db", kurve, -9.5)
    heiss = {}
    for s in ("l", "r"):
        b.n(f"kz{s}", "kreuz", baender=2)
        b.k(f"ein.{s}", f"kz{s}.x")
        b.k("lowcut.aus", f"kz{s}.fc1")
    # the chain works at one level: the band above Low cut relative to its own peak, so that drive and crush treat a quiet loop
    # like a hot one. The level match behind the chain gives the loudness back.
    # the floor of -48 dBFS keeps the lift of an almost silent input bounded
    norm = dict(zip("lr", relativ(b, "norm", "kzl.hi", "kzr.hi", ("kzl.hi", "kzr.hi"), boden=-48)))
    for s in ("l", "r"):
        hoch = norm[s]
        band = b.saett(f"sa{s}", hoch, db)
        b.n(f"fa{s}", "falter", form=0.6, ueber=0)
        b.k(hoch, f"fa{s}.x")
        b.k(db, f"fa{s}.antrieb")
        b.n(f"kr{s}", "krume", bits=5.0, rate=11025)
        b.k(band, f"kr{s}.x")
        b.n(f"ch{s}", "wahl", n=3, blende=15)
        for port, quelle in (("e1", f"fa{s}.aus"), ("e2", band), ("e3", f"kr{s}.aus"), ("wahl", "char.aus")):
            b.k(quelle, f"ch{s}.{port}")
        heiss[s] = b.gain_db(f"g{s}", f"ch{s}.aus", komp)

    # mid bite and high cut, both sides in one equaliser
    b.n("eq", "eq", t1=1, f1=1900, q1=0.9, t2=6, q2=0.707, s2=0)
    b.k(heiss["l"], "eq.l")
    b.k(heiss["r"], "eq.r")
    b.k(b.mal("bite_db", "press.aus", "bite.aus"), "eq.g1")
    b.k("tone.aus", "eq.f2")
    b.n("dicht", "dichte")
    b.k("eq.l", "dicht.l")
    b.k("eq.r", "dicht.r")
    b.k("press.aus", "dicht.menge")

    b.n("raum", "fdn", decay=0.35, groesse=0.4, hoch=7000, tief=0.7, mod=0.0, pre=4, max_groesse=0.5)
    b.k("dicht.l", "raum.l")
    b.k("dicht.r", "raum.r")
    b.k(b.mal("raum_m", "press.aus", "room.aus"), "raum.mix")

    # width: a delayed copy of the highs, added left and taken from the right, so the mono sum stays as it was
    mono = b.mal("breit_m", b.plus("breit_s", "raum.l", "raum.r"), 0.5)
    oben = b.filter("breit_hp", mono, 2500, ausgang="hp")
    b.n("breit_t", "leitung", zeit=11.0, max=20)
    b.k(oben, "breit_t.x")
    seite = b.mal("seite", "breit_t.aus", b.mal("breit_a", "width.aus", b.mal("breit_b", "press.aus", 0.7)))

    # pump: a ducking shape on every quarter or eighth of the beat
    b.n("ptakt", "wahl", n=2, e1=0.5, e2=1.0, blende=0)
    b.k("prate.aus", "ptakt.wahl")
    b.n("plfo", "lfo", form=11, takt=1)
    b.k("ptakt.aus", "plfo.takt")
    tief = b.plus("ptief", b.mal("ptief_a", "plfo.aus", 0.5), -0.5)       # -1 at the beat .. 0
    stoss = b.plus("pg", b.mal("pg_a", tief, b.mal("pg_b", "pump.aus", "press.aus")), 1.0)

    nass_m = b.mal("nass_m", "mix.aus", 1.0)
    trocken_m = b.plus("trocken_m", b.mal("trocken_n", "mix.aus", -1.0), 1.0)
    breit = {s: b.plus(f"w{s}", f"raum.{s}", b.mal(f"ws{s}", seite, vz)) for s, vz in (("l", 1.0), ("r", -1.0))}
    gleich = pegelgleich(b, (breit["l"], breit["r"]), ("raum.l", "raum.r"), ("kzl.hi", "kzr.hi"))
    # the pump takes 10*log10(1 - d/3 + d*d/10) dB at depth d, about 1.15 dB at full depth: given back here
    auf = b.mal("pumpe_db", b.mal("pumpe_d", "pump.aus", "press.aus"), 1.15)
    trimm = b.plus("trimm_db", "out.aus", auf)
    for s in ("l", "r"):
        nass = b.mal(f"wp{s}", gleich[s], stoss)
        # Output trims the pressed part only: the bass below Low cut and the dry share of Mix keep their level at every setting
        nass = b.gain_db(f"o{s}", nass, trimm)
        hoch = b.plus(f"h{s}", b.mal(f"hw{s}", nass, nass_m), b.mal(f"ht{s}", f"kz{s}.hi", trocken_m))
        summe = b.plus(f"sum{s}", f"kz{s}.lo", hoch)
        b.k(summe, f"aus.{s}")

    g = graph("fx-press", NAMEN, b.knoten, b.kanten)
    return g, panel()


def panel():
    k = knob
    return {"format": "cypherdj-panel/2", "geraet": {"art": "bk", "graph": "fx-press"}, "title": "Press", "akzent": "tuerkis",
            "layout": {"rows": [["main", "shape", "move"]]},
            "sections": [
                {"id": "main", "title": "PRESS", "cols": 2, "schema": "fx-press.main", "controls": [
                    k("press", "Press", 1, "percent", span=2), k("mix", "Mix", 2, "percent", default=1.0),
                    k("lowcut", "Low cut", 3, "hz")]},
                {"id": "shape", "title": "DIRT", "cols": 2, "schema": "fx-press.shape", "controls": [
                    k("bite", "Bite", 4, "raw", unit="dB"), k("tone", "Tone", 5, "hz"),
                    wahl_steuerung("char", "Character", 9, CHARACTERS, default=1, span=2), k("drive", "Drive", 10, "raw", unit="dB", span=2)]},
                {"id": "move", "title": "PUMP AND SPACE", "cols": 2, "schema": "fx-press.move", "controls": [
                    k("pump", "Pump", 6, "percent"), wahl_steuerung("prate", "Pump rate", 7, PUMP_RATES, default=1),
                    k("room", "Room", 8, "percent"), k("width", "Width", 11, "percent"),
                    k("out", "Output", 12, "db")]},
            ]}


def main():
    main_aus({"fx-press": fx_press})


if __name__ == "__main__":
    main()
