#!/usr/bin/env python3
"""Writes the three factory presets of the Smooth Shifter (fx-pitch-glatt): `vocal-fifth`, `fat-double` and `falling-echoes`, into ui/presets/factory/modular/.
Settings are given in physical units and turned into knob positions with the ranges of the graph in demos/.
Usage:  python3 build_pitch_glatt_presets.py   then   node ui/presets/tool.ts bauen   (from djk/) to regenerate presets/register.json.
"""
import json

from build_pitch_roh_presets import DATUM
from presets_basis import AUS, HIER, knopf_von

GERAET = "fx-pitch-glatt"
MODI = ["Pitch", "Micro", "Extend", "Delay", "Random", "Flange", "Reverse"]
# the selectors store position i of n as i / (n - 1)
SELEKTOREN = {"Mode": {m: i / 6 for i, m in enumerate(MODI)}, "Algorithm": {"Simple": 0.0, "Smooth": 1.0}, "Repeat": {"Off": 0.0, "On": 1.0}}

# name -> (settings by knob name, character, genre, use, energy, text)
P = {
    "vocal-fifth": (
        {"Pitch": 7, "Mode": "Pitch", "Algorithm": "Smooth", "Delay": 0, "Tap Delay": 0, "Out Delay": 0, "Feedback": 0, "Tap Feedback": 0, "FB Low": 0, "FB High": 0,
         "Tap Level": -60, "Mix": 0.4, "Level": -2, "Input": 0, "Repeat": "Off"},
        ["bright", "wide", "wet"], ["progressive", "house", "trance"], ["breakdown", "drop"], 3,
        "A fifth up with the splice search on, no delay, mix 40 %, level -2 dB; a clean second voice that stacks on a vocal or a lead."),
    "fat-double": (
        {"Pitch": -2, "Mode": "Micro", "Algorithm": "Smooth", "Delay": 0, "Tap Delay": 25, "Out Delay": 0, "Feedback": 0, "Tap Feedback": 0, "FB Low": 0, "FB High": 0,
         "Tap Level": -6, "Mix": 0.5, "Level": -3, "Input": 0, "Repeat": "Off"},
        ["wide", "thin", "subtle"], ["house", "electro", "breaks"], ["mixdown", "intro"], 2,
        "Micro mode at 20 cent down, the tap delay 25 ms at -6 dB, mix 50 %; a fat double that widens a snare or a synth without a chorus wobble."),
    "falling-echoes": (
        {"Pitch": -5, "Mode": "Delay", "Algorithm": "Smooth", "Delay": 150, "Tap Delay": 0, "Out Delay": 0, "Feedback": 0.6, "Tap Feedback": 0, "FB Low": -3, "FB High": -9,
         "Tap Level": -60, "Mix": 0.45, "Level": -2, "Input": 0, "Repeat": "Off"},
        ["dark", "evolving", "wet"], ["deep_house", "ambient", "downtempo"], ["breakdown", "outro"], 3,
        "A fourth down on every pass, 150 ms delay, feedback 60 %, the high shelf 9 dB down; each repeat sinks and darkens like a slowing tape."),
}


def slug(name):
    return name.lower().replace(" ", "-")


def main():
    g = json.load(open(HIER / "demos" / f"{GERAET}.json"))
    reglers = {k["nr"]: k for k in g["knoten"] if k["art"] == "regler"}
    namen = {v: int(k) for k, v in g["regler_namen"].items()}
    for name, (werte, charakter, genre, einsatz, energie, text) in P.items():
        assert len(text) <= 160, (name, len(text))
        assert set(werte) == set(namen), (name, set(werte) ^ set(namen))
        knoepfe = {f"knob{namen[n]}": (SELEKTOREN[n][v] if n in SELEKTOREN else knopf_von(reglers[namen[n]], v)) for n, v in werte.items()}
        d = {
            "schema": 1, "name": f"Smooth Shifter / {name}", "geraet_typ": "instrument", "geraet": "baukasten", "graph": GERAET,
            "werte": dict(sorted(knoepfe.items())),
            "beschreibung": {"art": "delay", "unterart": "simple", "charakter": charakter, "genre": genre, "einsatz": einsatz, "energie": energie, "text": text},
            "tags": [GERAET],
            "notiz": "Set by the knob ranges of the graph (2026-12-05); auditioned by the owner 2026-12-16 (Hoerbank).",
            "angelegt": DATUM, "geaendert": DATUM,
        }
        (AUS / f"{GERAET}-{slug(name)}.preset.json").write_text(json.dumps(d, indent=1, ensure_ascii=False) + "\n")
        print("wrote", GERAET, name)


if __name__ == "__main__":
    main()
