#!/usr/bin/env python3
"""Writes the eight factory presets of the Talker (fx-talker) into ui/presets/factory/modular/.

Settings are physical: vowels, rates and shapes by name, Move, Follow, Sharp, Low and Air 0..1, Size in semitones, Drive and Output in dB,
Release in ms. Output was set so that each preset comes out within about 1.5 LU of its dry input (measured offline on a synthetic line
of the kind the preset is for). acid wah, acid yeah and bass roll were then turned down (2.5, 2.5, 1.5 dB) so that their peak on the
factory sound check (tools/werkscheck.py) stays below -1 dBFS.
Usage:  python3 build_talker_presets.py   then   node ui/presets/tool.ts bauen   (from djk/) to regenerate presets/register.json.
"""
from build_talker import FORMEN, RATEN, VOKALE
from presets_basis import schreibe_presets

GERAET = "fx-talker"
DATUM = "2026-12-24T00:00:00.000Z"
NOTIZ = "Set and measured offline (2026-12-24); no person has heard it yet."

BASIS = {"From": "U", "To": "A", "Move": 0.0, "Rate": "Off", "Follow": 0.5, "Sharp": 0.5, "Size": 0, "Mix": 1.0, "Drive": 6,
         "Mode": "Talk", "Shape": "Smooth", "Release": 140, "Low": 1.0, "Air": 0.25, "Output": 0.0}


def werte(**aender):
    """the full knob table of one preset in the graph's terms: selector words become their knob position i / (n - 1)"""
    w = {**BASIS, **aender}
    for name, liste in (("From", VOKALE), ("To", VOKALE), ("Rate", RATEN), ("Shape", FORMEN), ("Mode", ["Talk", "Envelope"])):
        w[name] = liste.index(w[name]) / (len(liste) - 1)
    return w


P = {GERAET: ("filter", "sweep", [
    ("Talker / acid wah", werte(Follow=0.6, Sharp=0.7, Drive=9, Release=110, Low=0.6, Air=0.2, Output=-2.5),
     ["punchy", "dirty"], ["acid", "techno"], ["build", "drop"], 4,
     "Every note of an acid line opens the mouth from U to A, wah on the accents and closed between them; Move holds it open."),
    ("Talker / acid yeah", werte(From="O", To="I", Rate="1/2", Follow=0.2, Sharp=0.72, Drive=12, Low=0.5, Output=-2.5),
     ["aggressive", "evolving", "dirty"], ["acid", "hard_techno", "schranz"], ["drop"], 5,
     "The mouth swings from O to I and back once every two beats, hard driven: one acid figure that keeps changing its word."),
    ("Talker / bass wow", werte(From="O", To="A", Follow=0.55, Sharp=0.4, Size=-3, Drive=6, Release=200, Low=1.0, Air=0.0, Output=0.0),
     ["deep", "thick"], ["tech_house", "house"], ["drop"], 3,
     "A big mouth on a rolling tech house bass: the low end stays where it is and each note says wow above it."),
    ("Talker / bass roll", werte(From="O", To="E", Rate="3/16", Shape="Up", Follow=0.15, Sharp=0.55, Size=-2, Drive=8, Low=1.0, Air=0.1, Output=-1.5),
     ["thick", "evolving"], ["tech_house", "techno", "hypnotic"], ["build", "drop"], 3,
     "A three-sixteenth figure from O to E that rolls against the beat: a steady bass line turns into a hook."),
    ("Talker / drum chatter", werte(From="O", To="I", Rate="3/16", Shape="Step", Follow=0.3, Sharp=0.6, Size=4, Mix=0.65, Drive=8, Low=1.0, Air=0.6,
                                    Output=1.0),
     ["punchy", "bright"], ["techno", "tech_house", "breaks"], ["build", "transition"], 3,
     "A drum loop answers itself: O and I in three-sixteenth steps, the kick and the tops stay, 35 % dry."),
    ("Talker / loop hook", werte(From="A", To="I", Rate="1/8", Shape="Random", Follow=0.0, Sharp=0.85, Size=5, Drive=10, Low=0.7, Air=0.15,
                                 Output=-1.5),
     ["metallic", "evolving"], ["techno", "hypnotic", "rave"], ["build", "breakdown"], 4,
     "A new sharp vowel every eighth from a small mouth: a dull loop becomes a talking hook whose order repeats with the beat clock."),
    ("Talker / neuro yoi", werte(From="O", To="I", Rate="1/4", Shape="Down", Follow=0.35, Sharp=0.68, Size=-2, Drive=15, Release=90, Low=1.0,
                                 Air=0.1, Output=-1.5),
     ["aggressive", "dark", "thick"], ["dnb", "dubstep"], ["drop"], 5,
     "For a neuro bass at 172: the mouth snaps shut from I to O on every beat, driven hard, the sub goes round it."),
    ("Talker / envelope wah", werte(Mode="Envelope", Follow=0.7, Sharp=0.65, Size=0, Drive=6, Release=160, Output=0.0),
     ["warm", "punchy"], ["acid", "house", "dub"], ["build", "drop"], 3,
     "No mouth, a plain envelope filter: level opens a low pass from 90 Hz upwards, Size moves the range and Move opens it by hand."),
])}


if __name__ == "__main__":
    schreibe_presets(P, DATUM, NOTIZ)
