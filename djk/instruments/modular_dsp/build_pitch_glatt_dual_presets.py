#!/usr/bin/env python3
"""Writes the three factory presets of the Smooth Shifter Dual (fx-pitch-glatt-dual): `wide-double`, `rising-spiral` and `fifth-split`, into
ui/presets/factory/modular/. Settings are given in physical units and turned into knob positions with the ranges of the graph in demos/.
Usage:  python3 build_pitch_glatt_dual_presets.py   then   node ui/presets/tool.ts bauen   (from djk/) to regenerate presets/register.json.
"""
import json

from build_pitch_glatt_presets import MODI
from build_pitch_roh_presets import DATUM
from presets_basis import AUS, HIER, knopf_von

GERAET = "fx-pitch-glatt-dual"
# the selectors store position i of n as i / (n - 1)
SELEKTOR = {"Mode": {m: i / 6 for i, m in enumerate(MODI)}, "Algorithm": {"Simple": 0.0, "Smooth": 1.0}, "Repeat": {"Off": 0.0, "On": 1.0},
            "Cross": {"Mono": 0.0, "Stereo": 0.5, "Both": 1.0}, "Link": {"Reverse": 0.0, "Off": 0.5, "Link": 1.0}}
EINHEIT = {"Pitch": 0, "Mode": "Pitch", "Algorithm": "Smooth", "Delay": 0, "Tap Delay": 0, "Out Delay": 0, "Feedback": 0, "Tap Feedback": 0, "FB Low": 0,
           "FB High": 0, "Tap Level": -60, "Mix": 0.5, "Level": -3, "Input": 0, "Repeat": "Off"}


def einheiten(a, b):
    """The settings of both units: the defaults of one unit with the changes `a` for unit A and `b` for unit B"""
    s = {}
    for u, ueber in (("A", a), ("B", b)):
        for name, wert in {**EINHEIT, **ueber}.items():
            s[f"{name} {u}"] = wert
    return s


# name -> (settings by knob name, character, genre, use, energy, text)
P = {
    "wide-double": (
        {**einheiten({"Pitch": 0.9, "Mode": "Micro", "Out Delay": 12}, {"Pitch": -0.9, "Mode": "Micro", "Out Delay": 20}), "Cross": "Mono", "Link": "Off", "Width": 1},
        ["wide", "thin", "subtle"], ["house", "electro", "breaks"], ["mixdown", "intro"], 2,
        "Micro mode, A 9 cent up and B 9 cent down, out delays 12 and 20 ms, mix 50 %, full width; a wide double that thins out in mono."),
    "rising-spiral": (
        {**einheiten({"Pitch": 0.84, "Mode": "Delay", "Delay": 62.5, "Feedback": 0.7, "Mix": 0.6}, {"Pitch": 0.84, "Mode": "Delay", "Delay": 50, "Feedback": 0.7, "Mix": 0.6}),
         "Cross": "Both", "Link": "Off", "Width": 1},
        ["wide", "evolving", "metallic"], ["ambient", "idm", "trance"], ["build", "breakdown"], 4,
        "Both units a little above ratio 1.05, feedback 70 % shared by both, delays 62.5 and 50 ms, mix 60 %; every round trip climbs and the sound screws up."),
    "fifth-split": (
        {**einheiten({"Pitch": 7, "Tap Delay": 25, "Tap Level": -9, "Mix": 0.4}, {"Pitch": 0, "Tap Delay": 25, "Tap Level": -9, "Mix": 0.4}), "Cross": "Mono", "Link": "Reverse", "Width": 1},
        ["wide", "bright", "evolving"], ["progressive", "house", "trance"], ["breakdown", "drop"], 3,
        "Link Reverse: A a fifth up, B a fifth down, splice search on, a 25 ms tap at -9 dB, mix 40 %; one move of Pitch A splits the voice in two directions."),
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
        knoepfe = {f"knob{namen[n]}": (SELEKTOR[n.split(" ")[0]][v] if n.split(" ")[0] in SELEKTOR and isinstance(v, str) else knopf_von(reglers[namen[n]], v))
                   for n, v in werte.items()}
        d = {
            "schema": 1, "name": f"Smooth Shifter Dual / {name}", "geraet_typ": "instrument", "geraet": "baukasten", "graph": GERAET,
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
