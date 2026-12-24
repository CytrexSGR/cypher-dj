#!/usr/bin/env python3
"""Writes the two factory presets of the Cypher FDN device (fx-fdn: `raum` and `schwarz`) into ui/presets/factory/modular/.
Settings are given in physical units and turned into knob positions with the ranges of the graph in demos/.
Usage:  python3 build_fdn_presets.py   then   node ui/presets/tool.ts bauen   (from djk/) to regenerate presets/register.json.
"""
from presets_basis import schreibe_presets

DATUM = "2026-12-04T00:00:00.000Z"


# device -> (art, unterart, [(name, {knob name: physical value}, charakter, genre, einsatz, energie, text)])
P = {
    "fx-fdn": ("reverb", "room", [
        ("FDN / room", {"Mix": 0.3, "Decay": 1.2, "Size": 1.0, "Damp": 6000, "Mod": 0.3, "Predelay": 12},
         ["clean", "tight", "airy"], ["house", "techno", "tech_house"], ["mixdown", "drop"], 2,
         "A small, even room: decay 1.2 s, size 1, damping at 6 kHz, light modulation, 12 ms pre-delay, mix 30 %."),
        ("FDN / black", {"Mix": 0.45, "Decay": 30, "Size": 3.0, "Damp": 2500, "Mod": 0.6, "Predelay": 40},
         ["dark", "deep", "evolving"], ["ambient", "downtempo", "dubstep"], ["breakdown", "intro"], 2,
         "A huge black space: decay 30 s, size 3, damping at 2.5 kHz, strong modulation, 40 ms pre-delay, mix 45 %; the tail never quite ends."),
    ]),
}

FILES = {"FDN / room": "raum", "FDN / black": "schwarz"}   # the file name is the preset id and stays


def main():
    schreibe_presets(P, DATUM, "Set by the knob ranges of the graph (2026-12-04); auditioned by the owner 2026-12-16 (Hoerbank).", dateien=FILES)


if __name__ == "__main__":
    main()
