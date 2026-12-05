#!/usr/bin/env python3
"""Builds the Cypher Raw Shifter Dual `fx-pitch-roh-dual`: two raw shifters (the unit of `fx-pitch-roh`: two heads, no splice search, a short
fixed window) side by side, each in its own delay loop, with a feedback matrix between them, a link between their controls, a mid/side width
and a global mix. Built from existing blocks only: `tonhoehe`, `leitung`, `wahl`, `lfo`, `saett`.

Signal flow:  in (mono sum) -> Input gain A / B -> + feedback -> shifter -> delay (16 steps of 7.5 ms) -> unit output A / B.
Each unit output returns through a saturator and its Feedback gain; `Cross` decides where that return goes: Mono = into its own unit,
Stereo = into the other unit, Both = into both. The two unit outputs become the sides through a mid/side matrix (`Width` 0 = both sides carry
the sum, 1 = A on the left and B on the right); `Mix` blends the stereo input with the wet signal.
`Link` couples B to A (selector Reverse / Off / Link, so the 0.5 fill is Off): Link = B's Pitch is an offset on top of A's Pitch, B takes A's Input,
Feedback, Delay and Sweep outright; Reverse = as Link, but B's Pitch is the offset minus A's Pitch and B's sweep runs the other way (the
intervals run apart).
Run after changing the tables:  python3 build_pitch_roh_dual.py   (writes demos/ and paneele/, deterministic).
Ranges are chosen, not measured, except Pitch (-12..+12 st is the ratio 0.5..2.0) and Delay (0..112.5 ms in 7.5 ms steps).
"""
import pathlib

from build_modulation import graph, knob, mischung, panel, regler, schreibe, wahl_steuerung
from build_pitch_roh import DB_ZU_ST, FENSTER, SCHRITT, konst

HIER = pathlib.Path(__file__).parent
LFO_RATEN = {"a": 0.2, "b": 0.27}   # Hz, the two sweeps run at different rates so they drift apart


def wahl3(kid, e1, e2, e3, quelle):
    """A three way selector: nodes and edges of a `wahl` over the three sources, picked by `quelle` (a 0..1 knob)"""
    return ([{"id": kid, "art": "wahl", "n": 3, "blende": 20}],
            [{"von": e1, "nach": f"{kid}.e1"}, {"von": e2, "nach": f"{kid}.e2"}, {"von": e3, "nach": f"{kid}.e3"}, {"von": quelle, "nach": f"{kid}.wahl"}])


def einheit(u, quelle):
    """One shifter with its delay grid. `u` = 'a' or 'b'; `quelle` = {'input', 'pitch', 'delay', 'sweep'} ports of the controls that apply to this
    unit (for B they come through the link). The unit's summing node is `<u>sum` (inputs a: the input, b: own return, c: the other's return),
    its output is `<u>le.aus`, the saturated output `<u>sa.aus`."""
    p = u
    kn = [{"id": f"{p}idb", "art": "mul", "b": DB_ZU_ST}, {"id": f"{p}ig", "art": "transponiere", "hz": 1}, {"id": f"{p}lv", "art": "mul"}]
    kt = [{"von": quelle["input"], "nach": f"{p}idb.a"}, {"von": f"{p}idb.aus", "nach": f"{p}ig.st"},
          {"von": "mo.aus", "nach": f"{p}lv.a"}, {"von": f"{p}ig.aus", "nach": f"{p}lv.b"}]
    # the sweep: a slow sine, depth in cent
    kn += [{"id": f"{p}lfo", "art": "lfo", "rate": LFO_RATEN[u], "form": 0}, {"id": f"{p}sw", "art": "mul"}]
    kt += [{"von": f"{p}lfo.aus", "nach": f"{p}sw.a"}, {"von": quelle["sweep"], "nach": f"{p}sw.b"}]
    # the 16 delay steps: t = (Delay + half a step) / 16 steps; the high bit picks 0 or 60 ms, the low three bits one of 8 values
    kn += [{"id": f"{p}dp", "art": "add", "b": SCHRITT / 2}, {"id": f"{p}dt", "art": "mul", "b": 1 / (16 * SCHRITT)},
           {"id": f"{p}hw", "art": "wahl", "n": 2, "blende": 0}, {"id": f"{p}d2", "art": "mul", "b": 2},
           {"id": f"{p}hn", "art": "mul", "b": -1 / (8 * SCHRITT)}, {"id": f"{p}du", "art": "add"},
           {"id": f"{p}lw", "art": "wahl", "n": 8, "blende": 0}, {"id": f"{p}ds", "art": "add"}]
    kt += [{"von": quelle["delay"], "nach": f"{p}dp.a"}, {"von": f"{p}dp.aus", "nach": f"{p}dt.a"},
           {"von": "h0.aus", "nach": f"{p}hw.e1"}, {"von": "h1.aus", "nach": f"{p}hw.e2"}, {"von": f"{p}dt.aus", "nach": f"{p}hw.wahl"},
           {"von": f"{p}dt.aus", "nach": f"{p}d2.a"}, {"von": f"{p}hw.aus", "nach": f"{p}hn.a"},
           {"von": f"{p}d2.aus", "nach": f"{p}du.a"}, {"von": f"{p}hn.aus", "nach": f"{p}du.b"},
           {"von": f"{p}du.aus", "nach": f"{p}lw.wahl"}, {"von": f"{p}hw.aus", "nach": f"{p}ds.a"}, {"von": f"{p}lw.aus", "nach": f"{p}ds.b"}]
    kt += [{"von": f"l{j}.aus", "nach": f"{p}lw.e{j + 1}"} for j in range(8)]
    # shifter -> delay -> saturator; the Feedback gain after the saturator is applied by the matrix (it needs the unit's own Feedback)
    kn += [{"id": f"{p}sum", "art": "add"}, {"id": f"{p}t", "art": "tonhoehe", "koepfe": 2, "deglitch": 0, "fenster": FENSTER, "mix": 1},
           {"id": f"{p}le", "art": "leitung", "max": 120, "glatt": 15}, {"id": f"{p}sa", "art": "saett"}]
    kt += [{"von": f"{p}lv.aus", "nach": f"{p}sum.a"}, {"von": f"{p}sum.aus", "nach": f"{p}t.x"},
           {"von": quelle["pitch"], "nach": f"{p}t.st"}, {"von": f"{p}sw.aus", "nach": f"{p}t.cent"},
           {"von": f"{p}t.aus", "nach": f"{p}le.x"}, {"von": f"{p}ds.aus", "nach": f"{p}le.zeit"}, {"von": f"{p}le.aus", "nach": f"{p}sa.x"}]
    return kn, kt


def pitch_roh_dual():
    namen = {1: "Input A", 2: "Pitch A", 3: "Feedback A", 4: "Delay A", 5: "Sweep A", 6: "Input B", 7: "Pitch B", 8: "Feedback B", 9: "Delay B",
             10: "Sweep B", 11: "Width", 12: "Mix", 13: "Cross", 14: "Link"}
    kn = [{"id": "ein", "art": "eingang"}, {"id": "aus", "art": "ausgang"}]
    for u, o in (("a", 0), ("b", 5)):
        kn += [regler(o + 1, f"input{u}", min=-24, max=12, mitte=0), regler(o + 2, f"pitch{u}", min=-12, max=12),
               regler(o + 3, f"feedback{u}", min=0, max=0.99, mitte=0.35),
               regler(o + 4, f"delay{u}", min=0, max=15 * SCHRITT, mitte=8 * SCHRITT), regler(o + 5, f"sweep{u}", min=0, max=50)]
    kn += [regler(11, "width", min=0, max=1), regler(12, "mix", min=0, max=1), regler(13, "cross", min=0, max=1), regler(14, "link", min=0, max=1)]
    kt = []
    # shared: the mono sum, constants for the selectors
    kn += [{"id": "ms", "art": "add"}, {"id": "mo", "art": "mul", "b": 0.5}, konst("k0", 0.0), konst("k1", 1.0), konst("h0", 0.0), konst("h1", 8 * SCHRITT)]
    kn += [konst(f"l{j}", j * SCHRITT) for j in range(8)]
    kt += [{"von": "ein.l", "nach": "ms.a"}, {"von": "ein.r", "nach": "ms.b"}, {"von": "ms.aus", "nach": "mo.a"}]
    # the link: what unit B uses; the Link selector is Reverse / Off / Link (positions 0, 1, 2), so the 0.5 fill is Off. Pitch: B's own knob plus
    # -A / 0 / A. Sweep: -A / B / A (Reverse mirrors the direction of the sweep). The rest: A / B / A (Reverse and Link alike)
    kn += [{"id": "npa", "art": "mul", "b": -1}, {"id": "nsa", "art": "mul", "b": -1}, {"id": "pbe", "art": "add"}]
    kt += [{"von": "pitcha.aus", "nach": "npa.a"}, {"von": "sweepa.aus", "nach": "nsa.a"}]
    n, k = wahl3("lkp", "npa.aus", "k0.aus", "pitcha.aus", "link.aus")
    kn += n
    kt += k + [{"von": "pitchb.aus", "nach": "pbe.a"}, {"von": "lkp.aus", "nach": "pbe.b"}]
    eff = {}
    for name in ("input", "feedback", "delay", "sweep"):
        e1 = "nsa.aus" if name == "sweep" else f"{name}a.aus"
        n, k = wahl3(f"lk{name[0]}", e1, f"{name}b.aus", f"{name}a.aus", "link.aus")
        kn += n
        kt += k
        eff[name] = f"lk{name[0]}.aus"
    quelle = {"a": {"input": "inputa.aus", "pitch": "pitcha.aus", "delay": "delaya.aus", "sweep": "sweepa.aus"},
              "b": {"input": eff["input"], "pitch": "pbe.aus", "delay": eff["delay"], "sweep": eff["sweep"]}}
    for u in ("a", "b"):
        n, k = einheit(u, quelle[u])
        kn += n
        kt += k
    # the feedback matrix: own return gain s = (Mono 1, Stereo 0, Both 1), cross gain c = (0, 1, 1); each unit's return is its saturated output
    # times its Feedback, then times s into itself and times c into the other
    n, k = wahl3("gs", "k1.aus", "k0.aus", "k1.aus", "cross.aus")
    kn += n
    kt += k
    n, k = wahl3("gc", "k0.aus", "k1.aus", "k1.aus", "cross.aus")
    kn += n
    kt += k
    fbq = {"a": "feedbacka.aus", "b": eff["feedback"]}
    for u, v in (("a", "b"), ("b", "a")):
        kn += [{"id": f"{u}fb", "art": "mul"}, {"id": f"{u}fs", "art": "mul"}, {"id": f"{u}fc", "art": "mul"}]
        kt += [{"von": f"{u}sa.aus", "nach": f"{u}fb.a"}, {"von": fbq[u], "nach": f"{u}fb.b"},
               {"von": f"{u}fb.aus", "nach": f"{u}fs.a"}, {"von": "gs.aus", "nach": f"{u}fs.b"},
               {"von": f"{u}fb.aus", "nach": f"{u}fc.a"}, {"von": "gc.aus", "nach": f"{u}fc.b"},
               {"von": f"{u}fs.aus", "nach": f"{u}sum.b"}, {"von": f"{u}fc.aus", "nach": f"{v}sum.c"}]
    # width: mid = (A + B) / 2, side = (A - B) / 2, left = mid + Width * side, right = mid - Width * side
    kn += [{"id": "wm", "art": "add"}, {"id": "wmh", "art": "mul", "b": 0.5}, {"id": "nb", "art": "mul", "b": -1}, {"id": "wd", "art": "add"},
           {"id": "wsh", "art": "mul", "b": 0.5}, {"id": "ws", "art": "mul"}, {"id": "nws", "art": "mul", "b": -1},
           {"id": "wl", "art": "add"}, {"id": "wr", "art": "add"}]
    kt += [{"von": "ale.aus", "nach": "wm.a"}, {"von": "ble.aus", "nach": "wm.b"}, {"von": "wm.aus", "nach": "wmh.a"},
           {"von": "ble.aus", "nach": "nb.a"}, {"von": "ale.aus", "nach": "wd.a"}, {"von": "nb.aus", "nach": "wd.b"}, {"von": "wd.aus", "nach": "wsh.a"},
           {"von": "wsh.aus", "nach": "ws.a"}, {"von": "width.aus", "nach": "ws.b"}, {"von": "ws.aus", "nach": "nws.a"},
           {"von": "wmh.aus", "nach": "wl.a"}, {"von": "ws.aus", "nach": "wl.b"}, {"von": "wmh.aus", "nach": "wr.a"}, {"von": "nws.aus", "nach": "wr.b"}]
    mischung(kn, kt, {"l": "wl.aus", "r": "wr.aus"})
    # the panel starts at a doubler: A 8 cent up, B 8 cent down, Cross Mono, Link off, full width, mix 50 %
    p = panel("fx-pitch-roh-dual", "Raw Shifter Dual", [["unita", "unitb"], ["route", "outsec"]], [
        {"id": "unita", "title": "UNIT A", "cols": 3, "controls": [
            knob("inputa", "Input", 1, "db"), knob("pitcha", "Pitch", 2, "raw", unit="st", default=0.5 + 0.08 / 24),
            knob("sweepa", "Sweep", 5, "raw", unit="cent"), knob("delaya", "Delay", 4, "ms"), knob("feedbacka", "Feedback", 3, "percent", default=0.2)]},
        {"id": "unitb", "title": "UNIT B", "cols": 3, "controls": [
            knob("inputb", "Input", 6, "db", wirkt={"ist": ["link", [1]]}, wirkt_text="Link follows unit A: set Link to Off"),
            knob("pitchb", "Pitch", 7, "raw", unit="st", default=0.5 - 0.08 / 24),
            knob("sweepb", "Sweep", 10, "raw", unit="cent", wirkt={"ist": ["link", [1]]}, wirkt_text="Link follows unit A: set Link to Off"),
            knob("delayb", "Delay", 9, "ms", wirkt={"ist": ["link", [1]]}, wirkt_text="Link follows unit A: set Link to Off"),
            knob("feedbackb", "Feedback", 8, "percent", default=0.2, wirkt={"ist": ["link", [1]]}, wirkt_text="Link follows unit A: set Link to Off")]},
        {"id": "route", "title": "ROUTE", "cols": 2, "controls": [
            wahl_steuerung("cross", "Cross", 13, ["Mono", "Stereo", "Both"], default=0, span=2),
            wahl_steuerung("link", "Link", 14, ["Reverse", "Off", "Link"], default=1, span=2)]},
        {"id": "outsec", "title": "OUT", "cols": 2, "controls": [knob("width", "Width", 11, "percent", default=1), knob("mix", "Mix", 12, "percent", default=0.5)]},
    ])
    return graph("fx-pitch-roh-dual", namen, kn, kt), p


GERAETE = {"fx-pitch-roh-dual": pitch_roh_dual}


def main():
    for name, fn in GERAETE.items():
        g, p = fn()
        schreibe(HIER / "demos" / f"{name}.json", g)
        schreibe(HIER / "paneele" / f"{name}.json", p)
        print(f"wrote {name}: {len(g['knoten'])} nodes, {len(g['kanten'])} edges")


if __name__ == "__main__":
    main()
