#!/usr/bin/env python3
"""Builds the Cypher Smooth Shifter Dual `fx-pitch-glatt-dual`: two Smooth Shifters (the unit of `fx-pitch-glatt`: seven modes, splice search,
repeat loop, main and tap delay, two feedbacks with shelves) side by side, a feedback matrix between them, a link between their controls and a
mid/side width. Built from existing blocks only: `tonhoehe` (four copies), `leitung`, `wahl`, `eq`, `saett`, `rueckwaerts`, `sh`, `lfo`,
`transponiere`, `glatt`.

Signal flow of one unit (A and B alike, see build_pitch_glatt.py): in (mono sum) -> Input gain -> Repeat loop + return -> shifter (Algorithm picks
simple or splice search) -> [reverse] -> main delay -> Level -> unit sum; the signal in front of the shifter also feeds the tap delay -> Tap Level
-> unit sum.  Return = main delay out * Feedback + tap delay out * Tap Feedback -> low and high shelf -> saturator.
Between the units: `Cross` decides where each unit's return goes (Mono = into its own shifter, Stereo = into the other one, Both = half into each,
so that a Feedback of 100 % is a loop gain of one in every position).
Each unit's own Mix blends its wet sum against the dry input; the two wet parts become the sides through a mid/side matrix (`Width` 0 = both
sides carry the sum, 1 = A on the left and B on the right); the dry input stays as it is, in stereo.
`Link` couples B to A (selector Reverse / Off / Link, so the 0.5 fill is Off): Link = B's Pitch is an offset on top of A's Pitch, B takes every
other knob of A outright except Repeat; Reverse = as Link, but B's Pitch is the offset minus A's Pitch (the intervals run apart).
Run after changing the tables:  python3 build_pitch_glatt_dual.py   (writes demos/ and paneele/, deterministic).
Ranges are the ones of `fx-pitch-glatt` (chosen, not measured, except Pitch -24..+12 st = ratio 0.25..2.0, Delay 0..393.75 ms in 6.25 ms steps).
"""
import pathlib

from build_modulation import graph, knob, panel, regler, schreibe, wahl_steuerung
from build_pitch_glatt import (DB_ZU_ST, EQ_HOCH, EQ_TIEF, MODI, SCHRITT, TAB_MOD, TAB_RASTER, TAB_ST, konst)

HIER = pathlib.Path(__file__).parent
# per unit: knob number offset 0 (A) or 15 (B); the order is the one of fx-pitch-glatt
NAMEN = ["Pitch", "Mode", "Algorithm", "Delay", "Tap Delay", "Out Delay", "Feedback", "Tap Feedback", "FB Low", "FB High", "Tap Level", "Mix", "Level",
         "Input", "Repeat"]
KIDS = ["pitch", "mode", "algorithm", "delay", "tapdelay", "outdelay", "feedback", "tapfeedback", "fblow", "fbhigh", "taplevel", "mix", "level",
        "input", "repeat"]
# Out Delay is centred on 50 ms (A) and 62.5 ms (B): the units differ at the 0.5 fill, so Width acts on a bare graph. Only the centre differs, the range is the same.
# the knobs B takes from A in Link and Reverse (everything but Pitch, which is an offset, and Repeat)
GEKOPPELT = [k for k in KIDS if k not in ("pitch", "repeat")]


def wahl3(kid, e1, e2, e3, quelle):
    """A three way selector: nodes and edges of a `wahl` over the three sources, picked by `quelle` (a 0..1 knob)"""
    return ([{"id": kid, "art": "wahl", "n": 3, "blende": 20}],
            [{"von": e1, "nach": f"{kid}.e1"}, {"von": e2, "nach": f"{kid}.e2"}, {"von": e3, "nach": f"{kid}.e3"}, {"von": quelle, "nach": f"{kid}.wahl"}])


def tabelle(kn, kt, kid, eintraege, modus):
    """A `wahl` with one entry per mode: floats become a `konst`, strings are signal ports. `modus` is the port of the Mode knob."""
    kn.append({"id": kid, "art": "wahl", "n": len(eintraege), "blende": 20})
    for i, e in enumerate(eintraege):
        if isinstance(e, str):
            kt.append({"von": e, "nach": f"{kid}.e{i + 1}"})
        else:
            cid = f"{kid}c{i + 1}"
            kn.append(konst(cid, e))
            kt.append({"von": f"{cid}.aus", "nach": f"{kid}.e{i + 1}"})
    kt.append({"von": modus, "nach": f"{kid}.wahl"})


def einheit(p, q):
    """One Smooth Shifter. `p` = 'a' or 'b' (prefix of every node id); `q` = the ports of the controls that apply to this unit (for B they come
    through the link). Its summing node in front of the shifter is `<p>sum` (a: the repeat path, b: own return, c: the other unit's return); its wet
    output is `<p>ws.aus`, its saturated return `<p>sa.aus`. Shared nodes: `mo` (mono sum of the input), `h<j>` and `l<j>` (delay step constants)."""
    def i(n):
        return f"{p}{n}"
    kn = [{"id": i("idb"), "art": "mul", "b": DB_ZU_ST}, {"id": i("ig"), "art": "transponiere", "hz": 1}, {"id": i("lv"), "art": "mul"}]
    kt = [{"von": q["input"], "nach": i("idb.a")}, {"von": i("idb.aus"), "nach": i("ig.st")}, {"von": "mo.aus", "nach": i("lv.a")},
          {"von": i("ig.aus"), "nach": i("lv.b")}]
    # Repeat: a 400 ms line holds what it has heard (see build_pitch_glatt.py)
    kn += [{"id": i("rg"), "art": "glatt", "zeit": 0.02}, {"id": i("rn"), "art": "mul", "b": -1}, {"id": i("ri"), "art": "add", "b": 1},
           {"id": i("xin"), "art": "mul"}, {"id": i("rl"), "art": "leitung", "zeit": 400, "max": 400, "glatt": 0}, {"id": i("rf"), "art": "mul"},
           {"id": i("xr"), "art": "add"}]
    kt += [{"von": q["repeat"], "nach": i("rg.x")}, {"von": i("rg.aus"), "nach": i("rn.a")}, {"von": i("rn.aus"), "nach": i("ri.a")},
           {"von": i("lv.aus"), "nach": i("xin.a")}, {"von": i("ri.aus"), "nach": i("xin.b")},
           {"von": i("xr.aus"), "nach": i("rl.x")}, {"von": i("rl.aus"), "nach": i("rf.a")}, {"von": i("rg.aus"), "nach": i("rf.b")},
           {"von": i("xin.aus"), "nach": i("xr.a")}, {"von": i("rf.aus"), "nach": i("xr.b")}]
    # the 64 delay steps of 6.25 ms: t = (Delay + half a step) / 64 steps; the high digit picks 0, 50 .. 350 ms, the low digit one of 8 values
    kn += [{"id": i("dp"), "art": "add", "b": SCHRITT / 2}, {"id": i("dt"), "art": "mul", "b": 1 / (64 * SCHRITT)},
           {"id": i("hw"), "art": "wahl", "n": 8, "blende": 0}, {"id": i("d8"), "art": "mul", "b": 8}, {"id": i("hn"), "art": "mul", "b": -1 / (8 * SCHRITT)},
           {"id": i("du"), "art": "add"}, {"id": i("lw"), "art": "wahl", "n": 8, "blende": 0}, {"id": i("ds"), "art": "add"}]
    kt += [{"von": q["delay"], "nach": i("dp.a")}, {"von": i("dp.aus"), "nach": i("dt.a")}, {"von": i("dt.aus"), "nach": i("hw.wahl")},
           {"von": i("dt.aus"), "nach": i("d8.a")}, {"von": i("hw.aus"), "nach": i("hn.a")}, {"von": i("d8.aus"), "nach": i("du.a")},
           {"von": i("hn.aus"), "nach": i("du.b")}, {"von": i("du.aus"), "nach": i("lw.wahl")}, {"von": i("hw.aus"), "nach": i("ds.a")},
           {"von": i("lw.aus"), "nach": i("ds.b")}]
    for j in range(8):
        kt += [{"von": f"h{j}.aus", "nach": i(f"hw.e{j + 1}")}, {"von": f"l{j}.aus", "nach": i(f"lw.e{j + 1}")}]
    # the modulation sources: Random = a sample and hold gliding to a new value every period, Flange = a sine at 0.8 Hz * 2^(1.5 * Pitch / 12)
    kn += [{"id": i("pn"), "art": "mul", "b": -1}, {"id": i("rr"), "art": "transponiere", "hz": 10}, {"id": i("rgl"), "art": "transponiere", "hz": 100},
           {"id": i("zf"), "art": "sh"}, {"id": i("p15"), "art": "mul", "b": 1.5}, {"id": i("fr"), "art": "transponiere", "hz": 0.8},
           {"id": i("lfo"), "art": "lfo", "form": 0}]
    kt += [{"von": q["pitch"], "nach": i("pn.a")}, {"von": q["pitch"], "nach": i("rr.st")}, {"von": i("pn.aus"), "nach": i("rgl.st")},
           {"von": i("rr.aus"), "nach": i("zf.rate")}, {"von": i("rgl.aus"), "nach": i("zf.glatt")},
           {"von": q["pitch"], "nach": i("p15.a")}, {"von": i("p15.aus"), "nach": i("fr.st")}, {"von": i("fr.aus"), "nach": i("lfo.rate")}]
    # per-mode tables (rows in the order of MODI)
    tabelle(kn, kt, i("fst"), TAB_ST, q["mode"])
    tabelle(kn, kt, i("fra"), TAB_RASTER, q["mode"])
    tabelle(kn, kt, i("fma"), TAB_MOD, q["mode"])
    tabelle(kn, kt, i("fms"), [0.0, 0.0, 0.0, 0.0, i("zf.aus"), i("lfo.aus"), 0.0], q["mode"])
    tabelle(kn, kt, i("ffe"), [50.0, 50.0, i("ds.aus"), 50.0, 50.0, 50.0, 50.0], q["mode"])
    # the shifter pair: sum = repeat path + returns; Algorithm picks the simple or the splice searching copy
    kn += [{"id": i("sum"), "art": "add"}, {"id": i("st"), "art": "mul"}]
    kt += [{"von": q["pitch"], "nach": i("st.a")}, {"von": i("fst.aus"), "nach": i("st.b")}]
    kn += [{"id": i("ta"), "art": "tonhoehe", "koepfe": 2, "deglitch": 0, "mix": 1}, {"id": i("tb"), "art": "tonhoehe", "koepfe": 2, "deglitch": 1, "mix": 1},
           {"id": i("alg"), "art": "wahl", "n": 2, "blende": 20}]
    kt += [{"von": i("sum.aus"), "nach": i("ta.x")}, {"von": i("st.aus"), "nach": i("ta.st")}, {"von": i("ffe.aus"), "nach": i("ta.fenster")},
           {"von": i("sum.aus"), "nach": i("tb.x")}, {"von": i("st.aus"), "nach": i("tb.st")}, {"von": i("ffe.aus"), "nach": i("tb.fenster")},
           {"von": i("ta.aus"), "nach": i("alg.e1")}, {"von": i("tb.aus"), "nach": i("alg.e2")}, {"von": q["algorithm"], "nach": i("alg.wahl")}]
    # Reverse mode plays the shifter output backward in segments of the Delay step, the others pass it
    kn += [{"id": i("rv"), "art": "rueckwaerts", "zeit": 100, "fb": 0, "mix": 1, "max": 400}]
    kt += [{"von": i("alg.aus"), "nach": i("rv.x")}, {"von": i("ds.aus"), "nach": i("rv.zeit")}]
    tabelle(kn, kt, i("fqu"), [i("alg.aus")] * 6 + [i("rv.l")], q["mode"])
    # main delay = Out Delay + (Delay step in the modes that use it) + the modulation; the tap delay reads the signal in front of the shifter
    kn += [{"id": i("gm"), "art": "mul"}, {"id": i("m1"), "art": "add", "b": 1}, {"id": i("mm"), "art": "mul"}, {"id": i("zt"), "art": "add"},
           {"id": i("lm"), "art": "leitung", "max": 800, "glatt": 15}, {"id": i("ld"), "art": "leitung", "max": 400, "glatt": 15}]
    kt += [{"von": i("ds.aus"), "nach": i("gm.a")}, {"von": i("fra.aus"), "nach": i("gm.b")}, {"von": i("fms.aus"), "nach": i("m1.a")},
           {"von": i("m1.aus"), "nach": i("mm.a")}, {"von": i("fma.aus"), "nach": i("mm.b")},
           {"von": q["outdelay"], "nach": i("zt.a")}, {"von": i("gm.aus"), "nach": i("zt.b")}, {"von": i("mm.aus"), "nach": i("zt.c")},
           {"von": i("fqu.aus"), "nach": i("lm.x")}, {"von": i("zt.aus"), "nach": i("lm.zeit")},
           {"von": i("sum.aus"), "nach": i("ld.x")}, {"von": q["tapdelay"], "nach": i("ld.zeit")}]
    # return: both delay outputs scaled, through the shelves and the saturator; the matrix decides where it goes
    kn += [{"id": i("fm"), "art": "mul"}, {"id": i("fd"), "art": "mul"}, {"id": i("fs"), "art": "add"},
           {"id": i("eq"), "art": "eq", "t1": 2, "f1": EQ_TIEF, "t2": 3, "f2": EQ_HOCH}, {"id": i("sa"), "art": "saett"}]
    kt += [{"von": i("lm.aus"), "nach": i("fm.a")}, {"von": q["feedback"], "nach": i("fm.b")},
           {"von": i("ld.aus"), "nach": i("fd.a")}, {"von": q["tapfeedback"], "nach": i("fd.b")}, {"von": i("fm.aus"), "nach": i("fs.a")},
           {"von": i("fd.aus"), "nach": i("fs.b")}, {"von": i("fs.aus"), "nach": i("eq.x")}, {"von": q["fblow"], "nach": i("eq.g1")},
           {"von": q["fbhigh"], "nach": i("eq.g2")}, {"von": i("eq.l"), "nach": i("sa.x")}, {"von": i("xr.aus"), "nach": i("sum.a")}]
    # levels (dB -> gain) and the wet sum of the unit
    kn += [{"id": i("mdb"), "art": "mul", "b": DB_ZU_ST}, {"id": i("mg"), "art": "transponiere", "hz": 1},
           {"id": i("tdb"), "art": "mul", "b": DB_ZU_ST}, {"id": i("tg"), "art": "transponiere", "hz": 1},
           {"id": i("wm"), "art": "mul"}, {"id": i("wt"), "art": "mul"}, {"id": i("ws"), "art": "add"}]
    kt += [{"von": q["level"], "nach": i("mdb.a")}, {"von": i("mdb.aus"), "nach": i("mg.st")}, {"von": q["taplevel"], "nach": i("tdb.a")},
           {"von": i("tdb.aus"), "nach": i("tg.st")}, {"von": i("lm.aus"), "nach": i("wm.a")}, {"von": i("mg.aus"), "nach": i("wm.b")},
           {"von": i("ld.aus"), "nach": i("wt.a")}, {"von": i("tg.aus"), "nach": i("wt.b")},
           {"von": i("wm.aus"), "nach": i("ws.a")}, {"von": i("wt.aus"), "nach": i("ws.b")}]
    return kn, kt


def pitch_glatt_dual():
    namen = {}
    kn = [{"id": "ein", "art": "eingang"}, {"id": "aus", "art": "ausgang"}]
    for u, o in (("a", 0), ("b", 15)):
        for n, (name, kid) in enumerate(zip(NAMEN, KIDS), start=1):
            namen[o + n] = f"{name} {u.upper()}"
    # the regler of one unit, as in fx-pitch-glatt (the ids carry the unit letter)
    def reglerset(u, o):
        return [regler(o + 1, f"pitch{u}", min=-24, max=12), regler(o + 2, f"mode{u}", min=0, max=1), regler(o + 3, f"algorithm{u}", min=0, max=1),
                regler(o + 4, f"delay{u}", min=0, max=64 * SCHRITT - SCHRITT, mitte=6 * SCHRITT),
                regler(o + 5, f"tapdelay{u}", min=0, max=393.75, mitte=100), regler(o + 6, f"outdelay{u}", min=0, max=393.75, mitte=50 if u == "a" else 62.5),
                regler(o + 7, f"feedback{u}", min=0, max=1, mitte=0.35), regler(o + 8, f"tapfeedback{u}", min=0, max=1, mitte=0.35),
                regler(o + 9, f"fblow{u}", min=-12, max=12, mitte=0), regler(o + 10, f"fbhigh{u}", min=-12, max=12, mitte=0),
                regler(o + 11, f"taplevel{u}", min=-60, max=0, mitte=-12), regler(o + 12, f"mix{u}", min=0, max=1),
                regler(o + 13, f"level{u}", min=-60, max=0, mitte=-6), regler(o + 14, f"input{u}", min=-24, max=3, mitte=0),
                regler(o + 15, f"repeat{u}", min=0, max=1)]
    kn += reglerset("a", 0) + reglerset("b", 15)
    namen[31], namen[32], namen[33] = "Cross", "Link", "Width"
    kn += [regler(31, "cross", min=0, max=1), regler(32, "link", min=0, max=1), regler(33, "width", min=0, max=1)]
    kt = []
    # shared: the mono sum and the constants of the delay step selectors
    kn += [{"id": "ms", "art": "add"}, {"id": "mo", "art": "mul", "b": 0.5}, konst("k0", 0.0), konst("k1", 1.0), konst("kh", 0.5)]
    kn += [konst(f"h{j}", j * 8 * SCHRITT) for j in range(8)] + [konst(f"l{j}", j * SCHRITT) for j in range(8)]
    kt += [{"von": "ein.l", "nach": "ms.a"}, {"von": "ein.r", "nach": "ms.b"}, {"von": "ms.aus", "nach": "mo.a"}]
    # the link: what unit B uses; the Link selector is Reverse / Off / Link (positions 0, 1, 2), so the 0.5 fill is Off. Pitch: B's own knob plus
    # -A / 0 / A. Every other coupled knob: A / B / A
    kn += [{"id": "npa", "art": "mul", "b": -1}, {"id": "pbe", "art": "add"}]
    kt += [{"von": "pitcha.aus", "nach": "npa.a"}]
    n, k = wahl3("lkp", "npa.aus", "k0.aus", "pitcha.aus", "link.aus")
    kn += n
    kt += k + [{"von": "pitchb.aus", "nach": "pbe.a"}, {"von": "lkp.aus", "nach": "pbe.b"}]
    qa = {kid: f"{kid}a.aus" for kid in KIDS}
    qb = {kid: f"{kid}b.aus" for kid in KIDS}
    qb["pitch"] = "pbe.aus"
    for kid in GEKOPPELT:
        n, k = wahl3(f"lk{kid}", f"{kid}a.aus", f"{kid}b.aus", f"{kid}a.aus", "link.aus")
        kn += n
        kt += k
        qb[kid] = f"lk{kid}.aus"
    for u, q in (("a", qa), ("b", qb)):
        n, k = einheit(u, q)
        kn += n
        kt += k
    # the feedback matrix: own return gain s = (Mono 1, Stereo 0, Both 1/2), cross gain c = (0, 1, 1/2); each unit's saturated return goes times s
    # into itself and times c into the other. Both splits the return in halves, so that in every position a Feedback of 100 % is a loop gain of one
    n, k = wahl3("gs", "k1.aus", "k0.aus", "kh.aus", "cross.aus")
    kn += n
    kt += k
    n, k = wahl3("gc", "k0.aus", "k1.aus", "kh.aus", "cross.aus")
    kn += n
    kt += k
    for u, v in (("a", "b"), ("b", "a")):
        kn += [{"id": f"{u}fo", "art": "mul"}, {"id": f"{u}fc", "art": "mul"}]
        kt += [{"von": f"{u}sa.aus", "nach": f"{u}fo.a"}, {"von": "gs.aus", "nach": f"{u}fo.b"},
               {"von": f"{u}sa.aus", "nach": f"{u}fc.a"}, {"von": "gc.aus", "nach": f"{u}fc.b"},
               {"von": f"{u}fo.aus", "nach": f"{u}sum.b"}, {"von": f"{u}fc.aus", "nach": f"{v}sum.c"}]
    # each unit's Mix: wet part = wet sum * Mix; the dry gain of the stereo input is 1 - (Mix A + Mix B) / 2
    qmix = {"a": "mixa.aus", "b": qb["mix"]}
    for u in ("a", "b"):
        kn += [{"id": f"{u}wx", "art": "mul"}]
        kt += [{"von": f"{u}ws.aus", "nach": f"{u}wx.a"}, {"von": qmix[u], "nach": f"{u}wx.b"}]
    kn += [{"id": "mxs", "art": "add"}, {"id": "mxh", "art": "mul", "b": -0.5}, {"id": "dg", "art": "add", "b": 1}]
    kt += [{"von": qmix["a"], "nach": "mxs.a"}, {"von": qmix["b"], "nach": "mxs.b"}, {"von": "mxs.aus", "nach": "mxh.a"}, {"von": "mxh.aus", "nach": "dg.a"}]
    # width: mid = (A + B) / 2, side = (A - B) / 2, left = mid + Width * side, right = mid - Width * side
    kn += [{"id": "wm", "art": "add"}, {"id": "wmh", "art": "mul", "b": 0.5}, {"id": "nb", "art": "mul", "b": -1}, {"id": "wd", "art": "add"},
           {"id": "wsh", "art": "mul", "b": 0.5}, {"id": "wsd", "art": "mul"}, {"id": "nws", "art": "mul", "b": -1},
           {"id": "wl", "art": "add"}, {"id": "wr", "art": "add"}]
    kt += [{"von": "awx.aus", "nach": "wm.a"}, {"von": "bwx.aus", "nach": "wm.b"}, {"von": "wm.aus", "nach": "wmh.a"},
           {"von": "bwx.aus", "nach": "nb.a"}, {"von": "awx.aus", "nach": "wd.a"}, {"von": "nb.aus", "nach": "wd.b"}, {"von": "wd.aus", "nach": "wsh.a"},
           {"von": "wsh.aus", "nach": "wsd.a"}, {"von": "width.aus", "nach": "wsd.b"}, {"von": "wsd.aus", "nach": "nws.a"},
           {"von": "wmh.aus", "nach": "wl.a"}, {"von": "wsd.aus", "nach": "wl.b"}, {"von": "wmh.aus", "nach": "wr.a"}, {"von": "nws.aus", "nach": "wr.b"}]
    # output: wet side + dry input times the dry gain
    for s in ("l", "r"):
        kn += [{"id": f"dr{s}", "art": "mul"}, {"id": f"o{s}", "art": "add"}]
        kt += [{"von": f"ein.{s}", "nach": f"dr{s}.a"}, {"von": "dg.aus", "nach": f"dr{s}.b"},
               {"von": f"w{s}.aus", "nach": f"o{s}.a"}, {"von": f"dr{s}.aus", "nach": f"o{s}.b"}, {"von": f"o{s}.aus", "nach": f"aus.{s}"}]

    def einheit_panel(u, titel, o, gekoppelt):
        def w(extra=None):
            return {"wirkt": {"ist": ["link", [1]]}, "wirkt_text": "Link follows unit A: set Link to Off"} if gekoppelt else {}
        return [
            {"id": f"in{u}", "title": f"{titel} IN", "cols": 2, "controls": [
                knob(f"input{u}", "Input", o + 14, "db", **w()), wahl_steuerung(f"repeat{u}", "Repeat", o + 15, ["Off", "On"], default=0)]},
            {"id": f"shift{u}", "title": f"{titel} SHIFT", "cols": 3, "controls": [
                wahl_steuerung(f"mode{u}", "Mode", o + 2, MODI, default=0, span=3, **w()),
                knob(f"pitch{u}", "Pitch", o + 1, "raw", unit="st", default=2 / 3),
                wahl_steuerung(f"algorithm{u}", "Algorithm", o + 3, ["Simple", "Smooth"], default=1, **w())]},
            {"id": f"delays{u}", "title": f"{titel} DELAY", "cols": 3, "controls": [
                knob(f"delay{u}", "Delay", o + 4, "ms", default=0.05, **w()),
                knob(f"tapdelay{u}", "Tap Delay", o + 5, "ms", default=0.25, **w()), knob(f"outdelay{u}", "Out Delay", o + 6, "ms", default=0, **w())]},
            {"id": f"fb{u}", "title": f"{titel} FEEDBACK", "cols": 4, "controls": [
                knob(f"feedback{u}", "Feedback", o + 7, "percent", default=0, **w()), knob(f"tapfeedback{u}", "Tap Feedback", o + 8, "percent", default=0, **w()),
                knob(f"fblow{u}", "FB Low", o + 9, "raw", unit="dB", **w()), knob(f"fbhigh{u}", "FB High", o + 10, "raw", unit="dB", **w())]},
            {"id": f"out{u}", "title": f"{titel} OUT", "cols": 3, "controls": [
                knob(f"taplevel{u}", "Tap Level", o + 11, "db", default=0, **w()), knob(f"level{u}", "Level", o + 13, "db", default=1, **w()),
                knob(f"mix{u}", "Mix", o + 12, "percent", default=1, **w())]},
        ]
    # the panel starts at Mode Pitch, Pitch 0 st (A) with Link off, Cross Mono, full width
    p = panel("fx-pitch-glatt-dual", "Smooth Shifter Dual",
              [["ina", "shifta", "delaysa"], ["fba", "outa"], ["inb", "shiftb", "delaysb"], ["fbb", "outb"], ["route"]],
              einheit_panel("a", "A", 0, False) + einheit_panel("b", "B", 15, True) + [
        {"id": "route", "title": "ROUTE", "cols": 3, "controls": [
            wahl_steuerung("cross", "Cross", 31, ["Mono", "Stereo", "Both"], default=0),
            wahl_steuerung("link", "Link", 32, ["Reverse", "Off", "Link"], default=1), knob("width", "Width", 33, "percent", default=1)]}])
    return graph("fx-pitch-glatt-dual", namen, kn, kt), p


GERAETE = {"fx-pitch-glatt-dual": pitch_glatt_dual}


def main():
    for name, fn in GERAETE.items():
        g, p = fn()
        schreibe(HIER / "demos" / f"{name}.json", g)
        schreibe(HIER / "paneele" / f"{name}.json", p)
        print(f"wrote {name}: {len(g['knoten'])} nodes, {len(g['kanten'])} edges")


if __name__ == "__main__":
    main()
