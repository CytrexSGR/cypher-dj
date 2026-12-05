#!/usr/bin/env python3
"""Writes the three factory presets of the Classic Phaser (fx-phaser-klassik) into ui/presets/factory/modular/.
Settings are given in physical units (selectors as their knob position) and turned into knob positions with the ranges of the graph in demos/.
Usage:  python3 build_phaser_presets.py   then   node ui/presets/tool.ts bauen   (from djk/) to regenerate presets/register.json.
"""
import json
import pathlib

from build_multitap_presets import DATUM, knopf_von

HIER = pathlib.Path(__file__).parent
AUS = HIER.parent.parent / "ui" / "presets" / "factory" / "modular"
GERAET = "fx-phaser-klassik"

# knob names of the graph; selectors are given as their knob position: Source 0 / 0.5 / 1 = Manual / Oscillator / Envelope,
# Sync index / 7 (0 = Free, 6/7 = 2 bars), Mode 0 / 0.5 / 1 = Shallow / Deep / Wide
BASIS = {"Depth": 0.5, "Source": 0.5, "Manual": 0.5, "Rate": 0.5, "Sync": 0.0, "Retrig": 0, "Threshold": -18, "Release": 300,
         "Feedback": 0.4, "Age": 0.25, "Mode": 0.5, "Input": 0, "Output": 0}

# (name, changes to BASIS, charakter, genre, einsatz, energie, text)
P = [
    ("Classic Phaser / slow sweep", {"Sync": 6 / 7, "Feedback": 0.4, "Age": 0.25},
     ["warm", "smooth", "evolving"], ["house", "progressive", "disco"], ["intro", "build"], 2,
     "Oscillator sweep over two bars, Deep (four notches), feedback 40 %, a little Age, depth 50 %; the slow classic swirl on chords."),
    ("Classic Phaser / envelope wah", {"Source": 1.0, "Threshold": -24, "Release": 200, "Feedback": 0.7, "Age": 0.0, "Mode": 0.0},
     ["tight", "bright", "aggressive"], ["electro", "breaks", "tech_house"], ["drop", "mixdown"], 4,
     "Shallow (three notches) opened by the input level: loud hits sweep up, release 200 ms, feedback 70 %; a vocal wah on bass and drums."),
    ("Classic Phaser / wide swirl", {"Rate": 0.3, "Feedback": 0.5, "Age": 0.6, "Mode": 1.0, "Output": -2},
     ["wide", "evolving", "soft"], ["ambient", "trance", "progressive"], ["breakdown", "transition"], 3,
     "Free sweep at 0.3 Hz, Wide (left four notches, right three), feedback 50 %, Age 60 %; the sides drift apart into a broad wash."),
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
            "beschreibung": {"art": "modulation", "unterart": "phaser", "charakter": charakter, "genre": genre, "einsatz": einsatz,
                             "energie": energie, "text": text},
            "tags": [GERAET],
            "notiz": "Set by the knob ranges of the graph, not yet heard (2026-12-05).",
            "angelegt": DATUM, "geaendert": DATUM,
        }
        (AUS / f"{GERAET}-{slug(name)}.preset.json").write_text(json.dumps(d, indent=1, ensure_ascii=False) + "\n")
        print("wrote", name)


if __name__ == "__main__":
    main()
