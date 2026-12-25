#!/usr/bin/env python3
"""Writes the six factory presets of Exit (fx-exit) into ui/presets/factory/modular/, one per way of leaving a track.
Settings are given in the units of the graph knobs; Bars and Way as the names below.
Usage:  python3 build_exit_presets.py   then   node ui/presets/tool.ts bauen   (from djk/) to regenerate presets/register.json.
"""
from presets_basis import schreibe_presets

GERAET = "fx-exit"
DATUM = "2026-12-24T00:00:00.000Z"
NOTIZ = "Measured by rendering against drums, bass and a chord at 145 BPM, Quick Swap at 172 (2026-12-24); no person has heard it yet."

BAR1, BAR2, BAR4, BAR8 = range(4)
ECHO, WASH, SINK, RADIO = range(4)


def preset(name, art, unterart, bars, way, low_cut, feedback, space, tone, charakter, genre, einsatz, energie, text):
    werte = {"Go": 0, "Bars": bars, "Way": way, "Low cut": low_cut, "Feedback": feedback, "Space": space, "Tone": tone, "Mix": 1.0}
    schreibe_presets({GERAET: (art, unterart, [(f"Exit / {name}", werte, charakter, genre, einsatz, energie, text)])}, DATUM, NOTIZ)


preset("Phrase Echo", "delay", "dub", BAR4, ECHO, 250, 0.7, 0.35, 0.5, ["clean", "wet", "evolving"], ["techno", "tech_house", "house"],
       ["transition", "outro"], 3, "End of a phrase: the last beat repeats for four bars, gets thinner and falls behind the next track.")
preset("Dub Tail", "delay", "dub", BAR8, ECHO, 180, 0.9, 0.65, 0.25, ["deep", "dark", "wet"], ["dub", "dnb", "hypnotic"],
       ["transition", "breakdown"], 2, "Eight bars of dark echo in a room: a long dub goodbye that stays under whatever comes next.")
preset("Wash Out", "reverb", "hall", BAR8, WASH, 220, 0.5, 0.85, 0.55, ["wide", "smooth", "airy"], ["hypnotic", "techno", "minimal"],
       ["transition", "breakdown"], 2, "Eight bars: the bass is gone at once, the rest dissolves into a wide room.")
preset("Sink Under", "filter", "sweep", BAR4, SINK, 400, 0.4, 0.15, 0.4, ["dark", "tight", "smooth"], ["techno", "tech_house", "minimal"],
       ["transition", "outro"], 2, "Four bars: filter and level go down together, the track slides under the next one.")
preset("Radio Goodbye", "filter", "bandpass", BAR2, RADIO, 250, 0.45, 0.25, 0.55, ["thin", "mono", "dirty"], ["house", "tech_house", "acid"],
       ["transition"], 3, "Two bars: the track shrinks into a small radio in the middle and is gone.")
preset("Quick Swap", "delay", "simple", BAR1, ECHO, 350, 0.6, 0.45, 0.65, ["bright", "punchy", "wet"], ["schranz", "hard_techno", "dnb"],
       ["transition", "drop"], 4, "One bar for a fast change: a bright echo of the last beat while the next track takes over.")
