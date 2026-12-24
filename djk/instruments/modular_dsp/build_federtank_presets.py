#!/usr/bin/env python3
"""Writes the two factory presets of the Federtank device (fx-federtank), `surf` and `kurz`, into ui/presets/factory/modular/.
Settings are given in physical units and turned into knob positions with the ranges of the graph in demos/.
Usage:  python3 build_federtank_presets.py   then   node ui/presets/tool.ts bauen   (from djk/) to regenerate presets/register.json.
"""
from presets_basis import schreibe_presets

DATUM = "2026-12-04T00:00:00.000Z"


# device -> (art, unterart, [(name, {knob name: physical value}, charakter, genre, einsatz, energie, text)])
P = {
    "fx-federtank": ("reverb", "spring", [
        ("Spring tank / surf", {"Mix": 0.4, "Decay": 3.0, "Tension": 0.5, "Springs": 3, "Damp": 6000},
         ["wet", "wide", "metallic"], ["downtempo", "breaks", "ambient"], ["breakdown", "transition"], 3,
         "Three springs, Decay 3 s, medium tension, Damp 6 kHz, mix 40 %; a long dripping tank with a wide, chirping splash."),
        ("Spring tank / short", {"Mix": 0.25, "Decay": 0.8, "Tension": 0.5, "Springs": 1, "Damp": 4000},
         ["tight", "metallic", "subtle"], ["downtempo", "breaks", "electro"], ["mixdown", "drop"], 2,
         "One spring, Decay 0.8 s, Damp 4 kHz, mix 25 %; a short, tight boing that sits close behind the dry signal."),
    ]),
}

FILES = {"Spring tank / short": "kurz"}   # the file name is the preset id and stays


def main():
    schreibe_presets(P, DATUM, "Set by the knob ranges of the graph (2026-12-04); auditioned by the owner 2026-12-16 (Hoerbank).", dateien=FILES)


if __name__ == "__main__":
    main()
