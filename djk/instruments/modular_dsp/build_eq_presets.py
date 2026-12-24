#!/usr/bin/env python3
"""Writes the eight factory presets of the two equaliser devices `fx-eq4` and `fx-eq-pult` (four each).

    python3 build_eq_presets.py     # writes ../../ui/presets/factory/modular/fx-eq*-*.preset.json

Each preset gives its knobs in physical units (Hz, dB, Q); the file holds the knob positions 0..1, computed with the inverse of the
knob law of the graph (two segments around `mitte`, logarithmic where the graph says so), read from the demo graph itself.
"""
import json
import math
import pathlib

HIER = pathlib.Path(__file__).resolve().parent
ZIEL = HIER.parents[1] / "ui" / "presets" / "factory" / "modular"
NOTIZ = "Set by the knob ranges of the graph (2026-12-02); auditioned by the owner 2026-12-16 (Hoerbank)."


def regler(graph):
    return {k["nr"]: k for k in json.load(open(HIER / "demos" / f"{graph}.json"))["knoten"] if k["art"] == "regler"}


def teil(a, b, v, log):
    """position 0..1 of v on the segment a..b"""
    return math.log(v / a) / math.log(b / a) if log else (v - a) / (b - a)


def position(k, v):
    lo, hi, log, mid = k["min"], k["max"], k.get("log") == 1, k.get("mitte")
    assert min(lo, hi) <= v <= max(lo, hi), (k, v)
    if mid is None:
        return teil(lo, hi, v, log)
    # the law switches at the knob centre; which segment v is on follows from its side of `mitte`
    nach_ende = (v - mid) * (hi - mid) >= 0
    return 0.5 + 0.5 * teil(mid, hi, v, log) if nach_ende else 0.5 * teil(lo, mid, v, log)


# (graph, name, {knob nr: physical value}, charakter, genre, einsatz, energie, unterart, text)
EQ4 = [
    ("Low Cut Clean", {1: 40, 2: -12, 3: 0.5, 5: -3}, 3,
     ["tight", "clean", "transparent"], ["techno", "house", "minimal"], ["mixdown", "intro"], 2, "corrective",
     "Low shelf 40 Hz down 12 dB, 3 dB dip at 400 Hz; clears sub rumble and boxiness before the bass comes in."),
    ("Presence Lift", {1: 100, 2: 0, 4: 400, 5: -2, 7: 3500, 8: 4, 9: 0.9, 10: 9000, 11: 3}, 4,
     ["bright", "airy", "clean"], ["house", "disco", "progressive"], ["build", "drop"], 3, "tonal",
     "Bell 4 dB at 3.5 kHz, high shelf 3 dB above 9 kHz, 2 dB out of the low mids; opens up a dull loop."),
    ("Warm Body", {1: 120, 2: 4, 4: 250, 5: 3, 6: 0.8, 7: 2500, 8: -1, 10: 8000, 11: -4}, 4,
     ["warm", "thick", "soft"], ["deep_house", "downtempo", "disco"], ["breakdown", "mixdown"], 2, "tonal",
     "Low shelf 4 dB at 120 Hz, bell 3 dB at 250 Hz, top shelf 4 dB down; adds fullness and takes the edge off."),
    ("Telephone Narrow", {1: 300, 2: -18, 4: 700, 5: 6, 6: 0.7, 7: 1800, 8: 6, 9: 0.7, 10: 4000, 11: -18}, 4,
     ["thin", "metallic", "dry"], ["breaks", "electro", "idm"], ["breakdown", "transition"], 3, "tonal",
     "Both ends cut 18 dB above 300 Hz and below 4 kHz, mid bells +6 dB; the band-limited breakdown sound."),
]
PULT = [
    ("Low End Trick", {1: 60, 2: 8, 3: -6, 5: 0, 7: 10000, 8: 0}, 5,
     ["deep", "thick", "smooth"], ["techno", "house", "deep_house"], ["mixdown", "drop"], 3, "tonal",
     "60 Hz: 8 dB boost with 6 dB cut; the cut shelf is steeper, so you get a firm bottom with a clean gap above it."),
    ("Silk Top", {1: 60, 2: 0, 3: 0, 4: 12000, 5: 6, 6: 0.5, 7: 10000, 8: 0}, 4,
     ["airy", "bright", "smooth"], ["progressive", "trance", "ambient"], ["mastering", "build"], 2, "tilt",
     "High shelf 6 dB at 12 kHz with broad bandwidth; the open top end without harshness."),
    ("Dark Tilt", {1: 100, 2: 5, 3: 0, 4: 8000, 5: 0, 7: 5000, 8: -10}, 4,
     ["dark", "warm", "soft"], ["deep_house", "downtempo", "dubstep"], ["breakdown", "outro"], 2, "tilt",
     "Low boost 5 dB at 100 Hz, top rolled off 10 dB from 5 kHz; a warm dark tilt for pads and breakdowns."),
    ("Mid Air Boost", {1: 30, 2: 0, 3: 0, 4: 5000, 5: 10, 6: 2.0, 7: 20000, 8: 0}, 5,
     ["bright", "airy", "aggressive"], ["trance", "techno", "electro"], ["drop", "build"], 4, "tonal",
     "Narrow 10 dB bell at 5 kHz (bandwidth knob towards narrow); presence for leads and hats."),
]

AUS = [("fx-eq4", EQ4, "4-Band EQ"), ("fx-eq-pult", PULT, "Desk EQ")]


def knobs(graph, wert):
    reg = regler(graph)
    out = {}
    for nr, k in sorted(reg.items()):
        v = wert.get(nr)
        # a knob the preset does not name sits at the panel default: 0 dB on the gain knobs (range starts at 0), the middle otherwise
        out[f"knob{nr}"] = round(position(k, v), 4) + 0.0 if v is not None else (0.0 if k["min"] == 0 else 0.5)
    return out


def schreibe():
    for graph, liste, titel in AUS:
        for name, wert, _, charakter, genre, einsatz, energie, unterart, text in liste:
            assert len(text) <= 160, (name, len(text))
            datei = ZIEL / f"{graph}-{name.lower().replace(' ', '-')}.preset.json"
            doc = {
                "schema": 1, "name": f"{titel} / {name}", "geraet_typ": "instrument", "geraet": "baukasten", "graph": graph,
                "werte": knobs(graph, wert),
                "beschreibung": {"art": "eq", "unterart": unterart, "charakter": charakter, "genre": genre, "einsatz": einsatz,
                                 "energie": energie, "text": text},
                "tags": [graph], "notiz": NOTIZ,
                "angelegt": "2026-12-02T00:00:00.000Z", "geaendert": "2026-12-02T00:00:00.000Z",
            }
            datei.write_text(json.dumps(doc, indent=1, ensure_ascii=False) + "\n")
            print("wrote", datei.name)


if __name__ == "__main__":
    schreibe()
