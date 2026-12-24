#!/usr/bin/env python3
"""Writes the two factory presets of the Cypher reverse delay device (fx-rueckwaerts: `kurz` and `kristall`) into ui/presets/factory/modular/.
Settings are given in physical units and turned into knob positions with the ranges of the graph in demos/.
Usage:  python3 build_rueckwaerts_presets.py   then   node ui/presets/tool.ts bauen   (from djk/) to regenerate presets/register.json.
"""
from presets_basis import schreibe_presets

DATUM = "2026-12-04T00:00:00.000Z"


# device -> (art, unterart, [(name, {knob name: physical value}, charakter, genre, einsatz, energie, text)])
P = {
    "fx-rueckwaerts": ("delay", "simple", [
        ("Reverse / short", {"Time": 250.0, "Feedback": 0.2, "Mix": 0.5},
         ["tight", "dark", "wet"], ["techno", "house", "tech_house"], ["build", "breakdown"], 2,
         "Short 250 ms reverse segments, light feedback, half wet; a swelling pre-echo that stays close to the beat."),
        ("Reverse / crystal", {"Time": 1530.0, "Feedback": 0.5, "Mix": 0.6},
         ["airy", "wet", "smooth"], ["ambient", "trance", "downtempo"], ["breakdown", "intro"], 2,
         "Long 1.53 s reversed swells with feedback 0.5, reversed twice they play forward again: a crystal-like cloud."),
    ]),
}

FILES = {"Reverse / crystal": "kristall", "Reverse / short": "kurz"}   # the file name is the preset id and stays


def main():
    schreibe_presets(P, DATUM, "Set by the knob ranges of the graph (2026-12-04); auditioned by the owner 2026-12-16 (Hoerbank).", dateien=FILES)


if __name__ == "__main__":
    main()
