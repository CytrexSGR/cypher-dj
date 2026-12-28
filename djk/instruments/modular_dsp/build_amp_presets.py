#!/usr/bin/env python3
"""Writes the eight factory presets of the guitar amplifier (fx-amp) into ui/presets/factory/modular/.

Settings are physical: Gain, Sag and Room 0..1, Tight in Hz, Bass, Middle, Treble and Output in dB, the cabinet by name. Output was set so
that each preset comes out at about -16 LUFS from the golem guitar (steel guitar, palm mute) it is for, measured offline.
Usage:  python3 build_amp_presets.py   then   node ui/presets/tool.ts bauen   (from djk/) to regenerate presets/register.json.
"""
from build_amp import KABINETTE
from presets_basis import schreibe_presets

GERAET = "fx-amp"
DATUM = "2026-12-27T00:00:00.000Z"
NOTIZ = "Set and measured offline (2026-12-27); no person has heard it yet."


def werte(gain, tight, bass, middle, treble, sag, cabinet, room, output):
    """the full knob table of one preset in the graph's terms: the cabinet's name becomes its knob position i / (n - 1)"""
    return {"Gain": gain, "Tight": tight, "Bass": bass, "Middle": middle, "Treble": treble, "Sag": sag,
            "Cabinet": KABINETTE.index(cabinet) / (len(KABINETTE) - 1), "Room": room, "Output": output}


P = {GERAET: ("saturation", "tube", [
    ("Amp / Clean Spark", werte(0.06, 90, -1, -2, 4, 0.15, "Big", 0.3, 0.6), ["clean", "bright"], ["house", "downtempo"],
     ["intro", "breakdown"], 2, "A clean amp with sparkle and a little room: the steel guitar turns electric without any grit."),
    ("Amp / Warm Edge", werte(0.3, 80, 2, 1, -1, 0.45, "Big", 0.25, -1.2), ["warm", "smooth"], ["downtempo", "dub"],
     ["intro", "build"], 3, "On the edge of breaking up: soft notes stay clean, hard ones grow a warm skin and the stage gives a little."),
    ("Amp / Crunch Rhythm", werte(0.55, 130, 0, 2, 2, 0.3, "Big", 0.12, -0.5), ["punchy", "dirty"], ["breaks", "electro"],
     ["build", "drop"], 4, "The rhythm guitar sound: chords crunch and stay readable, the low end held in by Tight."),
    ("Amp / Heavy Palm", werte(0.85, 150, 4, -6, 3, 0.2, "Big", 0.05, -0.4), ["aggressive", "tight", "thick"], ["breaks", "hard_techno"],
     ["drop"], 5, "Hard rhythm with scooped mids for palm mutes: every stroke a short, heavy block."),
    ("Amp / Lead Sing", werte(0.75, 200, -2, 6, 0, 0.6, "Big", 0.55, 1.5), ["thick", "smooth"], ["electro", "rave"],
     ["drop", "breakdown"], 4, "A singing lead: pushed mids, a lot of sag and the room around it, single notes hang on."),
    ("Amp / Broken Speaker", werte(0.9, 250, -6, 9, -3, 0.9, "Small", 0.1, 3.9), ["dirty", "thin", "aggressive"], ["dub", "techno"],
     ["build", "transition"], 4, "A small box at its end: all mids, hard driven, the power stage choking on every hit."),
    ("Amp / Bass Dirt", werte(0.55, 30, 5, -2, 1, 0.2, "Big", 0.0, -1.1), ["dirty", "deep", "thick"], ["techno", "tech_house"],
     ["drop"], 4, "Club dirt for a synth bass: Tight fully open so the low notes go through, no room."),
    ("Amp / Stab Grit", werte(0.65, 180, -2, 4, -2, 0.1, "Off", 0.2, -1.6), ["aggressive", "bright", "punchy"], ["techno", "rave"],
     ["drop", "build"], 4, "No speaker: a chord stab gets hard edges and keeps its top, for club stabs rather than guitars."),
])}


if __name__ == "__main__":
    schreibe_presets(P, DATUM, NOTIZ, erste=True)
