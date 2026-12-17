#!/usr/bin/env python3
"""Writes the three factory presets of the Cypher Reverse Shards device (fx-rueck-pitch) into ui/presets/factory/modular/.
Settings are given in physical units and turned into knob positions with the ranges of the graph in demos/.
Usage:  python3 build_rueck_pitch_presets.py   then   node ui/presets/tool.ts bauen   (from djk/) to regenerate presets/register.json.
"""
from presets_basis import schreibe_presets

DATUM = "2026-12-05T00:00:00.000Z"


def satz(pa, pb, da, db, fa, fb, rev, decay, mix, balance=0.0, oktave=0.0):
    return {"In": 0.0, "Out": 0.0, "Mix": mix, "Balance": balance, "Pitch A": pa, "Pitch B": pb, "Delay A": da, "Delay B": db,
            "Feedback A": fa, "Feedback B": fb, "Reverb Mix": rev, "Decay": decay, "Octave up": oktave}


# device -> (art, unterart, [(name, {knob name: physical value}, charakter, genre, einsatz, energie, text)])
P = {
    "fx-rueck-pitch": ("delay", "multitap", [
        ("Reverse Shards / Fifth Cascade", satz(700, -500, 500, 750, 0.55, 0.4, 0.25, 4, 0.5),
         ["airy", "wet", "evolving"], ["trance", "progressive", "house"], ["build", "breakdown"], 3,
         "Reversed echoes climb a fifth with every repeat on voice A while voice B sinks a fourth; a short reverb joins them, half wet."),
        ("Reverse Shards / Octave Swell", satz(1200, 0, 1200, 1800, 0.4, 0.3, 0.4, 8, 0.45, balance=0.2),
         ["bright", "airy", "smooth"], ["ambient", "downtempo", "trance"], ["intro", "breakdown"], 2,
         "Slow reversed swells an octave up, the same swells at pitch behind them, and a long reverb; Balance leans to the lower voice."),
        ("Reverse Shards / Dark Cave", satz(-1200, -700, 900, 1500, 0.5, 0.45, 0.5, 20, 0.4, balance=-0.2),
         ["dark", "deep", "evolving"], ["ambient", "dubstep", "downtempo"], ["breakdown", "outro"], 2,
         "Every repeat falls, voice A an octave and voice B a fifth per pass, into a 20 s reverb: a descending cave that swallows the beat."),
    ]),
}


def main():
    schreibe_presets(P, DATUM, "Set by the knob ranges of the graph (2026-12-05); auditioned by the owner 2026-12-16 (Hoerbank).")


if __name__ == "__main__":
    main()
