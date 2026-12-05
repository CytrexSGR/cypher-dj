#!/usr/bin/env python3
"""Writes the three factory presets of Tremolo FM (fx-tremolo-fm) into ui/presets/factory/modular/.
Settings are given in physical units (selectors as their knob position, index / 8 for the nine shapes) and turned into knob positions with the
ranges of the graph in demos/.
Usage:  python3 build_tremolo_fm_presets.py   then   node ui/presets/tool.ts bauen   (from djk/) to regenerate presets/register.json.
"""
import json
import pathlib

from build_multitap_presets import DATUM, knopf_von

HIER = pathlib.Path(__file__).parent
AUS = HIER.parent.parent / "ui" / "presets" / "factory" / "modular"
GERAET = "fx-tremolo-fm"

# knob names of the graph; shapes as index / 8: Sine 0, Triangle 1, Peak 2, Random 3, Ramp 4, Square 5, S&H 6, Envelope 7, ADSR 8
BASIS = {"Mix": 0.9, "Depth": 0.75, "Speed": 2.0, "Shape": 0.0, "Feedback": 0.285, "Spread": 6.0, "Mod Depth Amount": 0.46,
         "Mod Speed Amount": 0.64, "Mod Rate": 1.0, "Mod Source": 1 / 8, "Slow": 0, "Brake": 0}

# (name, changes to BASIS, charakter, genre, einsatz, energie, text)
P = [
    ("Tremolo FM / pad drift", {"Speed": 0.6, "Depth": 0.55, "Mod Depth Amount": 0.3, "Mod Speed Amount": 0.5, "Mod Rate": 0.5, "Feedback": 0.4,
                                "Spread": 12.0, "Mix": 0.8},
     ["warm", "evolving", "soft"], ["ambient", "downtempo", "progressive"], ["intro", "breakdown"], 2,
     "Sine tremolo at 0.6 Hz, 55 % deep, a slow triangle that wanders its depth and speed, a 40 % feedback cloud detuned 12 cents; a drifting pad swell."),
    ("Tremolo FM / guitar throb", {"Speed": 5.0, "Depth": 0.8, "Shape": 1 / 8, "Mod Source": 3 / 8, "Mod Depth Amount": 0.25, "Mod Speed Amount": 0.4,
                                   "Mod Rate": 0.25, "Feedback": 0.25, "Spread": 5.0, "Mix": 0.85},
     ["warm", "wide", "punchy"], ["garage", "disco", "downtempo"], ["mixdown", "build"], 3,
     "Triangle tremolo near 5 Hz, 80 % deep; a random second source pushes its rate and depth around every four cycles, with a short detuned tail."),
    ("Tremolo FM / stutter gate", {"Speed": 8.0, "Depth": 0.9, "Shape": 5 / 8, "Mod Source": 4 / 8, "Mod Depth Amount": 0.2, "Mod Speed Amount": 0.35,
                                   "Mod Rate": 0.25, "Feedback": 0.0, "Spread": 0.0, "Mix": 1.0},
     ["tight", "aggressive", "punchy"], ["techno", "electro", "dubstep"], ["drop", "transition"], 5,
     "Square gate at 8 Hz, 90 % deep; a 2 Hz rising ramp lifts its rate by up to 0.7 octave, then drops it back; no feedback, no detune."),
]


def slug(name):
    return name.split(" / ")[1].lower().replace(" ", "-")


def main():
    g = json.load(open(HIER / "demos" / f"{GERAET}.json"))
    reglers = {k["nr"]: k for k in g["knoten"] if k["art"] == "regler"}
    namen = {v: int(k) for k, v in g["regler_namen"].items()}
    for name, aender, charakter, genre, einsatz, energie, text in P:
        assert len(text) <= 160, (name, len(text))
        werte = {**BASIS, **aender}
        assert set(werte) == set(namen), (name, werte)
        d = {
            "schema": 1, "name": name, "geraet_typ": "instrument", "geraet": "baukasten", "graph": GERAET,
            "werte": {f"knob{namen[n]}": knopf_von(reglers[namen[n]], v) for n, v in werte.items()},
            "beschreibung": {"art": "modulation", "unterart": "tremolo", "charakter": charakter, "genre": genre, "einsatz": einsatz,
                             "energie": energie, "text": text},
            "tags": [GERAET],
            "notiz": "Set by the knob ranges of the graph, not yet heard (2026-12-05).",
            "angelegt": DATUM, "geaendert": DATUM,
        }
        (AUS / f"{GERAET}-{slug(name)}.preset.json").write_text(json.dumps(d, indent=1, ensure_ascii=False) + "\n")
        print("wrote", name)


if __name__ == "__main__":
    main()
