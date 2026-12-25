#!/usr/bin/env python3
"""Writes the ten factory presets of Voice Box (fx-voice-box) into ui/presets/factory/modular/.
Most knobs are given as their position 0..1 (0.5 is the middle of the panel), the five selectors by the words on their buttons.
Usage:  python3 build_voice_box_presets.py   then   node ui/presets/tool.ts bauen   (from djk/) to regenerate presets/register.json.
"""
import json

from build_voice_box import CHORDS, ECHO_NAMES, MITTE, NAME, NAMEN, ROOTS, SHADOW_NAMES
from presets_basis import AUS, slug

DATUM = "2026-12-23T00:00:00.000Z"
NOTIZ = "Rendered and measured offline with synthetic speech (2026-12-23); no person has heard it yet."
WAHLEN = {"Root": ROOTS, "Shadow note": SHADOW_NAMES, "Echo time": ECHO_NAMES, "Chord": CHORDS}
# The numbers below are shares of each knob's range (0 = the low end, 1 = the high end); werte_von turns them into knob positions.
# the start of every preset; Throw rests at 0.5 (the lever)
BASIS = {"Robot": 0.5, "Root": "A", "Shadow": 0.0, "Dirt": 0.2, "Echo": 0.25, "Space": 0.25, "Pump": 0.0, "Level": 0.5,
         "Throw": 0.5, "Consonants": 0.5, "Shadow note": "-12", "Echo time": "1/4", "Feedback": 0.45, "Band": 0.0, "Width": 0.35,
         "Chord": "Octave"}

# (name, changes to BASIS, art, unterart, charakter, genre, einsatz, energie, text)
P = [
    ("Voice Box / Machine", {"Robot": 1.0, "Dirt": 0.35, "Echo time": "1/8.", "Space": 0.2, "Pump": 0.35, "Consonants": 0.85,
                             "Band": 0.2, "Width": 0.5, "Level": 0.46},
     "modulation", "ensemble", ["metallic", "aggressive", "wide"], ["techno", "tech_house", "minimal"], ["drop", "build"], 4,
     "All robot, consonants on top so the words stay, dotted eighth echo and a pump on the beat; Root is A, turn it to your bass."),
    ("Voice Box / Whisper Far Behind", {"Robot": 0.35, "Level": 0.3, "Space": 0.85, "Echo": 0.45, "Echo time": "1/2", "Feedback": 0.55,
                                        "Band": 0.35, "Consonants": 0.8, "Dirt": 0.05, "Width": 0.85, "Pump": 0.2},
     "reverb", "hall", ["soft", "wet", "wide", "airy"], ["minimal", "techno", "downtempo", "hypnotic"], ["intro", "breakdown"], 1,
     "Far back and quiet: long hall, half note echo, some robot, a presence under the groove, not a line in front; sets Root to A."),
    ("Voice Box / Radio", {"Robot": 0.12, "Dirt": 0.85, "Band": 0.8, "Echo": 0.12, "Echo time": "1/8", "Space": 0.08, "Width": 0.0,
                           "Consonants": 0.4, "Feedback": 0.3, "Level": 0.49},
     "filter", "bandpass", ["dirty", "thin", "mono", "dry"], ["techno", "dnb", "breaks"], ["intro", "transition"], 3,
     "A radio voice: 300 Hz to 4 kHz, driven hard, almost dry and in the middle, so it cuts through a full mix; sets Root to A."),
    ("Voice Box / Deep Shadow", {"Robot": 0.18, "Shadow": 0.9, "Dirt": 0.2, "Echo": 0.15, "Space": 0.35, "Width": 0.3, "Level": 0.58},
     "modulation", "ensemble", ["deep", "dark", "thick"], ["dnb", "techno", "downtempo"], ["breakdown", "drop"], 3,
     "A second voice one octave under yours, darker than the first: for menace in a breakdown or before the drop; sets Root to A."),
    ("Voice Box / Clean In The Mix", {"Robot": 0.0, "Dirt": 0.06, "Echo": 0.12, "Space": 0.18, "Pump": 0.25, "Level": 0.68,
                                      "Consonants": 0.45, "Width": 0.15, "Feedback": 0.3},
     "compressor", "channel", ["clean", "smooth", "transparent"], ["house", "tech_house", "techno"], ["mixdown", "drop"], 2,
     "Your own voice, evened out and held under the music: a little room, a little echo, a light duck on every beat; sets Root to A."),
    ("Voice Box / Dub Shout", {"Robot": 0.1, "Dirt": 0.45, "Echo": 0.75, "Echo time": "1/4.", "Feedback": 0.75, "Space": 0.35,
                               "Band": 0.45, "Width": 0.8, "Level": 0.46},
     "delay", "dub", ["wet", "dirty", "wide", "evolving"], ["dub", "dnb", "breaks", "downtempo", "jungle"], ["drop", "breakdown"], 4,
     "Shout and leave it: dotted quarter echo that gets narrower and darker each time, long feedback, a little hall; sets Root to A."),
    ("Voice Box / Sound System MC", {"Robot": 0.0, "Shadow": 0.4, "Dirt": 0.5, "Echo": 0.3, "Echo time": "1/8", "Space": 0.14,
                                     "Level": 0.47, "Pump": 0.15, "Band": 0.2, "Feedback": 0.35, "Consonants": 0.65},
     "saturation", "tape", ["thick", "punchy", "dirty"], ["dnb", "breaks", "house", "dub", "jungle"], ["drop", "build"], 4,
     "A big voice for the sound system: drive, an octave of weight under it, a short slap, up front under the ceiling; sets Root to A."),
    ("Voice Box / Robot Chord", {"Robot": 1.0, "Chord": "Minor", "Space": 0.45, "Echo": 0.3, "Pump": 0.5, "Width": 0.85,
                                 "Consonants": 0.8, "Dirt": 0.15, "Level": 0.46},
     "modulation", "ensemble", ["wide", "evolving", "bright"], ["techno", "house", "acid"], ["build", "breakdown"], 3,
     "The robot speaks a minor chord, wide, pumping on the beat: a pad made of words, in A minor until you turn Root."),
    ("Voice Box / Half Human", {"Robot": 0.5, "Shadow": 0.45, "Shadow note": "-5", "Chord": "Fifth", "Dirt": 0.25, "Echo": 0.2,
                                "Echo time": "1/8.", "Width": 0.6, "Consonants": 0.75, "Level": 0.59},
     "modulation", "chorus", ["thick", "metallic", "wide"], ["techno", "minimal", "dnb"], ["drop", "transition"], 3,
     "Halfway between man and machine: your voice, the vocoder with a fifth and a shadow a fourth below, at once; sets Root to A."),
    ("Voice Box / Telephone Break", {"Robot": 0.0, "Band": 1.0, "Dirt": 0.35, "Echo": 0.5, "Feedback": 0.6, "Space": 0.5,
                                     "Width": 0.2, "Level": 0.5, "Consonants": 0.6},
     "filter", "bandpass", ["thin", "wet", "dark"], ["breaks", "dnb", "house"], ["breakdown", "transition"], 2,
     "A phone call in the break: telephone band, quarter echo into the hall; turn Band down and the voice opens up; sets Root to A."),
]


def werte_von(name, aender):
    werte = {**BASIS, **aender}
    assert set(werte) == set(NAMEN.values()), (name, set(werte) ^ set(NAMEN.values()))
    aus = {}
    for nr, knopf in NAMEN.items():
        w = werte[knopf]
        if knopf in WAHLEN:
            w = round(WAHLEN[knopf].index(w) / (len(WAHLEN[knopf]) - 1), 4)
        elif knopf in MITTE:   # the bent curve: the middle of the knob is the share MITTE of the range, both halves are linear
            s = MITTE[knopf]
            w = round(0.5 * w / s if w <= s else 0.5 + 0.5 * (w - s) / (1 - s), 4)
        aus[f"knob{nr}"] = w
    return aus


def main():
    for name, aender, art, unterart, charakter, genre, einsatz, energie, text in P:
        assert len(text) <= 160, (name, len(text))
        d = {
            "schema": 1, "name": name, "geraet_typ": "instrument", "geraet": "baukasten", "graph": NAME, "werte": werte_von(name, aender),
            "beschreibung": {"art": art, "unterart": unterart, "charakter": charakter, "genre": genre, "einsatz": einsatz,
                             "energie": energie, "text": text},
            "tags": [NAME], "notiz": NOTIZ, "angelegt": DATUM, "geaendert": DATUM,
        }
        (AUS / f"{NAME}-{slug(name.split(' / ')[1])}.preset.json").write_text(json.dumps(d, indent=1, ensure_ascii=False) + "\n")
        print("wrote", name)


if __name__ == "__main__":
    main()
