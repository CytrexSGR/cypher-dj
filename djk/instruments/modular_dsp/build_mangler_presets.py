#!/usr/bin/env python3
"""Writes the ten factory presets of the Mangler (fx-mangler) into ui/presets/factory/modular/.
Settings are given in the units of the graph knobs; the action, pattern, lane and step knobs as the names below.
Usage:  python3 build_mangler_presets.py   then   node ui/presets/tool.ts bauen   (from djk/) to regenerate presets/register.json.
"""
from presets_basis import schreibe_presets

GERAET = "fx-mangler"
DATUM = "2026-12-23T00:00:00.000Z"
NOTIZ = "Set by rendering against the repository drums at 132, 145 and 170 BPM (2026-12-23); no person has heard it yet."

THRU, HALF, REPEAT, REVERSE, STOP, START, GATE = range(7)
OFF, P_HALF, P_ROLL, P_REVERSE, P_STOP, CHOPS, BROKEN, STEPS = range(8)
# Size positions: repeat and gate note / bars of half time, reverse and tape
S64, S32, S16, S8, S4 = 0.0, 0.25, 0.5, 0.75, 1.0
BAR1, BAR2, BAR4, BAR8 = range(4)

BASIS = {"Action": THRU, "Size": S16, "Pitch": 0, "Decay": 0.0, "Chance": 1.0, "Filter": 0.5, "Mix": 1.0, "Pattern": OFF, "Speed Up": 0.0,
         "Lane": BAR1, "Hold Half": 0, "Hold Repeat": 0, "Hold Reverse": 0, "Hold Stop": 0, "Hold Start": 0, "Hold Gate": 0,
         **{f"Step {i}": THRU for i in range(1, 17)}}


def werte(aender, schritte=None):
    """BASIS with the changes and the own lane: {action: [steps 1..16]}."""
    w = {**BASIS, **aender}
    for act, liste in (schritte or {}).items():
        for i in liste:
            w[f"Step {i}"] = act
    return w


def preset(name, unterart, aender, charakter, genre, einsatz, energie, text, schritte=None, art="delay"):
    return art, unterart, (f"Mangler / {name}", werte(aender, schritte), charakter, genre, einsatz, energie, text)


P = [
    preset("Half Time Drop", "tape", {"Action": HALF, "Size": S8, "Decay": 0.15, "Filter": 0.47}, ["deep", "thick", "dark"], ["dnb", "breaks"],
           ["drop"], 4, "The beat falls to half time, one bar at a time, each bar keeping its own downbeat; put it on the break at the drop, take it off to fly again."),
    preset("Snare Rush", "multitap", {"Pattern": STEPS, "Lane": BAR4, "Pitch": 1, "Speed Up": 1.0}, ["punchy", "tight", "bright"], ["dnb", "techno", "jungle"],
           ["build", "transition"], 5, "Beat four of every fourth bar runs away as a snare rush, sixteenths into thirty-seconds, rising; hold Repeat for more.",
           schritte={REPEAT: [16]}),
    preset("Jungle Chops", "multitap", {"Pattern": CHOPS, "Size": S16, "Chance": 0.85}, ["punchy", "evolving", "dirty"], ["jungle", "dnb", "breaks"],
           ["drop", "build"], 4, "Repeats and backward bites on the off sixteenths of each bar, not every time: a break that chops itself."),
    preset("Dub Stop", "dub", {"Pattern": P_STOP, "Lane": BAR4, "Size": S8, "Filter": 0.33}, ["dark", "deep", "warm"], ["dub", "dnb", "dubstep", "downtempo"],
           ["transition", "breakdown"], 2, "Every fourth bar the tape winds down over the whole bar through a dark low-pass and the next phrase hits on the one."),
    preset("Stutter Build", "multitap", {"Pattern": STEPS, "Lane": BAR8, "Size": S4, "Speed Up": 0.25, "Filter": 0.7}, ["aggressive", "bright", "tight"],
           ["techno", "hardstyle", "hard_techno", "schranz"], ["build"], 5, "Two bars before every eighth bar turns over: quarters, eighths, sixteenths, thirty-seconds, the low end held back.",
           schritte={REPEAT: [13, 14, 15, 16]}),
    preset("Reverse Pickup", "tape", {"Pattern": STEPS, "Lane": BAR2, "Size": S32}, ["airy", "smooth", "wet"], ["techno", "house", "tech_house"],
           ["transition", "build"], 3, "The last beat of every second bar plays the beat before it backwards, a suck into the next downbeat.",
           schritte={REVERSE: [15, 16]}),
    preset("Slow Tape", "tape", {"Action": HALF, "Size": S4, "Pitch": -5, "Filter": 0.4}, ["dark", "warm", "deep"], ["downtempo", "ambient", "techno"],
           ["breakdown", "intro"], 2, "A dragging tape for a breakdown: about a third of the speed, far down and dull, starting on new material every two bars."),
    preset("Ghost Repeats", "multitap", {"Pattern": STEPS, "Size": S32, "Pitch": -3, "Decay": 0.6, "Chance": 0.7, "Mix": 0.9},
           ["subtle", "tight", "clean"], ["minimal", "tech_house"], ["drop", "mixdown"], 2,
           "Short falling echoes of single hits at the end of each half bar, sometimes there and sometimes not; groove without a new part.",
           schritte={REPEAT: [7, 8, 15, 16]}),
    preset("Gate 16", "tremolo", {"Action": GATE, "Size": S16, "Decay": 0.35, "Mix": 0.9}, ["tight", "dry", "punchy"], ["techno", "trance", "minimal"],
           ["build", "drop"], 3, "Sixteenth gate on the grid for pads, stabs and rumble; Decay shortens the slices, Size goes from a buzz to quarters.",
           art="modulation"),
    preset("Broken Machine", "multitap", {"Pattern": BROKEN, "Size": S32, "Pitch": -4, "Decay": 0.25, "Chance": 0.7, "Speed Up": 0.5},
           ["dirty", "aggressive", "metallic"], ["idm", "electro", "breaks"], ["drop", "transition"], 5,
           "Repeats, gates, backwards bites, half time and a tape that dies, thrown together and by chance: the machine has a fault and grooves."),
]

def main():
    # one call per art and subtype, the table format of the shared writer carries one of each per graph
    for art, unterart, zeile in P:
        schreibe_presets({GERAET: (art, unterart, [zeile])}, DATUM, NOTIZ, sortiert=True)


if __name__ == "__main__":
    main()
