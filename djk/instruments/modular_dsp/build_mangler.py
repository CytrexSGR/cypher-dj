#!/usr/bin/env python3
"""Builds the Mangler device `fx-mangler`, the beat mangler: one `mangler` block between the input and the output, with its front panel.

The first eight knobs are the hands-on ones: Action, Size, Pitch, Decay, Chance, Filter, Mix, Pattern. Knobs 9 and 10 set the repeat speed-up
and the length of the step lane, 11..16 are the held controls (momentary: the action runs while the knob stands at 1), 17..32 are the sixteen
steps of the own lane. Knobs that choose something are latched (`rastet`): they switch without gliding through the values between.

Run after changing the tables:  python3 build_mangler.py   (writes demos/ and paneele/, deterministic).
"""
from build_modulation import graph, knob, main_aus, panel, regler, wahl_steuerung

NAME = "fx-mangler"
ACTIONS = ["THRU", "HALF", "REPEAT", "REVERSE", "STOP", "START", "GATE"]
STEP_LABELS = ["-", "HALF", "RPT", "REV", "STOP", "UP", "GATE"]
PATTERNS = ["OFF", "HALF", "ROLL", "REVERSE", "STOP", "CHOPS", "BROKEN", "STEPS"]
# one name per Size position, the note length of repeat and gate; the bars half time, reverse and tape take there stand in the help line
SIZES = ["1/64", "1/32", "1/16", "1/8", "1/4"]
LANES = ["1 bar", "2 bar", "4 bar", "8 bar"]
HOLDS = [("hhalf", "Half", "hold_half"), ("hrepeat", "Repeat", "hold_repeat"), ("hreverse", "Reverse", "hold_reverse"),
         ("hstop", "Stop", "hold_stop"), ("hstart", "Start", "hold_start"), ("hgate", "Gate", "hold_gate")]
NAMEN = {1: "Action", 2: "Size", 3: "Pitch", 4: "Decay", 5: "Chance", 6: "Filter", 7: "Mix", 8: "Pattern", 9: "Speed Up", 10: "Lane",
         **{11 + i: f"Hold {h[1]}" for i, h in enumerate(HOLDS)}, **{17 + i: f"Step {i + 1}" for i in range(16)}}


def schalter(nr, kid, **w):
    """A latched regler: the value jumps, it does not glide."""
    return regler(nr, kid, rastet=1, **w)


def stufen(cid, label, k, labels, default=0.0):
    return knob(cid, label, k, "raw", default=default, steps=len(labels), scale={"labels": labels}, einheitlos=True)


def baue():
    # no `vorgabe` on the knobs: an effect graph keeps the 0.5 fill, the panel carries the start positions and pushes them on load
    kn = [{"id": "ein", "art": "eingang"},
          schalter(1, "action", min=0, max=6),
          schalter(2, "size", min=0, max=1),
          regler(3, "pitch", min=-12, max=12),
          regler(4, "decay", min=0, max=1),
          regler(5, "chance", min=0, max=1),
          regler(6, "filter", min=0, max=1),
          regler(7, "mix", min=0, max=1),
          schalter(8, "pattern", min=0, max=7),
          regler(9, "speed", min=0, max=1),
          schalter(10, "lane", min=0, max=3)]
    ports = ["action", "size", "pitch", "decay", "chance", "filter", "mix", "pattern", "speed", "lane"]
    for i, (_, _, port) in enumerate(HOLDS):
        kn.append(schalter(11 + i, port, min=0, max=1))
        ports.append(port)
    for i in range(16):
        kn.append(schalter(17 + i, f"s{i + 1}", min=0, max=6))
        ports.append(f"s{i + 1}")
    kn += [{"id": "m", "art": "mangler", "saat": 1}, {"id": "aus", "art": "ausgang"}]
    kt = [{"von": "ein.l", "nach": "m.l"}, {"von": "ein.r", "nach": "m.r"}]
    kt += [{"von": f"{p}.aus", "nach": f"m.{p}"} for p in ports]
    kt += [{"von": "m.l", "nach": "aus.l"}, {"von": "m.r", "nach": "aus.r"}]

    p = panel(NAME, "Mangler", [["main"], ["hold"], ["lanesec"]], [
        {"id": "main", "title": "MANGLE", "cols": 6, "schema": "fx-mangler.main", "controls": [
            wahl_steuerung("action", "Action", 1, ACTIONS, default=0, span=6),
            knob("size", "Size", 2, "raw", steps=len(SIZES), scale={"labels": SIZES}, einheitlos=True),
            knob("pitch", "Pitch", 3, "raw", unit="st"),
            knob("decay", "Decay", 4, "percent", default=0.0),
            knob("chance", "Chance", 5, "percent", default=1.0),
            knob("filter", "Filter", 6, "percent"),
            knob("mix", "Mix", 7, "percent", default=1.0),
            wahl_steuerung("pattern", "Pattern", 8, PATTERNS, default=0, span=6),
            knob("speed", "Speed up", 9, "percent", default=0.0),
            stufen("lane", "Lane", 10, LANES)]},
        {"id": "hold", "title": "HOLD", "cols": 6, "schema": "fx-mangler.hold", "controls": [
            {"id": cid, "type": "switch", "label": label, "bind": {"param": f"k{11 + i}"}, "hold": True, "default": 0}
            for i, (cid, label, _) in enumerate(HOLDS)]},
        # drawn as a click matrix (panel_steps.js): it plays with Pattern at STEPS, one step lasts a sixteenth to two beats by the Lane knob
        {"id": "lanesec", "title": "STEPS", "cols": 8, "schema": "fx-mangler.lanesec",
         "stepgrid": {"play": {"of": "pattern", "at": PATTERNS.index("STEPS")}, "rate": {"of": "lane", "beats": [0.25, 0.5, 1, 2]}},
         "controls": [stufen(f"s{i + 1}", str(i + 1), 17 + i, STEP_LABELS) for i in range(16)]},
    ])
    return graph(NAME, NAMEN, kn, kt), p


def main():
    main_aus({NAME: baue})


if __name__ == "__main__":
    main()
