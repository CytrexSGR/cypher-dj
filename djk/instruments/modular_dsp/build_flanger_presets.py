#!/usr/bin/env python3
"""Writes the three factory presets of the Classic Flanger (fx-flanger-klassik) into ui/presets/factory/modular/.
Settings are given in physical units (selectors as their knob position) and turned into knob positions with the ranges of the graph in demos/.
Usage:  python3 build_flanger_presets.py   then   node ui/presets/tool.ts bauen   (from djk/) to regenerate presets/register.json.
"""
import json
import pathlib

from build_multitap_presets import DATUM, knopf_von

HIER = pathlib.Path(__file__).parent
AUS = HIER.parent.parent / "ui" / "presets" / "factory" / "modular"
GERAET = "fx-flanger-klassik"

# knob names of the graph; selectors are given as their knob position: Division index / 7 (0 = 1/8, 2 = 1/2, 4 = 2 bars, 7 = 16 bars),
# Mode 0 / 0.5 / 1 = Shallow / Deep / Wide; Sync, Feedback Inv, Retrig, Envelope and Oscillator are switches (0 or 1)
BASIS = {"Depth": 1.0, "Manual": 0.5, "Rate": 0.5, "Sync": 0, "Division": 2 / 7, "Feedback": 0.3, "Feedback Inv": 0,
         "Threshold": -18, "Release": 300, "Bounce": 0.0, "Low Cut": 20, "Input": 0, "Output": 0, "Mode": 0.0, "Retrig": 0,
         "Envelope": 0, "Oscillator": 1}

# (name, changes to BASIS, charakter, genre, einsatz, energie, text)
P = [
    ("Classic Flanger / jet sweep", {"Sync": 1, "Division": 4 / 7, "Manual": 0.4, "Feedback": 0.7, "Bounce": 0.4},
     ["metallic", "evolving", "wet"], ["techno", "trance", "acid"], ["build", "transition"], 4,
     "Two bars per sweep, Shallow, feedback 70 %, a little Bounce at the turning points; a long jet rise and fall over a phrase."),
    ("Classic Flanger / negative hollow", {"Depth": -0.8, "Rate": 0.3, "Manual": 0.45, "Feedback": 0.6, "Feedback Inv": 1, "Mode": 1.0, "Output": -1},
     ["thin", "wide", "evolving"], ["ambient", "house", "progressive"], ["breakdown", "intro"], 2,
     "Depth -80 %, inverted feedback, Wide, free sweep at 0.3 Hz; the notches turn into a hollow, vowel like drift across both sides."),
    ("Classic Flanger / envelope pump", {"Oscillator": 0, "Envelope": 1, "Manual": 0.3, "Threshold": -24, "Release": 250, "Feedback": 0.6, "Mode": 0.5},
     ["tight", "aggressive", "bright"], ["electro", "breaks", "tech_house"], ["drop", "mixdown"], 4,
     "Oscillator off, Deep, the input level pulls the delay short: loud hits rise, release 250 ms, feedback 60 %; a pumping comb on drums."),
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
            "beschreibung": {"art": "modulation", "unterart": "flanger", "charakter": charakter, "genre": genre, "einsatz": einsatz,
                             "energie": energie, "text": text},
            "tags": [GERAET],
            "notiz": "Set by the knob ranges of the graph, not yet heard (2026-12-05).",
            "angelegt": DATUM, "geaendert": DATUM,
        }
        (AUS / f"{GERAET}-{slug(name)}.preset.json").write_text(json.dumps(d, indent=1, ensure_ascii=False) + "\n")
        print("wrote", name)


if __name__ == "__main__":
    main()
