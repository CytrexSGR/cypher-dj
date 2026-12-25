#!/usr/bin/env python3
"""Builds the effect `fx-punch` as a graph of existing blocks, with its front panel: eight held buttons for tone and space, the
counterpart of the Mangler (which does time).

Signal per side: in -> LOW CUT -> HIGH CUT -> PHONE -> CRUSH -> METAL -> SMASH, then two sends from the end of that chain: WASH (a big
room, `fdn`) and THROW (an echo on the host beat, `delay`). Each insert is a morph `wahl` between its own input (exact at rest) and the
effect; the two sends are gated at their inputs, so their tails ring on after the release. The output is in + Mix * (worked - in), so
with nothing held the input leaves bit for bit at any Mix.

Each button is a regler of its own (9..16) read through a three zone `wahl`: off below two thirds, on above, with a 6 ms fade both ways.

Run after changing the tables:  python3 build_punch.py   (writes demos/ and paneele/, deterministic).
"""
from build_modulation import graph, knob, main_aus, panel, regler, wahl_steuerung
from build_rumble import Bau

NAME = "fx-punch"
TIMES = ["1/16", "1/8", "3/16", "1/4", "3/8", "1/2"]
BEATS = [0.25, 0.5, 0.75, 1.0, 1.5, 2.0]        # beats of TIMES
TIME_DEFAULT = 2                                # 3/16
FADE_MS = 6
HOLDS = [  # button label, control id, regler id
    ("Low Cut", "hlow", "low"), ("High Cut", "hhigh", "high"), ("Phone", "hphone", "phone"), ("Crush", "hcrush", "crush"),
    ("Metal", "hmetal", "metal"), ("Wash", "hwash", "wash"), ("Throw", "hthrow", "throw"), ("Smash", "hsmash", "smash")]
FIRST_HOLD = 9                                  # knobs 9..16: the second bank of eight


def regler_knoten(b):
    """Every knob position, one `regler` per physical value that follows it. The first node of a number gives the unit on the panel.

    No `vorgabe`, like every effect graph: an insert stage keeps the 0.5 fill, so 0.5 has to be a good start. A button at 0.5 reads
    up (middle zone of its `wahl`), Echo time at 0.5 reads 3/16 (`mitte`). Mix starts at 100 %, which only the panel can carry."""
    def r(kid, nr, lo, hi, **w):
        b.knoten.append(regler(nr, kid, min=lo, max=hi, **w))

    r("freq", 1, 100, 8000, log=1)              # low cut and high cut corner: the displayed unit
    r("phlo", 1, 150, 1400, log=1)              # phone: the two edges of the band
    r("phhi", 1, 900, 8000, log=1)
    r("mhz", 1, 70, 900, log=1)                 # metal comb
    r("reso", 2, 0.05, 0.5)
    r("phdb", 2, 3, 21)                         # phone drive (dB)
    r("bits", 2, 6, 3)
    r("rate", 2, 12000, 2200, log=1)
    r("phg", 2, 1.7, 0.45, log=1)               # phone: level back after the drive
    r("mfb", 2, -0.6, -0.93)
    r("mg", 2, 1.25, 1.9)                       # metal: level back as the comb sharpens
    r("smpre", 2, 2, 8, log=1)                  # smash: gain into the compressor
    r("smdb", 2, 4, 18)                         # smash: drive after it
    r("smg", 2, 0.5, 0.25, log=1)               # smash: level back
    # with 0.45 at the middle every selector position i / 5 stays in its own zone, and 0.5 reads zone 2 (3/16)
    r("time", 3, 0, 1, mitte=0.45)
    r("fb", 4, 0.15, 0.9)
    r("decay", 5, 1.2, 14, log=1)
    r("size", 5, 0.8, 2.2)
    r("mix", 6, 0, 1)
    for i, (_, _, kid) in enumerate(HOLDS):
        r(kid, FIRST_HOLD + i, 0, 1, rastet=1)


def taste(b, kid):
    """The button `kid` as 0..1 with a short linear fade: exactly 0 at rest, exactly 1 while held."""
    b.n(f"h_{kid}", "wahl", n=3, e1=0.0, e2=0.0, e3=1.0, blende=FADE_MS)
    b.k(f"{kid}.aus", f"h_{kid}.wahl")
    return f"h_{kid}.aus"


def weiche(b, kid, trocken, nass, h):
    """The insert: `trocken` while the button is up, `nass` while it is held."""
    b.n(kid, "wahl", n=2, norm=0, modus=1)
    b.k(trocken, f"{kid}.e1")
    b.k(nass, f"{kid}.e2")
    b.k(h, f"{kid}.wahl")
    return f"{kid}.aus"


def kette(b, s, h):
    """The five inserts of one side that work sample by sample; SMASH follows in stereo."""
    x = f"ein.{s}"
    lc = b.filter(f"lc_{s}", x, "freq.aus", ausgang="hp", pole=4)
    b.k("reso.aus", f"lc_{s}.reso")
    x = weiche(b, f"w_low_{s}", x, lc, h["low"])
    hc = b.filter(f"hc_{s}", x, "freq.aus", pole=4)
    b.k("reso.aus", f"hc_{s}.reso")
    x = weiche(b, f"w_high_{s}", x, hc, h["high"])
    y = b.filter(f"phh_{s}", x, "phlo.aus", ausgang="hp", pole=4)
    y = b.filter(f"pht_{s}", y, "phhi.aus", pole=4)
    y = b.saett(f"phs_{s}", b.mal(f"phx_{s}", y, 1.4), "phdb.aus")
    x = weiche(b, f"w_phone_{s}", x, b.mal(f"phg_{s}", y, "phg.aus"), h["phone"])
    b.n(f"kr_{s}", "krume")
    b.k(x, f"kr_{s}.x")
    b.k("bits.aus", f"kr_{s}.bits")
    b.k("rate.aus", f"kr_{s}.rate")
    y = b.filter(f"krt_{s}", f"kr_{s}.aus", 11000)
    x = weiche(b, f"w_crush_{s}", x, y, h["crush"])
    b.n(f"km_{s}", "kamm", daempf=0.15, mix=0.9)
    b.k(x, f"km_{s}.x")
    b.k("mhz.aus", f"km_{s}.hz")
    b.k("mfb.aus", f"km_{s}.fb")
    return weiche(b, f"w_metal_{s}", x, b.mal(f"kmg_{s}", f"km_{s}.aus", "mg.aus"), h["metal"])


def smash(b, x, h):
    """Both sides: hard compression (one detector), then drive."""
    b.n("sm_k", "komp", schwelle=-24, ratio=8, knie=6, attack=3, release=90, makeup=14)
    for s in ("l", "r"):
        b.k(b.mal(f"sm_pre_{s}", x[s], "smpre.aus"), f"sm_k.{s}")
    aus = {}
    for s in ("l", "r"):
        y = b.saett(f"sm_s_{s}", f"sm_k.{s}", "smdb.aus")
        aus[s] = weiche(b, f"w_smash_{s}", x[s], b.mal(f"sm_g_{s}", y, "smg.aus"), h["smash"])
    return aus


def schicken(b, name, x, h, hz):
    """A mono-safe send into a room or echo: the signal while the button is held, without its low end."""
    out = {}
    for s in ("l", "r"):
        out[s] = b.filter(f"{name}_hp_{s}", b.mal(f"{name}_in_{s}", x[s], h), hz, ausgang="hp", pole=4)
    return out


def bauen():
    b = Bau()
    b.n("ein", "eingang")
    regler_knoten(b)
    h = {kid: taste(b, kid) for _, _, kid in HOLDS}
    x = smash(b, {s: kette(b, s, h) for s in ("l", "r")}, h)

    # THROW: the held beat goes into an echo on the host beat, ping pong
    b.n("tw", "wahl", n=len(TIMES), blende=1, **{f"e{i + 1}": v for i, v in enumerate(BEATS)})
    b.k("time.aus", "tw.wahl")
    b.n("echo", "delay", mix=1.0, max=2000, daempf=3800, tief=200, pingpong=1, zeit_beats=1, glatt=60)
    for s, y in schicken(b, "th", x, h["throw"], 220).items():
        b.k(y, f"echo.{s}")
    b.k("tw.aus", "echo.zeit")
    b.k("fb.aus", "echo.fb")

    # WASH: a big room
    b.n("hall", "fdn", mix=1.0, hoch=7500, tief=0.6, pre=12, mod=0.4, max_groesse=2.5)
    for s, y in schicken(b, "wa", x, h["wash"], 240).items():
        b.k(y, f"hall.{s}")
    b.k("decay.aus", "hall.decay")
    b.k("size.aus", "hall.groesse")

    dim = b.plus("dim", b.mal("dim_h", h["wash"], -0.45), 1.0)    # the dry beat steps back while the room floods
    for s in ("l", "r"):
        nass = b.plus(f"wet_{s}", b.mal(f"wet_e_{s}", f"echo.{s}", 1.5), b.mal(f"wet_h_{s}", f"hall.{s}", 3.2))
        nass = b.mal(f"wet_g_{s}", b.saett(f"wet_s_{s}", nass, 0.0), 0.7)    # soft ceiling: a long hold cannot run away
        neg = b.mal(f"neg_{s}", f"ein.{s}", -1.0)
        b.n(f"diff_{s}", "add")
        for port, quelle in zip("abc", (b.mal(f"dry_{s}", x[s], dim), nass, neg)):
            b.k(quelle, f"diff_{s}.{port}")
        b.k(b.plus(f"out_{s}", f"ein.{s}", b.mal(f"md_{s}", f"diff_{s}.aus", "mix.aus")), f"aus.{s}")
    b.n("aus", "ausgang")

    namen = {1: "Freq", 2: "Amount", 3: "Echo time", 4: "Feedback", 5: "Room", 6: "Mix"}
    namen.update({FIRST_HOLD + i: label for i, (label, _, _) in enumerate(HOLDS)})
    p = panel(NAME, "Punch", [["hold"], ["main"]], [
        {"id": "hold", "title": "HOLD", "cols": 4, "schema": f"{NAME}.hold", "controls": [
            # mitte_aus: the page draws the 0.5 fill of a stage as up, as the graph hears it
            {"id": cid, "type": "switch", "label": label, "bind": {"param": f"k{FIRST_HOLD + i}"}, "hold": True, "default": 0, "mitte_aus": True}
            for i, (label, cid, _) in enumerate(HOLDS)]},
        {"id": "main", "title": "PUNCH", "cols": 6, "schema": f"{NAME}.main", "controls": [
            knob("freq", "Freq", 1, "hz"),
            knob("amount", "Amount", 2, "percent"),
            wahl_steuerung("time", "Echo time", 3, TIMES, default=TIME_DEFAULT),
            knob("feedback", "Feedback", 4, "percent"),
            knob("room", "Room", 5, "percent"),
            knob("mix", "Mix", 6, "percent", default=1.0),
        ]},
    ])
    return graph(NAME, namen, b.knoten, b.kanten), p


if __name__ == "__main__":
    main_aus({NAME: bauen})
