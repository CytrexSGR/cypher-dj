#!/usr/bin/env python3
"""Writes the two factory presets of the MultiTap device (fx-multitap), `rollen` and `band`, into ui/presets/factory/modular/.
Settings are given in physical units and turned into knob positions with the ranges of the graph in demos/.
Usage:  python3 build_multitap_presets.py   then   node ui/presets/tool.ts bauen   (from djk/) to regenerate presets/register.json.
"""
from presets_basis import schreibe_presets

DATUM = "2026-12-04T00:00:00.000Z"


# device -> (art, unterart, [(name, {knob name: physical value}, charakter, genre, einsatz, energie, text)])
P = {
    "fx-multitap": ("delay", "simple", [
        ("MultiTap / roll", {"Taps": 16, "Length": 800, "Spread": 0, "Taper": 0.8, "Feedback": 0.25, "Mix": 0.5},
         ["wide", "wet", "evolving"], ["techno", "progressive", "ambient"], ["build", "transition"], 3,
         "16 even taps over 800 ms, swelling toward the end (taper +0.8), feedback 25 %, mix 50 %; a roll that gathers up to the last tap."),
        ("MultiTap / band", {"Taps": 8, "Length": 600, "Spread": 0, "Taper": 0, "Feedback": 0.2, "Mix": 0.4},
         ["tight", "clean", "wide"], ["house", "electro", "breaks"], ["mixdown", "drop"], 2,
         "8 even taps over 600 ms alternating left and right at full width, equal levels, feedback 20 %, mix 40 %; a straight band delay."),
    ]),
}

FILES = {"MultiTap / roll": "rollen"}   # the file name is the preset id and stays


def main():
    schreibe_presets(P, DATUM, "Set by the knob ranges of the graph (2026-12-04); auditioned by the owner 2026-12-16 (Hoerbank).", dateien=FILES)


if __name__ == "__main__":
    main()
