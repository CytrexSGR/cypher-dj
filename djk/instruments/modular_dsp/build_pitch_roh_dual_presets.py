#!/usr/bin/env python3
"""Writes the three factory presets of the Raw Shifter Dual (fx-pitch-roh-dual): `lush-double`, `climbing-spiral` and `diverging-echoes`, into
ui/presets/factory/modular/. Settings are given in physical units and turned into knob positions with the ranges of the graph in demos/.
Usage:  python3 build_pitch_roh_dual_presets.py   then   node ui/presets/tool.ts bauen   (from djk/) to regenerate presets/register.json.
"""
import json

from build_pitch_roh_presets import DATUM
from presets_basis import AUS, HIER, knopf_von

GERAET = "fx-pitch-roh-dual"
# the Cross and Link selectors store position i of 3 as i / 2
CROSS = {"Mono": 0.0, "Stereo": 0.5, "Both": 1.0}
LINK = {"Reverse": 0.0, "Off": 0.5, "Link": 1.0}
SELEKTOREN = {"Cross": CROSS, "Link": LINK}

# name -> (settings by knob name, character, genre, use, energy, text)
P = {
    "lush-double": (
        {"Input A": 0, "Pitch A": 0.08, "Feedback A": 0, "Delay A": 15, "Sweep A": 0, "Input B": 0, "Pitch B": -0.08, "Feedback B": 0, "Delay B": 22.5,
         "Sweep B": 0, "Width": 1, "Mix": 0.5, "Cross": "Mono", "Link": "Off"},
        ["wide", "thin", "subtle"], ["house", "electro", "breaks"], ["mixdown", "intro"], 2,
        "A 8 cent up, B 8 cent down, delays 15 and 22.5 ms, no feedback, full width, mix 50 %; a wide double without chorus wobble that thins out in mono."),
    "climbing-spiral": (
        {"Input A": 0, "Pitch A": 0.84, "Feedback A": 0.7, "Delay A": 60, "Sweep A": 10, "Input B": 0, "Pitch B": 0.84, "Feedback B": 0.7, "Delay B": 52.5,
         "Sweep B": 10, "Width": 1, "Mix": 0.6, "Cross": "Both", "Link": "Off"},
        ["wide", "evolving", "metallic"], ["ambient", "idm", "trance"], ["build", "breakdown"], 4,
        "Both units a little above ratio 1.05, feedback 70 % crossed both ways, 60 and 52.5 ms, mix 60 %; every round trip climbs and the sound screws itself up."),
    "diverging-echoes": (
        {"Input A": 0, "Pitch A": 0.9, "Feedback A": 0.6, "Delay A": 45, "Sweep A": 0, "Input B": 0, "Pitch B": 0, "Feedback B": 0.6, "Delay B": 45,
         "Sweep B": 0, "Width": 1, "Mix": 0.5, "Cross": "Stereo", "Link": "Reverse"},
        ["wide", "evolving", "dirty"], ["techno", "electro", "idm"], ["build", "transition"], 3,
        "Link Reverse: A +0.9 st, B the mirror; Cross Stereo at 60 % feedback, 45 ms; the repeats run apart, one side up and the other down."),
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
            "schema": 1, "name": f"Raw Shifter Dual / {name}", "geraet_typ": "instrument", "geraet": "baukasten", "graph": GERAET,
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
