#!/usr/bin/env python3
"""Writes the five factory presets of the Level Keeper (fx-level-keeper) into ui/presets/factory/modular/.
Settings are given in physical units (dB, 0..1) and turned into knob positions with the ranges of the graph in demos/.
Usage:  python3 build_level_keeper_presets.py   then   node ui/presets/tool.ts bauen   (from djk/) to regenerate presets/register.json.
"""
from functools import partial

from presets_basis import knopf_von, schreibe_presets

DATUM = "2026-12-24T00:00:00.000Z"
NOTIZ = "Set from the measured behaviour of the graph (docs/presets/devices/GERAET-fx-level-keeper.md); not heard by any person yet."


def werte(ziel, bereich, tempo, halten, tiefe, decke, trimm=0.0, mix=1.0):
    return {"Target": ziel, "Range": bereich, "Speed": tempo, "Hold": halten, "Low weight": tiefe, "Ceiling": decke, "Trim": trimm, "Mix": mix}


# (name, values, charakter, genre, einsatz, energie, text)
P = {"fx-level-keeper": ("utility", "gain", [
    # Range and Ceiling like 5.9995 and -0.9996 are what these presets gave before the knobs got their centre values (positions of
    # four decimals on the old linear ranges); they are kept to the digit, so each preset sounds as it did.
    ("Level Keeper / track", werte(-14, 5.9995, 0.45, 0.5, 0.5, -0.9996),
     ["transparent", "clean"], ["techno", "tech_house", "dnb"], ["transition", "mixdown"], 3,
     "One track after the other: up to 6 dB toward -14 at about 1 dB per second, holds in breaks, ceiling -1 dB; the start setting."),
    ("Level Keeper / groove box", werte(-14, 5.9995, 0.7, 0.6, 0.5, -0.9996),
     ["clean", "tight"], ["techno", "schranz", "hard_techno"], ["transition", "build"], 4,
     "For jumping between groove boxes: finds the new level in a few seconds, 6 dB of room, holds when the kick drops out."),
    ("Level Keeper / loop player", werte(-15, 9.0003, 0.8, 0.45, 0.35, -1.5),
     ["clean", "transparent"], ["techno", "house", "breaks"], ["transition", "mixdown"], 3,
     "For loops that come in loud or quiet: quick, 9 dB of room; a loop without a kick after one with a kick is held at the last gain."),
    ("Level Keeper / voice", werte(-18, 12, 0.85, 0.7, 0.0, -3.0),
     ["clean", "soft"], ["techno", "ambient", "downtempo"], ["mixdown", "breakdown"], 2,
     "A voice or a mic toward -18: 12 dB of room, rumble and pops hardly count, pauses between phrases are held, ceiling -3 dB."),
    ("Level Keeper / whole set", werte(-13, 2.9998, 0.1, 0.65, 0.6, -0.3),
     ["transparent", "subtle"], ["techno", "hypnotic", "dnb"], ["mastering", "mixdown"], 3,
     "On the sum for a whole night: at most 3 dB, very slow, so builds and drops keep their shape; ceiling -0.3 dB."),
])}

if __name__ == "__main__":
    # nine decimals: finer than the engine's single precision, so the values above come out again
    schreibe_presets(P, DATUM, NOTIZ, erste=True, knopf=partial(knopf_von, stellen=9))
