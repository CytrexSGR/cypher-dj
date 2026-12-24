#!/usr/bin/env python3
"""Writes the two factory presets of the Kennlinie device (fx-kennlinie), `kompressor` and `umkehr`, into ui/presets/factory/modular/.
Settings are given in physical units and turned into knob positions with the ranges of the graph in demos/.
Usage:  python3 build_curve_presets.py   then   node ui/presets/tool.ts bauen   (from djk/) to regenerate presets/register.json.
"""
from presets_basis import schreibe_presets

DATUM = "2026-12-04T00:00:00.000Z"


# device -> (art, unterart, [(name, {knob name: physical value}, charakter, genre, einsatz, energie, text)])
P = {
    "fx-kennlinie": ("compressor", "channel", [
        ("Waveshaper / compressor", {"Function": 0.7, "Threshold": -24, "Attack": 10, "Release": 150, "Atten limit": 30, "Gain limit": 12},
         ["tight", "punchy", "clean"], ["house", "techno", "electro"], ["mixdown", "drop"], 2,
         "Function 0.7: 0.3 dB out per dB in above -24 dB (about 3:1), attack 10 ms, release 150 ms; a plain feed-forward compressor."),
        ("Waveshaper / inverse", {"Function": 1.5, "Threshold": -30, "Attack": 1, "Release": 80, "Atten limit": 24, "Gain limit": 12},
         ["aggressive", "punchy", "dirty"], ["techno", "breaks", "idm"], ["breakdown", "transition"], 4,
         "Function 1.5: the louder the input above -30 dB, the quieter the output (up to 24 dB down), attack 1 ms; hits duck and tails swell."),
    ]),
}

FILES = {"Waveshaper / compressor": "kompressor", "Waveshaper / inverse": "umkehr"}   # the file name is the preset id and stays


def main():
    schreibe_presets(P, DATUM, "Set by the knob ranges of the graph (2026-12-04); auditioned by the owner 2026-12-16 (Hoerbank).", dateien=FILES)


if __name__ == "__main__":
    main()
