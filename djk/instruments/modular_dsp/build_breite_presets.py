#!/usr/bin/env python3
"""Writes the two factory presets of the Cypher stereo width device (fx-breite: `mono` and `weit`) into ui/presets/factory/modular/.
Settings are given in physical units and turned into knob positions with the ranges of the graph in demos/.
Usage:  python3 build_breite_presets.py   then   node ui/presets/tool.ts bauen   (from djk/) to regenerate presets/register.json.
"""
from presets_basis import schreibe_presets

DATUM = "2026-12-04T00:00:00.000Z"


# device -> (art, unterart, [(name, {knob name: physical value}, charakter, genre, einsatz, energie, text)])
P = {
    "fx-breite": ("utility", "stereo", [
        ("Width / mono", {"Pan": 0.0, "Width": 0.0},
         ["mono", "tight", "clean"], ["house", "techno", "tech_house"], ["mixdown", "intro"], 1,
         "Width 0 folds the stereo image to mono (L = R = mid), pan centred; a mono-compatibility check or a solid centre."),
        ("Width / wide", {"Pan": 0.0, "Width": 1.6},
         ["wide", "airy", "smooth"], ["trance", "house", "ambient"], ["breakdown", "mixdown"], 2,
         "Width 1.6 widens the side signal by 60 %, pan centred; opens a stereo pad or loop without touching the centre."),
    ]),
}

FILES = {"Width / wide": "weit"}   # the file name is the preset id and stays


def main():
    schreibe_presets(P, DATUM, "Set by the knob ranges of the graph (2026-12-04); auditioned by the owner 2026-12-16 (Hoerbank).", dateien=FILES)


if __name__ == "__main__":
    main()
