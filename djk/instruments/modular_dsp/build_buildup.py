#!/usr/bin/env python3
"""Builds the device `fx-build-up`, one move that builds to a drop: one `buildup` block between the input and the output, with its front
panel and box schema.

The first eight knobs are the hands-on ones: Fire, Bars, Filter, Riser, Roll, Space, Gap, Mix. Knobs 9 and 10 set the curve of the rise and
the colour of the riser. Knobs that choose something are latched (`rastet`): they switch without gliding through the values between. No
knob carries a `vorgabe`: an effect graph keeps the 0.5 fill of an insert stage and the panel pushes the start values when it loads. At the
fill the switch reads off (the block wants more than 0.5), so a graph loaded without its panel fires nothing.

Run after changing the tables:  python3 build_buildup.py   (writes demos/, paneele/ and schemas/, deterministic), then
python3 schema_library.py --index.
"""
from build_modulation import HIER, graph, knob, main_aus, panel, regler, schreibe, wahl_steuerung

NAME = "fx-build-up"
BARS = ["1", "2", "4", "8", "16", "32"]
ROLLS = ["Off", "1/8", "1/16", "1/32"]
GAPS = ["None", "1/4", "1/2", "1 beat", "1 bar"]
NAMES = {1: "Fire", 2: "Bars", 3: "Filter", 4: "Riser", 5: "Roll", 6: "Space", 7: "Gap", 8: "Mix", 9: "Curve", 10: "Tone"}
# start positions: index of a selector, knob position of a knob
BARS_START, ROLL_START, GAP_START = 2, 3, 1
FILTER_START, RISER_START, SPACE_START, MIX_START, CURVE_START, TONE_START = 0.6, 0.5, 0.4, 1.0, 0.5, 0.0
HINT = "Tap: runs to its end. Held a beat into the build, letting go drops on the next beat. Tap again: drop; in the last beat: one more."


def stage(nr, kid, count):
    """A latched knob with `count` positions."""
    return regler(nr, kid, min=0, max=count - 1, rastet=1)


def build():
    nodes = [{"id": "ein", "art": "eingang"},
             regler(1, "fire", min=0, max=1, rastet=1),
             stage(2, "bars", len(BARS)),
             regler(3, "filter", min=0, max=1),
             regler(4, "riser", min=0, max=1),
             stage(5, "roll", len(ROLLS)),
             regler(6, "space", min=0, max=1),
             stage(7, "gap", len(GAPS)),
             regler(8, "mix", min=0, max=1),
             regler(9, "curve", min=0, max=1),
             regler(10, "tone", min=0, max=1),
             {"id": "b", "art": "buildup"}, {"id": "aus", "art": "ausgang"}]
    edges = [{"von": "ein.l", "nach": "b.l"}, {"von": "ein.r", "nach": "b.r"}]
    edges += [{"von": f"{p}.aus", "nach": f"b.{p}"} for p in ("fire", "bars", "filter", "riser", "roll", "space", "gap", "mix", "curve", "tone")]
    edges += [{"von": "b.l", "nach": "aus.l"}, {"von": "b.r", "nach": "aus.r"}]

    front = panel(NAME, "Build Up", [["build", "move", "shape"]], [
        {"id": "build", "title": "BUILD", "cols": 6, "schema": f"{NAME}.build", "controls": [
            {"id": "fire", "type": "switch", "label": "Fire", "bind": {"param": "k1"}, "hold": True, "default": 0, "span": 6, "big": True,
             "run": {"length": "bars"}},
            wahl_steuerung("bars", "Bars", 2, BARS, default=BARS_START, span=6),
            wahl_steuerung("gap", "Gap", 7, GAPS, default=GAP_START, span=6),
            {"id": "hint", "type": "label", "span": 6, "text": HINT},
        ]},
        {"id": "move", "title": "MOVE", "cols": 3, "schema": f"{NAME}.move", "controls": [
            knob("filter", "Filter", 3, "percent", default=FILTER_START),
            knob("riser", "Riser", 4, "percent", default=RISER_START),
            knob("space", "Space", 6, "percent", default=SPACE_START),
            wahl_steuerung("roll", "Roll", 5, ROLLS, default=ROLL_START, span=3),
        ]},
        {"id": "shape", "title": "SHAPE", "cols": 1, "schema": f"{NAME}.shape", "controls": [
            knob("mix", "Mix", 8, "percent", default=MIX_START),
            knob("curve", "Curve", 9, "percent", default=CURVE_START),
            knob("tone", "Tone", 10, "percent", default=TONE_START),
        ]},
    ])
    return graph(NAME, NAMES, nodes, edges), front


# box schema of the panel (ADR 051): {section id: (base schema, {control id: (note, play priority or None, device label)})}
BOXES = {
    "build": ("echo", {
        "fire": ("Starts on the next bar line. Tap: runs to its end. Held a beat into the build, letting go drops on the next beat", 1, "FIRE"),
        "bars": ("Length of the build in bars; it is taken when Fire is pressed", 2, "BARS"),
        "gap": ("Silence or reverb tail just before the drop, at most half the build; fixed once the last bar has begun", 7, "GAP")}),
    "move": ("filter", {
        "filter": ("How high the high-pass climbs, from 300 Hz to 4 kHz; the bass thins out on the way", 3, "FILTER"),
        "riser": ("Level of the rising noise or tone, set under what went in; at the end, where the music is thinned, it is on top", 4, "RISER"),
        "space": ("How much the room grows towards the drop; its tail is what sounds in the gap", 6, "SPACE"),
        "roll": ("The running beat repeats ever faster in the last part, up to this note", 5, "ROLL")}),
    "shape": ("output", {
        "mix": ("Balance of the built sound against the untouched one while a build runs", 8, "MIX"),
        "curve": ("Where the rise happens: low early, high holds back and rushes at the end", 9, "CURVE"),
        "tone": ("Colour of the riser: noise at zero, a climbing tone at full", 10, "TONE")}),
}


def element(control, note, prio, short):
    """The box schema element of one panel control."""
    e = {"label": control["label"], "kind": "continuous", "note": note}
    if control["type"] == "switch":
        e["kind"] = "switch"
    elif control["type"] == "selector":
        e.update(kind="stages", display="select", steps=len(control["options"]))
    e.update(role="play", prio=prio, short=short)
    return e


def machine(front):
    """Writes the box schemas of the panel's sections; label, kind and stage count come from the panel control itself."""
    schemas, boxes = {}, {}
    for s in front["sections"]:
        base, words = BOXES[s["id"]]
        sid = f"{NAME}.{s['id']}"
        schemas[sid] = {"extends": base, "hide": ["*"], "add": {c["id"]: element(c, *words[c["id"]]) for c in s["controls"] if "bind" in c}}
        boxes[s["id"]] = {"schema": sid}
    return {"machine": NAME, "schemas": schemas, "boxes": boxes}


def both():
    g, front = build()
    schreibe(HIER / "schemas" / f"{NAME}.json", machine(front))
    return g, front


def main():
    main_aus({NAME: both})
    print("box schema written; run: python3 schema_library.py --index")


if __name__ == "__main__":
    main()
