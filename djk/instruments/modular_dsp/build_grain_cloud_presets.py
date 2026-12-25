#!/usr/bin/env python3
"""Writes the factory presets of the Grain Cloud device (fx-grain-cloud) into ui/presets/factory/modular/.

Every preset leaves Freeze off: a preset says how the cloud sounds when it is caught, the hand on Freeze says when.
Settings in physical units (ms, s, Hz, grains per second, semitones; 0..1 for the amounts); they become knob positions with the ranges
of the graph in demos/.

Usage:  python3 build_grain_cloud_presets.py   then   node ui/presets/tool.ts bauen   (from djk/).
"""
from build_grain_cloud import PUFFER_S, TONHOEHEN
from presets_basis import schreibe_presets

DATUM = "2026-12-23T00:00:00.000Z"
NOTIZ = "Built 2026-12-23, rendered against drum loops and a chord stab and measured; no person has heard it yet."
TITEL = "Grain Cloud"


def werte(mix, size, density, position, spray_s, pitch, space, tone, fade, smear=0.0, reverse=0.0, stereo=0.7, feedback=0.0):
    return {"Freeze": 0, "Mix": mix, "Grain size": size, "Position": position, "Spray": spray_s / PUFFER_S, "Pitch": TONHOEHEN.index(pitch),
            "Space": space, "Density": density, "Reverse": reverse, "Stereo": stereo, "Feedback": feedback, "Smear": smear, "Tone": tone,
            "Fade": fade}


# (name, values, charakter, genre, einsatz, energie, text up to 160 characters)
RAUM = [
    ("Frozen Chord", werte(0.9, 300, 30, 0.0, 0.2, 0, 0.75, 5500, 2.0, stereo=0.85), ["wide", "smooth", "wet"],
     ["minimal", "techno", "ambient"], ["breakdown"], 2,
     "Hit Freeze on a chord or stab: it stands as a wide, slowly moving pad, and fades over two seconds once released."),
    ("Last Word", werte(1.0, 260, 18, 0.0, 0.08, 0, 0.5, 7000, 1.2, stereo=0.5), ["wet", "soft", "deep"],
     ["tech_house", "house", "breaks"], ["transition", "breakdown"], 2,
     "Freeze on the last syllable of a line and it hangs in the air while you pull the track away; fades in a bar."),
    ("Dark Drone Hold", werte(1.0, 800, 9, 0.05, 0.3, -5, 0.8, 2200, 4.0, reverse=0.4, stereo=0.9), ["dark", "deep", "evolving"],
     ["dnb", "ambient", "dubstep"], ["breakdown", "intro"], 2,
     "Freeze anything: long dim grains a fourth down in a long hall, a drone to put under a drum and bass break."),
]
HALL = [
    ("Shimmer Rise", werte(0.55, 220, 28, 0.1, 0.2, 12, 0.85, 9000, 3.0, smear=0.55, feedback=0.6, stereo=0.9), ["bright", "airy", "evolving"],
     ["trance", "techno", "ambient"], ["build", "breakdown"], 4,
     "The last moments climb in octaves into a hall while the track runs; Freeze holds the climb."),
]
ECHO = [
    ("Octave Down Dub", werte(0.6, 320, 11, 0.05, 0.15, -12, 0.55, 2400, 3.0, smear=0.45, feedback=0.55, stereo=0.6), ["dark", "warm", "wet"],
     ["dub", "techno", "minimal", "downtempo"], ["breakdown", "transition"], 2,
     "A dim shadow an octave below the stab, fed back into itself and the hall; Freeze keeps one shadow."),
    ("Stutter Grain", werte(0.8, 120, 8.8,0.0, 0.0, 0, 0.12, 9000, 0.05, stereo=0.2), ["dry", "tight", "punchy"],
     ["tech_house", "techno", "breaks"], ["transition", "build"], 4,
     "Freeze repeats the hit about nine times a second, free-running, not synced to the tempo; release and the track is back."),
    ("Reverse Smear", werte(0.7, 500, 10, 0.1, 0.3, 0, 0.45, 6000, 1.5, smear=0.55, reverse=1.0, stereo=0.8), ["wide", "evolving", "wet"],
     ["techno", "dnb", "breaks"], ["transition"], 3,
     "Everything that plays is answered backwards, smeared into a swelling wash: a one-knob transition."),
    ("Hypnotic Bed", werte(0.4, 150, 24, 0.1, 0.5, 7, 0.5, 3500, 2.0, smear=0.65, feedback=0.25, stereo=1.0), ["subtle", "wide", "evolving"],
     ["hypnotic", "minimal", "techno", "deep_house"], ["intro", "drop"], 3,
     "A quiet cloud a fifth up behind a running loop, drawn from the last moments: movement without a new part."),
]


def main():
    P = {"fx-grain-cloud": ("reverb", "hall", [(f"{TITEL} / {n}", *r) for n, *r in RAUM])}
    schreibe_presets(P, DATUM, NOTIZ, erste=True)
    schreibe_presets({"fx-grain-cloud": ("reverb", "shimmer", [(f"{TITEL} / {n}", *r) for n, *r in HALL])}, DATUM, NOTIZ, erste=True)
    schreibe_presets({"fx-grain-cloud": ("delay", "dub", [(f"{TITEL} / {n}", *r) for n, *r in ECHO])}, DATUM, NOTIZ, erste=True)


if __name__ == "__main__":
    main()
