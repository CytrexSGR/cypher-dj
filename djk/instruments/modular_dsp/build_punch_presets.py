#!/usr/bin/env python3
"""Writes the six factory presets of Punch (fx-punch) into ui/presets/factory/modular/.
Freq is given in Hz (the low cut and high cut corner), Echo time by name, the other knobs as their position 0..1. All buttons are up:
a preset sets how the buttons will sound, not which one is held.
Usage:  python3 build_punch_presets.py   then   node ui/presets/tool.ts bauen   (from djk/) to regenerate presets/register.json.
"""
from presets_basis import knopf_von, schreibe_presets

from build_punch import HOLDS, NAME, TIMES

DATUM = "2026-12-24T00:00:00.000Z"
NOTIZ = "Set by rendering against the repository drums at 132, 145 and 172 BPM (2026-12-24); no person has heard it yet."


def knopf(regler, wert):
    return knopf_von(regler, wert) if regler["id"] == "freq" else round(float(wert), 4)


def preset(name, unterart, freq, amount, time, feedback, room, charakter, genre, einsatz, energie, text, art="filter"):
    werte = {"Freq": freq, "Amount": amount, "Echo time": TIMES.index(time) / (len(TIMES) - 1), "Feedback": feedback, "Room": room,
             "Mix": 1.0, **{label: 0 for label, _, _ in HOLDS}}
    return art, unterart, (f"Punch / {name}", werte, charakter, genre, einsatz, energie, text)


P = [
    preset("Club Cut", "sweep", 260, 0.3, "1/4", 0.45, 0.4, ["clean", "tight", "punchy"], ["techno", "tech_house", "house"],
           ["transition", "mixdown"], 3, "The mixing set: Low Cut takes the kick and its bass and little else, a quarter note throw, a room of a few seconds."),
    preset("Schranz Smash", "distortion", 2200, 1.0, "1/16", 0.35, 0.2, ["aggressive", "dirty", "thick"],
           ["schranz", "hard_techno", "techno"], ["drop", "build"], 5,
           "All teeth: Smash and Crush at full force, a high ringing comb, a tight sixteenth throw and a short room.", art="saturation"),
    preset("Dub Throw", "dub", 550, 0.35, "3/16", 0.82, 0.65, ["deep", "warm", "wet"], ["dub", "dnb", "techno"],
           ["breakdown", "transition"], 2, "Tap Throw on a snare and it walks away in dotted eighths; a long dark room behind Wash.", art="delay"),
    preset("Acid Ring", "bandpass", 1300, 0.85, "1/8", 0.55, 0.3, ["metallic", "bright", "evolving"], ["acid", "techno", "hypnotic"],
           ["build", "drop"], 4, "For one figure that stays: strong resonance on the cuts and a long ringing comb, to be ridden with Freq while a button is down."),
    preset("Deep Hall", "hall", 420, 0.2, "3/8", 0.68, 1.0, ["deep", "airy", "wide"], ["hypnotic", "ambient", "minimal", "techno"],
           ["breakdown", "intro"], 2, "Wash opens a room of many seconds and Throw answers in dotted quarters: hold one for four bars and let go on the one.",
           art="reverb"),
    preset("Old Radio", "bitcrush", 1600, 0.65, "1/8", 0.4, 0.25, ["thin", "dirty", "mono"], ["tech_house", "house", "breaks"],
           ["intro", "transition"], 3, "Phone and Crush together turn the loop into a small radio; let go and the full record is back.", art="saturation"),
]

if __name__ == "__main__":
    for art, unterart, eintrag in P:
        schreibe_presets({NAME: (art, unterart, [eintrag])}, DATUM, NOTIZ, erste=True, sortiert=True, knopf=knopf)
