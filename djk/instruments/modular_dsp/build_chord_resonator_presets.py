#!/usr/bin/env python3
"""Writes the factory presets of the Chord Resonator device (fx-chord-resonator) into ui/presets/factory/modular/.

Settings in physical units (note names, chord names, seconds, Hz; 0..1 for the amounts); they become knob positions with the ranges of
the graph in demos/. Root and Chord are what a player changes first, so each preset names a key that suits its use.

Usage:  python3 build_chord_resonator_presets.py   then   node ui/presets/tool.ts bauen   (from djk/).
"""
from build_chord_resonator import CHORDS, INVERSIONS, OCTAVES, ROOTS, SPREADS
from presets_basis import schreibe_presets

DATUM = "2026-12-23T00:00:00.000Z"
NOTIZ = "Built 2026-12-23, rendered against drum loops at 132, 145 and 170 BPM and measured; no person has heard it yet."
TITEL = "Chord Resonator"

AKKORDE = [c[0] for c in CHORDS]
SPREIZEN = [s[0] for s in SPREADS]


def werte(root, chord, octave, decay, mix, bright, spread="Open", inversion="Root", inharm=0.0, move=0.3, excite=250, duck=0.2):
    return {"Root": ROOTS.index(root), "Chord": AKKORDE.index(chord), "Octave": OCTAVES.index(octave), "Decay": decay, "Mix": mix,
            "Brightness": bright, "Spread": SPREIZEN.index(spread), "Inversion": INVERSIONS.index(inversion), "Inharmonic": inharm,
            "Movement": move, "Excite HP": excite, "Duck": duck}


# (name, values, charakter, genre, einsatz, energie, text up to 160 characters)
BAND = [
    ("Hypnotic Minor", werte("A", "Min7", "Mid", 1.2, 0.55, 0.35, move=0.45, duck=0.3), ["wide", "evolving", "smooth"],
     ["hypnotic", "minimal", "techno", "deep_house"], ["build", "drop"], 3,
     "A shaker or hat loop starts to sing A minor seven and keeps breathing: the hypnotic layer without a synth."),
    ("Dub Chord Room", werte("F", "Min9", "Mid", 2.6, 0.55, 0.3, spread="Open", move=0.5, excite=180, duck=0.45), ["dark", "warm", "deep"],
     ["dub", "techno", "minimal", "downtempo"], ["breakdown", "intro"], 2,
     "A dark F minor ninth under a rim or stab, ducked by every hit, so it swells in the gaps as a dub chord would."),
    ("Tech House Tops", werte("G", "Sus4", "High", 0.3, 0.3, 0.3,spread="Tight", move=0.2, excite=1800, duck=0.0), ["bright", "tight", "clean"],
     ["tech_house", "house", "techno"], ["drop", "build"], 4,
     "Short high G sus4 ringing on hats only: rolling tops get a note without getting longer or muddier."),
    ("Minimal Pluck", werte("D", "Fifths", "Mid", 0.18, 0.26, 0.3, move=0.1, excite=200, duck=0.0), ["dry", "tight", "subtle"],
     ["minimal", "techno", "tech_house"], ["drop", "intro"], 3,
     "Every click and rim answers as a short plucked fifth: a melody appears from the percussion you already play."),
    ("Jungle Air", werte("D", "Min9", "High", 5.0, 0.3, 0.33, spread="Wide", move=0.8, excite=500, duck=0.7), ["airy", "wide", "evolving"],
     ["jungle", "dnb", "breaks", "ambient"], ["breakdown", "intro"], 2,
     "A long, high minor ninth that floats over a break and gets out of the way of every drum hit."),
    ("Phrygian Tension", werte("E", "Phrygian", "Mid", 1.6, 0.55, 0.6, spread="Tight", inharm=0.2, move=0.35, excite=300, duck=0.25),
     ["dark", "aggressive", "thick"], ["techno", "acid", "hardstyle"], ["build"], 4,
     "The half step above the root rings against it: run it into a build and turn Decay up."),
    ("Metal Bells", werte("C", "Fifths", "Mid", 1.4, 0.5, 0.6, inharm=1.0, move=0.35, excite=400, duck=0.1), ["metallic", "bright", "wide"],
     ["techno", "minimal", "idm"], ["build", "transition"], 3,
     "Inharmonic all the way: hits turn into struck metal and bells in C, for industrial breaks."),
    ("Low Drone", werte("A", "Octaves", "Low", 6.0, 0.4, 0.25, spread="Tight", move=0.6, excite=90, duck=0.65), ["deep", "dark", "wet"],
     ["techno", "dnb", "ambient"], ["intro", "breakdown"], 2,
     "Kick and bass feed an A drone over three octaves that ducks on every hit and fills the space between."),
]


def main():
    P = {"fx-chord-resonator": ("filter", "bandpass", [(f"{TITEL} / {n}", *r) for n, *r in BAND])}
    schreibe_presets(P, DATUM, NOTIZ, erste=True)


if __name__ == "__main__":
    main()
