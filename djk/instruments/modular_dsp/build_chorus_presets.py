#!/usr/bin/env python3
"""Writes the three factory presets of the Triple Chorus (fx-chor-drei) into ui/presets/factory/modular/.
Settings are given in physical units (selectors as their knob position) and turned into knob positions with the ranges of the graph in demos/.
Usage:  python3 build_chorus_presets.py   then   node ui/presets/tool.ts bauen   (from djk/) to regenerate presets/register.json.
"""
import json
import pathlib

from build_multitap_presets import DATUM, knopf_von

HIER = pathlib.Path(__file__).parent
AUS = HIER.parent.parent / "ui" / "presets" / "factory" / "modular"
GERAET = "fx-chor-drei"

# knob names of the graph; Mode 0 / 1 = Chorus / Chorale, Source 0 / 1/3 / 2/3 / 1 = General / Synth / Bass / Guitar (knob positions)
BASIS = {"Mix": 0.5, "Rate": 1.0, "Depth L": 0.5, "Depth C": 0.5, "Depth R": 0.5, "Delay": 6.0, "Detune Mix": 0.3, "Detune": 0.8,
         "Env Mix": 0.0, "Env Rate": 0.0, "Tone": 0.0, "Mode": 0, "Swirl": 0.0, "Source": 0}

# (name, changes to BASIS, charakter, genre, einsatz, energie, text)
P = [
    ("Triple Chorus / wide shimmer", {"Rate": 0.8, "Depth L": 0.6, "Depth C": 0.45, "Depth R": 0.6, "Delay": 8.0, "Detune Mix": 0.4, "Detune": 8.0, "Tone": 0.25},
     ["wide", "smooth", "airy"], ["house", "deep_house", "ambient"], ["intro", "breakdown"], 2,
     "Three voices 120 degrees apart at 0.8 Hz, a slow detune pair of 8 cents and the top rolled off a little; a wide, soft widening for pads and keys."),
    ("Triple Chorus / chorale pad", {"Mode": 1, "Rate": 0.5, "Depth L": 0.8, "Depth C": 0.8, "Depth R": 0.8, "Delay": 12.0, "Swirl": 0.35, "Detune Mix": 0.3, "Detune": 6.0},
     ["deep", "evolving", "thick"], ["ambient", "downtempo", "progressive"], ["breakdown", "build"], 3,
     "Chorale mode, 12 ms delay, deep voices and a little Swirl at 0.5 Hz; the voices drift against each other into a thick, moving choir."),
    ("Triple Chorus / envelope bass", {"Source": 2 / 3, "Rate": 2.0, "Depth L": 0.35, "Depth C": 0.35, "Depth R": 0.35, "Mix": 0.4, "Env Mix": 0.6, "Env Rate": 0.3, "Detune Mix": 0.0},
     ["tight", "warm", "thick"], ["techno", "tech_house", "dnb"], ["drop", "mixdown"], 4,
     "Source Bass keeps the lows dry, the input level pushes the chorus up on loud notes and speeds it a little; a wide top on a bass line."),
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
            "beschreibung": {"art": "modulation", "unterart": "chorus", "charakter": charakter, "genre": genre, "einsatz": einsatz,
                             "energie": energie, "text": text},
            "tags": [GERAET],
            "notiz": "Set by the knob ranges of the graph, not yet heard (2026-12-05).",
            "angelegt": DATUM, "geaendert": DATUM,
        }
        (AUS / f"{GERAET}-{slug(name)}.preset.json").write_text(json.dumps(d, indent=1, ensure_ascii=False) + "\n")
        print("wrote", name)


if __name__ == "__main__":
    main()
