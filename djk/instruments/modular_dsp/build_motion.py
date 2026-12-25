#!/usr/bin/env python3
"""Builds the two tempo-locked movement effects from existing blocks, each with a front panel: `fx-filter-motion` and `fx-pump`.

Filter Motion: one pattern of 16 steps (3 to 16 of them in use) drives a filter cutoff and, by the Gate knob, the volume. The pattern is read
from the host beat (`lfo` with `takt`), so it sits on bar one of the studio clock after a load in mid bar, a tempo change or a jump. On top a
ride adds cutoff over 4 to 64 bars: `Once` starts at the next bar line (an `sh` clocked on the bar line holds the switch) and stays
open, `Loop` and `Up/down` repeat, locked to bar one. Switching the ride off closes it at once, and on again waits for the next bar line.

Pump: a gain that dips on a beat grid and comes back, on the whole signal or only below or above a crossover. No key input.

Run after changing the tables:  python3 build_motion.py   (writes demos/, paneele/ and schemas/, deterministic), then
python3 schema_library.py --index.
"""
from build_modulation import HIER, graph, knob, main_aus, panel, regler, schreibe, wahl_steuerung

DB_TO_ST = 1.993157   # semitones of `transponiere` per dB: 2^(st / 12) = 10^(dB / 20)


class Net:
    """Nodes and edges of a graph under construction. `n` adds a node and returns its id; a number as an input is a fixed value."""

    def __init__(self):
        self.nodes, self.edges = [], []

    def n(self, nid, art, **w):
        node = {"id": nid, "art": art}
        for key, val in w.items():
            if isinstance(val, str):
                self.edges.append({"von": val if "." in val else f"{val}.aus", "nach": f"{nid}.{key}"})
            else:
                node[key] = val
        self.nodes.append(node)
        return nid

    def knob(self, nid, nr, **w):
        self.nodes.append(regler(nr, nid, **w))
        return nid

    def const(self, nid, value):
        return self.n(nid, "konst", wert=value)

    def table(self, nid, values, at, morph=False):
        """A `wahl` over constants: `at` is the index 0..n-1 (rounded), or with `morph` a position 0..1 between neighbours."""
        inputs = {f"e{i + 1}": self.const(f"{nid}{i}", v) for i, v in enumerate(values)}
        extra = {"norm": 1, "modus": 1} if morph else {"norm": 0, "blende": 0}
        return self.n(nid, "wahl", n=len(values), wahl=at, **extra, **inputs)

    def pick(self, nid, inputs, at, blend=0):
        """A `wahl` over signals: `at` is the index 0..n-1 (rounded)."""
        return self.n(nid, "wahl", n=len(inputs), norm=0, blende=blend, wahl=at, **{f"e{i + 1}": s for i, s in enumerate(inputs)})


def scaled(cid, label, k, fmt, value, **w):
    return knob(cid, label, k, fmt, default=value, **w)


def fader(cid, label, k, value):
    return {"id": cid, "type": "fader", "label": label, "bind": {"param": f"k{k}"}, "format": "percent", "default": value, "draw": "steps"}


def past_steps(i):
    """The `wirkt` of bar `i` (1..16): it plays while the Steps knob (3 + round(13 x)) reaches it. The first three always play."""
    if i <= 3:
        return {}
    return {"wirkt": {"ueber": ["length", round((i - 3.5) / 13, 4)]}, "wirkt_text": "Past the Steps count: not played"}


# ------------------------------------------------------------------------------------------------------------- fx-filter-motion
MOTION = "fx-filter-motion"
MOTION_NAMES = {1: "Cutoff", 2: "Resonance", 3: "Depth", 4: "Ride", 5: "Ride depth", 6: "Gate", 7: "Glide", 8: "Drive", 9: "Type",
                10: "Step length", 11: "Steps", 12: "Ride bars", 13: "Mix", 14: "Output", 15: "Ride reso", 16: "Ride mode",
                **{16 + i: f"Step {i}" for i in range(1, 17)}}
# the pattern a fresh device plays: the off-beats open, the last third of the bar opens further
PATTERN = [0.15, 0.35, 0.8, 0.2, 0.15, 0.45, 1.0, 0.25, 0.15, 0.35, 0.7, 0.3, 0.2, 0.55, 0.9, 0.4]
TYPES = ["Ladder", "Diode", "SEM", "Band"]
STEP_NAMES = ["1/8", "1/16", "1/16T"]
STEP_BEATS = [0.5, 0.25, 1 / 6]
LENGTHS = list(range(3, 17))
RIDE_BARS = [4, 8, 16, 32, 48, 64]
RIDE_MODES = ["Once", "Loop", "Up/down"]
CUT_DEFAULT, DEPTH_DEFAULT, RIDE_DEFAULT = 0.35, 0.5, 0.5714286
BAND_MAKEUP = 3.2  # the band pass carries much less than the low passes: picking it on a record must not take the sound away


def motion():
    g = Net()
    g.n("ein", "eingang")
    # no `vorgabe` on any knob: an effect graph keeps the 0.5 fill of an insert stage, the panel is the home of the start values
    g.knob("cut", 1, min=40, max=8000, log=1)
    g.knob("res", 2, min=0, max=1)
    g.knob("depth", 3, min=0, max=72)
    g.knob("ride", 4, min=0, max=1, rastet=1)
    g.knob("rdep", 5, min=0, max=84)
    g.knob("gate", 6, min=0, max=1)
    g.knob("glide", 7, min=0, max=1)
    g.knob("drive", 8, min=0, max=24)
    g.knob("type", 9, min=0, max=len(TYPES) - 1)
    g.knob("rate", 10, min=0, max=len(STEP_NAMES) - 1)
    g.knob("len", 11, min=0, max=len(LENGTHS) - 1)
    g.knob("bars", 12, min=0, max=len(RIDE_BARS) - 1)
    g.knob("mix", 13, min=0, max=1)
    g.knob("out", 14, min=-12, max=12)
    g.knob("rres", 15, min=0, max=1)
    g.knob("mode", 16, min=0, max=len(RIDE_MODES) - 1)
    for i in range(16):
        g.knob(f"s{i + 1}", 17 + i, min=0, max=1)

    # ---- the step clock: position 0..length on the host beat
    g.table("steplen", STEP_BEATS, "rate")
    # length = 3 + round(knob): two tables of eight, the second for 11..16
    g.table("lenlo", LENGTHS[:8], "len")
    g.n("lenhi_at", "add", a="len", b=-8)
    g.table("lenhi", LENGTHS[8:], "lenhi_at")
    g.n("lensel_at", "add", a="len", b=-7)
    g.pick("length", ["lenlo", "lenhi"], "lensel_at")
    g.n("period", "mul", a="length", b="steplen")
    g.n("clock", "lfo", form=2, takt="period")
    g.n("half", "mul", a="clock", b=0.5)
    g.n("u", "add", a="half", b=0.5)
    g.n("u_in", "mul", a="u", b=0.999999)   # never the length itself at the very end of a period
    g.n("pos", "mul", a="u_in", b="length")
    g.n("at_a", "add", a="pos", b=-0.5)     # the selector rounds: minus a half gives the floor
    g.n("at_b", "add", a="at_a", b=-8)
    g.n("at_bank", "add", a="at_a", b=-7)
    g.pick("bank_a", [f"s{i}" for i in range(1, 9)], "at_a")
    g.pick("bank_b", [f"s{i}" for i in range(9, 17)], "at_b")
    g.pick("step", ["bank_a", "bank_b"], "at_bank")

    # glide (a share of the step length), then a fixed 1.5 ms so that a hard step does not click
    g.n("gl_a", "mul", a="glide", b="steplen")
    g.n("gl_beats", "mul", a="gl_a", b=0.5)
    g.n("glided", "glatt", x="step", zeit="gl_beats", takt=1)
    g.n("v", "glatt", x="glided", zeit=0.0015)

    # ---- the ride: 0..1
    g.n("go_at", "add", a="ride", b=-0.01)                      # on only above the middle: a knob left at the 0.5 fill rides nothing
    g.n("go", "wahl", n=2, norm=1, blende=0, wahl="go_at", e1=g.const("go0", 0), e2=g.const("go1", 1))
    g.n("go_late", "leitung", x="go", zeit=1.0, max=2)          # 0 in the very first samples: a load in mid bar waits for the bar line
    # `held`: the switch as it stood at the last bar line, and 0 from the moment it goes off (off and on again within one bar waits for the
    # line). Its trigger rises when the switch goes off and where the bar saw falls (bar line, or a clock set back): the saw of 1 ms ago is higher
    g.n("bar", "lfo", form=2, takt=4)
    g.n("bar_late", "leitung", x="bar", zeit=1.0, max=2)
    g.n("bar_neg", "mul", a="bar", b=-1)
    g.n("bar_drop", "add", a="bar_late", b="bar_neg")
    g.n("drop_at", "mul", a="bar_drop", b=1e6)
    g.pick("bar_tick", [g.const("tick0", 0), g.const("tick1", 1)], "drop_at")
    g.n("go_neg", "mul", a="go", b=-1)
    g.n("held_trig", "add", a="bar_tick", b="go_neg", c=1)
    g.n("held_x", "mul", a="go", b="go_late")
    g.n("held", "sh", x="held_x", trig="held_trig")
    g.table("barbeats_set", [4 * b for b in RIDE_BARS], "bars")
    g.n("barbeats", "sh", x="barbeats_set", trig="held")        # the length is taken when the ride starts: turning the knob moves no running ride
    g.n("once", "lfo", form=2, einmal=1, taktneustart=1, trig="held", takt="barbeats")
    g.n("loop", "lfo", form=2, takt="barbeats")
    g.n("updown", "lfo", form=1, takt="barbeats")
    g.pick("ride_wave", ["once", "loop", "updown"], "mode", blend=10)
    g.n("ride_half", "mul", a="ride_wave", b=0.5)
    g.n("ride01", "add", a="ride_half", b=0.5)
    g.n("ride_on", "mul", a="ride01", b="held")
    g.n("ride_now", "mul", a="ride_on", b="go")                 # off closes at once, without waiting for the bar
    g.n("r", "glatt", x="ride_now", zeit=0.008)

    # ---- cutoff = Cutoff * 2^((Depth * step + Ride depth * ride) / 12)
    g.n("st_steps", "mul", a="v", b="depth")
    g.n("st_ride", "mul", a="r", b="rdep")
    g.n("st", "add", a="st_steps", b="st_ride")
    g.n("fc", "transponiere", hz="cut", st="st")
    # resonance, raised by the ride up to full
    g.n("rr", "mul", a="r", b="rres")
    g.n("rr_res", "mul", a="rr", b="res")
    g.n("rr_neg", "mul", a="rr_res", b=-1)
    g.n("reso", "add", a="res", b="rr", c="rr_neg")
    g.n("reso_ladder", "mul", a="reso", b=0.93)                  # below self-oscillation: silence in gives silence out
    g.n("reso_diode", "mul", a="reso", b=0.92)
    g.n("fc_diode", "mul", a="fc", b=2)                          # the diode ladder sits about an octave low at the same number

    # ---- make-up per type: resonance takes level from the ladders
    g.n("mk_l0", "mul", a="reso", b=1.2)
    g.n("mk_ladder", "add", a="mk_l0", b=1)
    g.n("mk_d0", "mul", a="reso", b=0.6)
    g.n("mk_diode", "add", a="mk_d0", b=1)
    g.pick("makeup", ["mk_ladder", "mk_diode", g.const("mk_sem", 1.0), g.const("mk_band", BAND_MAKEUP)], "type", blend=20)

    # ---- drive around a tanh: unity for small signals, half the drive is heard as level, the ceiling keeps resonant peaks in (+4 dB at 0)
    g.n("antrieb", "add", a="drive", b=-4)
    g.n("post_half", "mul", a="drive", b=-0.5)
    g.n("post_db", "add", a="post_half", b=4)
    g.n("post_st", "mul", a="post_db", b=DB_TO_ST)
    g.n("post", "transponiere", hz=g.const("one", 1), st="post_st")
    g.n("out_st", "mul", a="out", b=DB_TO_ST)
    g.n("outgain", "transponiere", hz="one", st="out_st")
    # the gate: 1 - Gate * (1 - step)
    g.n("v_down", "add", a="v", b=-1)
    g.n("gate_cut", "mul", a="gate", b="v_down")
    g.n("vca", "add", a="gate_cut", b=1)
    g.n("wetgain", "mul", a="vca", b="outgain")
    g.n("wetmix", "mul", a="wetgain", b="mix")
    g.n("drymix_neg", "mul", a="mix", b=-1)
    g.n("drymix", "add", a="drymix_neg", b=1)

    outs = {}
    for s in ("l", "r"):
        x = f"ein.{s}"
        g.n(f"ladder{s}", "ladder", x=x, cutoff="fc", reso="reso_ladder")
        g.n(f"diode{s}", "diode", x=x, cutoff="fc_diode", reso="reso_diode", antrieb=0, bass=0.5)
        g.n(f"sem{s}", "sem", x=x, cutoff="fc", reso="reso", form=0)
        g.n(f"band{s}", "sem", x=x, cutoff="fc", reso="reso", form=0)
        g.pick(f"filt{s}", [f"ladder{s}", f"diode{s}", f"sem{s}", f"band{s}.bp"], "type", blend=20)
        g.n(f"mk{s}", "mul", a=f"filt{s}", b="makeup")
        g.n(f"sat{s}", "saett", x=f"mk{s}", antrieb="antrieb")
        g.n(f"post{s}", "mul", a=f"sat{s}", b="post")
        g.n(f"wet{s}", "mul", a=f"post{s}", b="wetmix")
        g.n(f"dry{s}", "mul", a=x, b="drymix")
        outs[s] = g.n(f"sum{s}", "add", a=f"dry{s}", b=f"wet{s}")
    g.n("aus", "ausgang", l=outs["l"], r=outs["r"])

    def steps(sid, first):
        return {"id": sid, "title": f"STEPS {first}-{first + 7}", "cols": 8, "controls": [
            {**fader(f"s{i}", str(i), 16 + i, PATTERN[i - 1]), **past_steps(i)} for i in range(first, first + 8)]}

    p = panel(MOTION, "Filter Motion", [["s1", "s2"], ["ride", "filter", "pattern", "outsec"]], [
        steps("s1", 1),
        steps("s2", 9),
        {"id": "filter", "title": "FILTER", "cols": 3, "controls": [
            scaled("cutoff", "Cutoff", 1, "hz", CUT_DEFAULT), scaled("reso", "Resonance", 2, "percent", 0.55),
            scaled("drive", "Drive", 8, "db", 0.25),
            wahl_steuerung("type", "Type", 9, TYPES, default=0, span=3),
        ]},
        {"id": "pattern", "title": "PATTERN", "cols": 3, "controls": [
            scaled("depth", "Depth", 3, "raw", DEPTH_DEFAULT, unit="st"), scaled("gate", "Gate", 6, "percent", 0.0),
            scaled("glide", "Glide", 7, "percent", 0.2),
            wahl_steuerung("rate", "Step length", 10, STEP_NAMES, default=1, span=2),
            scaled("length", "Steps", 11, "raw", 1.0, einheitlos=True, scale={"labels": [str(n) for n in LENGTHS]}),
        ]},
        {"id": "ride", "title": "RIDE", "cols": 3, "controls": [
            {"id": "ride", "type": "switch", "label": "Ride", "bind": {"param": "k4"}, "default": 0},
            scaled("rdepth", "Ride depth", 5, "raw", RIDE_DEFAULT, unit="st"), scaled("rreso", "Ride reso", 15, "percent", 0.0),
            wahl_steuerung("rbars", "Ride bars", 12, [str(b) for b in RIDE_BARS], default=2, span=3),
            wahl_steuerung("rmode", "Ride mode", 16, RIDE_MODES, default=0, span=3),
        ]},
        {"id": "outsec", "title": "OUT", "cols": 1, "controls": [
            scaled("mix", "Mix", 13, "percent", 1.0), scaled("output", "Output", 14, "db", 0.5)]},
    ])
    return graph(MOTION, MOTION_NAMES, g.nodes, g.edges), p


# ---------------------------------------------------------------------------------------------------------------------- fx-pump
PUMP = "fx-pump"
PUMP_NAMES = {1: "Depth", 2: "Rate", 3: "Curve", 4: "Hold", 5: "Offset", 6: "Band", 7: "Crossover", 8: "Mix", 9: "Output"}
PUMP_RATES = ["1/16", "1/8T", "1/8", "1/8.", "1/4", "1/4.", "1/2", "1 bar"]
PUMP_BEATS = [0.25, 1 / 3, 0.5, 0.75, 1, 1.5, 2, 4]
BANDS = ["All", "Low", "High"]
RATE_DEFAULT = 4 / 7


def pump():
    g = Net()
    g.n("ein", "eingang")
    g.knob("depth", 1, min=0, max=1)
    g.knob("rate", 2, min=0, max=len(PUMP_RATES) - 1)
    g.knob("curve", 3, min=0, max=1)
    g.knob("hold", 4, min=0, max=0.5)
    g.knob("holdpos", 4, min=0, max=1)
    g.knob("offset", 5, min=-0.25, max=0.25)
    g.knob("band", 6, min=0, max=len(BANDS) - 1)
    g.knob("xover", 7, min=80, max=800, log=1)
    g.knob("mix", 8, min=0, max=1)
    g.knob("out", 9, min=-12, max=12)

    g.table("period", PUMP_BEATS, "rate")
    g.n("late", "mul", a="offset", b=-1)
    g.n("clock", "lfo", form=2, takt="period", phase="late")
    g.n("half", "mul", a="clock", b=0.5)
    g.n("u", "add", a="half", b=0.5)
    # rise = max(0, (u - hold) / (1 - hold)); 1 / (1 - hold) from a table over the knob (error below 0.2 %)
    g.table("stretch", [1 / (1 - i / 14) for i in range(8)], "holdpos", morph=True)
    g.n("minus_hold", "mul", a="hold", b=-1)
    g.n("past", "add", a="u", b="minus_hold")
    g.n("raw", "mul", a="past", b="stretch")
    g.n("past_at", "add", a="past", b=0.5)
    g.pick("rise", [g.const("zero", 0), "raw"], "past_at")
    # three shapes: back early (soft), straight, back late (hard)
    g.n("left_neg", "mul", a="rise", b=-1)
    g.n("left", "add", a="left_neg", b=1)
    g.n("left2", "mul", a="left", b="left")
    g.n("left3", "mul", a="left2", b="left")
    g.n("early_neg", "mul", a="left3", b=-1)
    g.n("early", "add", a="early_neg", b=1)
    g.n("rise2", "mul", a="rise", b="rise")
    g.n("late4", "mul", a="rise2", b="rise2")
    g.n("shape", "wahl", n=3, norm=1, modus=1, wahl="curve", e1="early", e2="rise", e3="late4")
    # gain = 1 - Depth * Mix * (1 - shape). The dip is what gets smoothed (3 ms): it starts at 0, so a load does not fade in
    g.n("amount", "mul", a="depth", b="mix")
    g.n("shape_neg", "mul", a="shape", b=-1)
    g.n("missing", "add", a="shape_neg", b=1)
    g.n("dip", "mul", a="amount", b="missing")
    g.n("dip_smooth", "glatt", x="dip", zeit=0.003)
    g.n("dip_neg", "mul", a="dip_smooth", b=-1)
    g.n("gain", "add", a="dip_neg", b=1)
    g.n("out_st", "mul", a="out", b=DB_TO_ST)
    g.n("outgain", "transponiere", hz=g.const("one", 1), st="out_st")

    outs = {}
    for s in ("l", "r"):
        x = f"ein.{s}"
        g.n(f"all{s}", "mul", a=x, b="gain")
        g.n(f"split{s}", "kreuz", x=x, fc1="xover", baender=2)
        g.n(f"lo{s}", "mul", a=f"split{s}.lo", b="gain")
        g.n(f"low{s}", "add", a=f"lo{s}", b=f"split{s}.hi")
        g.n(f"hi{s}", "mul", a=f"split{s}.hi", b="gain")
        g.n(f"high{s}", "add", a=f"split{s}.lo", b=f"hi{s}")
        g.pick(f"sel{s}", [f"all{s}", f"low{s}", f"high{s}"], "band", blend=20)
        outs[s] = g.n(f"o{s}", "mul", a=f"sel{s}", b="outgain")
    g.n("aus", "ausgang", l=outs["l"], r=outs["r"])

    p = panel(PUMP, "Pump", [["pumpsec", "bandsec", "outsec"]], [
        {"id": "pumpsec", "title": "PUMP", "cols": 4, "controls": [
            scaled("depth", "Depth", 1, "percent", 0.75), scaled("curve", "Curve", 3, "percent", 0.5),
            scaled("hold", "Hold", 4, "percent", 0.0), scaled("offset", "Offset", 5, "percent", 0.5),
            wahl_steuerung("rate", "Rate", 2, PUMP_RATES, default=4, span=4),
        ]},
        {"id": "bandsec", "title": "BAND", "cols": 2, "controls": [
            wahl_steuerung("band", "Band", 6, BANDS, default=0, span=2),
            scaled("xover", "Crossover", 7, "hz", 0.4, wirkt={"ist": ["band", [1, 2]]}, wirkt_text="Pick Low or High to split the signal", span=2),
        ]},
        {"id": "outsec", "title": "OUT", "cols": 1, "controls": [
            scaled("mix", "Mix", 8, "percent", 1.0), scaled("output", "Output", 9, "db", 0.5)]},
    ])
    return graph(PUMP, PUMP_NAMES, g.nodes, g.edges), p


# ----------------------------------------------------------------------------------------------- box schemas of the panels (ADR 051)
# {device: {section id: (base schema, {control id: (note, play priority or None, device label)})}}. Label, kind and stage count come from the
# panel control itself, so the two cannot disagree.
def _steps(first):
    return ("pan_steps", {f"s{i}": (f"Step {i} of the pattern: how far it opens the filter, and with Gate how loud it is", None, None)
                          for i in range(first, first + 8)})


BOXES = {
    MOTION: {
        "s1": _steps(1),
        "s2": _steps(9),
        "filter": ("filter", {
            "cutoff": ("Where the filter sits under the pattern; every step opens it from here", 1, "CUTOFF"),
            "reso": ("Emphasis at the cutoff; high values make every step speak, near the top it rings", 2, "RESONANCE"),
            "drive": ("Saturation behind the filter; thicker and rounder, tames resonant peaks", 8, "DRIVE"),
            "type": ("Filter circuit: two ladders, a softer state variable or a band pass", None, None)}),
        "pattern": ("mod_lfo", {
            "depth": ("How far the drawn steps open the filter, in semitones above the cutoff", 3, "DEPTH"),
            "gate": ("The same steps also set the volume; at full, low steps fall silent", 6, "GATE"),
            "glide": ("How softly one step slides into the next; at zero it jumps", 7, "GLIDE"),
            "rate": ("Length of one step: an eighth, a sixteenth or a sixteenth triplet", None, None),
            "length": ("How many steps play before the pattern starts over, from 3 to 16", None, None)}),
        "ride": ("envelope", {
            "ride": ("On starts a long opening at the next bar line; off closes it at once", 4, "RIDE"),
            "rdepth": ("How far the ride has opened the filter when it reaches the top", 5, "RIDE DEPTH"),
            "rreso": ("Resonance the ride adds on its way up", None, None),
            "rbars": ("How many bars the ride takes to reach the top", None, None),
            "rmode": ("Once climbs and stays; Loop starts over; Up/down climbs and falls", None, None)}),
        "outsec": ("output", {
            "mix": ("Balance of dry and filtered sound; at zero the signal is untouched", 9, "MIX"),
            "output": ("Level behind the effect, to match the loudness with the effect off", None, None)}),
    },
    PUMP: {
        "pumpsec": ("dynamics", {
            "depth": ("How far the level dips on every beat of the grid; at zero nothing moves", 1, "DEPTH"),
            "curve": ("Shape of the way back: low returns early and soft, high stays down longer", 3, "CURVE"),
            "hold": ("How long the level stays fully down before it starts to come back", 4, "HOLD"),
            "offset": ("Moves the dip earlier or later than the grid; the middle sits on it", 6, "OFFSET"),
            "rate": ("How often the level dips, from every sixteenth to once a bar", 2, "RATE")}),
        "bandsec": ("filter", {
            "band": ("All pumps the whole signal, Low only below the crossover, High only above", None, None),
            "xover": ("The frequency that splits low from high when Band is Low or High", 7, "CROSSOVER")}),
        "outsec": ("output", {
            "mix": ("Scales the whole dip against the untouched signal; at zero it is dry", 5, "MIX"),
            "output": ("Level behind the effect, to win back what the dips take away", None, None)}),
    },
}


def element(control, note, prio, short):
    """The box schema element of one panel control."""
    e = {"label": control["label"], "kind": "continuous", "note": note}
    labels = control.get("scale", {}).get("labels")
    if control["type"] == "switch":
        e["kind"] = "switch"
    elif control["type"] == "selector":
        e.update(kind="stages", display="select", steps=len(control["options"]))
    elif labels:
        e.update(kind="stages", display="knob", steps=len(labels))
    if prio is not None:
        e.update(role="play", prio=prio, short=short)
    return e


def machine(name, p):
    """Writes `schema` into every section of the panel `p` and returns the machine file of its boxes."""
    schemas, boxes = {}, {}
    for s in p["sections"]:
        base, words = BOXES[name][s["id"]]
        sid = f"{name}.{s['id']}"
        s["schema"] = sid
        schemas[sid] = {"extends": base, "hide": ["*"], "add": {c["id"]: element(c, *words[c["id"]]) for c in s["controls"]}}
        boxes[s["id"]] = {"schema": sid}
    return {"machine": name, "schemas": schemas, "boxes": boxes}


def main():
    def built(name, fn):
        def both():
            g, p = fn()
            schreibe(HIER / "schemas" / f"{name}.json", machine(name, p))
            return g, p
        return both

    main_aus({name: built(name, fn) for name, fn in ((MOTION, motion), (PUMP, pump))})
    print("box schemas written; run: python3 schema_library.py --index")


if __name__ == "__main__":
    main()
