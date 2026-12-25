#!/usr/bin/env python3
"""Writes the factory presets of `rumble-kick`, `fx-rumble` and `fx-press`.

    python3 build_rumble_presets.py     # writes ../../ui/presets/factory/modular/{rumble-kick,fx-rumble,fx-press}-*.preset.json

Every preset starts at the graph's own knob positions and names only what it changes, in the units of the knob (Hz, ms, dB, semitones,
amounts). The file holds every knob of the graph, so a later change of a start position cannot change a preset. Selectors are given by
the name of the option.
"""
import json

import presets_basis as basis
from build_press import CHARACTERS, PUMP_RATES
from build_rumble import RHYTHMS

DATE = "2026-12-23T00:00:00.000Z"
NOTE = "Measured by offline render with drum machines at 132, 145 and 170 BPM (2026-12-23); not heard by a person yet."
SELECTORS = {"Rhythm": RHYTHMS, "Follow note": ["Off", "On"], "Character": CHARACTERS, "Pump rate": PUMP_RATES}
# the effects start with every knob in the middle; a preset that does not name these gets them
BASE = {"fx-rumble": {"Rhythm": "Flat", "Duck": 0.9, "Dry": 1.0}, "fx-press": {"Mix": 1.0, "Character": "Tape", "Pump rate": "1/4"}}

# graph -> (art, unterart, [(name, {knob: value}, character, genres, uses, energy, sentence)])
P = {
    "rumble-kick": ("drums", "kick", [
        ("Rumble Kick / Muffled Floor",
         {"Tune": 47, "Decay": 260, "Drive": 6, "Tone": 420, "Rumble": 0.35, "Rumble tone": 100, "Punch": 14, "Click": 0.05, "Tok": 0.05,
          "Grit": 2, "Sub": 1.0, "Tail": 0.5, "Dirt": 3, "Duck time": 220, "Level": 5.3},
         ["dark", "soft", "deep"], ["minimal", "dub", "deep_house"], ["intro", "drop"], 2,
         "A dull, round kick with almost no click and a quiet dark tail, for minimal and dub house where the hats carry the edge."),
        ("Rumble Kick / Minimal Dry",
         {"Tune": 52, "Decay": 170, "Drive": 8, "Tone": 2600, "Rumble": 0.12, "Punch": 22, "Punch time": 9, "Fall": 4, "Click": 0.35,
          "Tok": 0.15, "Tail": 0.35, "Duck time": 160, "Level": 6},
         ["tight", "dry", "punchy"], ["minimal", "tech_house"], ["drop", "intro"], 2,
         "A short, tight kick with a small click and hardly any tail, so that a minimal groove stays open between the hits."),
        ("Rumble Kick / Dub House Soft",
         {"Tune": 46, "Decay": 360, "Drive": 5, "Tone": 900, "Rumble": 0.5, "Rumble tone": 115, "Rhythm": "Offbeat", "Punch": 12,
          "Fall": 5, "Click": 0.1, "Tok": 0.1, "Grit": 1, "Room": 0.9, "Tail": 1.1, "Dirt": 4, "Duck time": 260, "Level": 6},
         ["warm", "soft", "deep"], ["dub", "deep_house", "house"], ["drop", "breakdown"], 2,
         "A soft, warm kick with a slow tail that answers on the offbeat, the low swing of dub house without any hardness."),
        ("Rumble Kick / Hypnotic Roll",
         {"Tune": 49, "Decay": 240, "Drive": 12, "Tone": 1500, "Rumble": 0.95, "Rumble tone": 110, "Rhythm": "3 x 16th", "Punch": 18,
          "Click": 0.2, "Tok": 0.2, "Room": 0.55, "Tail": 0.9, "Dirt": 8, "Duck": 0.95, "Duck time": 190, "Level": 1.4},
         ["deep", "dark", "smooth"], ["hypnotic", "techno", "minimal"], ["drop", "mixdown"], 3,
         "A rolling tail of three quiet sixteenths behind every kick, dark and even, made to run for many minutes at 132."),
        ("Rumble Kick / Warehouse",
         {"Tune": 48, "Decay": 300, "Drive": 18, "Tone": 3200, "Rumble": 0.85, "Rumble tone": 140, "Punch": 24, "Click": 0.3, "Tok": 0.25,
          "Grit": 6, "Room": 0.8, "Tail": 1.0, "Dirt": 12, "Duck": 0.92, "Duck time": 230, "Level": -1.8},
         ["punchy", "dark", "thick"], ["techno", "hard_techno"], ["drop"], 4,
         "A driven peak time kick with a wide low room behind it that pumps back between the hits."),
        ("Rumble Kick / Tok Roller",
         {"Tune": 54, "Decay": 210, "Drive": 14, "Tone": 4200, "Rumble": 0.5, "Rumble tone": 130, "Rhythm": "3 x 16th", "Punch": 28,
          "Punch time": 11, "Click": 0.3, "Tok": 0.75, "Tok pitch": 340, "Mid": -4, "Tail": 0.6, "Duck time": 170, "Level": 3.8},
         ["punchy", "tight", "thick"], ["tech_house", "techno", "minimal"], ["drop", "build"], 4,
         "A hard rolling kick with a loud woody tok in the middle and a short bouncing tail, for dry tech house drums."),
        ("Rumble Kick / Schranz Clip",
         {"Tune": 55, "Decay": 190, "Drive": 30, "Tone": 6500, "Rumble": 0.55, "Rumble tone": 160, "Rhythm": "3 x 16th", "Punch": 30,
          "Click": 0.45, "Tok": 0.4, "Tok pitch": 520, "Mid": 3, "Grit": 18, "Sub": 0.6, "Room": 0.45, "Tail": 0.55, "Dirt": 18,
          "Duck time": 150, "Level": 3.6},
         ["aggressive", "dirty", "tight"], ["schranz", "hard_techno"], ["drop"], 5,
         "A short, clipped kick pushed through both saturators, with a gritty sixteenth tail that keeps the floor busy at 150."),
        ("Rumble Kick / Schranz Gallop",
         {"Tune": 52, "Decay": 220, "Drive": 26, "Tone": 3800, "Rumble": 1.2, "Rumble tone": 175, "Rhythm": "Gallop", "Punch": 26,
          "Click": 0.35, "Tok": 0.3, "Grit": 14, "Sub": 0.65, "Room": 0.5, "Tail": 0.6, "Dirt": 22, "Duck time": 160, "Level": 2.1},
         ["aggressive", "dirty", "punchy"], ["schranz", "techno", "hard_techno"], ["drop", "build"], 5,
         "The distorted tail gallops into the next kick with two loud sixteenths, for the driving middle of a schranz set."),
        ("Rumble Kick / Hard Tech",
         {"Tune": 50, "Decay": 420, "Drive": 33, "Tone": 5200, "Rumble": 0.6, "Rumble tone": 150, "Punch": 34, "Punch time": 18,
          "Fall": 12, "Fall time": 130, "Click": 0.3, "Tok": 0.35, "Tok pitch": 420, "Mid": -6, "Grit": 16, "Sub": 0.75, "Tail": 0.7,
          "Dirt": 16, "Duck": 0.97, "Duck time": 280, "Level": -1.5},
         ["aggressive", "thick", "punchy"], ["hard_techno", "techno", "rave"], ["drop"], 5,
         "A long, held and heavily driven kick with a falling body and a flat rumble, made for drops around 155."),
        ("Rumble Kick / Kick Line",
         {"Decay": 380, "Drive": 20, "Tone": 2400, "Rumble": 0.4, "Rumble tone": 130, "Punch": 18, "Fall": 3, "Click": 0.25, "Tok": 0.2,
          "Grit": 8, "Tail": 0.6, "Follow note": "On", "Level": -0.3},
         ["punchy", "thick", "dark"], ["hard_techno", "schranz", "techno"], ["build", "drop"], 4,
         "Follows the played note for kick lines and rolls; notes above C#2 fold down by octaves, so box steps and pads stay a kick."),
        ("Rumble Kick / Room Swell",
         {"Tune": 45, "Decay": 320, "Drive": 10, "Tone": 1100, "Rumble": 1.3, "Rumble tone": 95, "Punch": 16, "Click": 0.1, "Tok": 0.1,
          "Room": 1.4, "Tail": 2.0, "Dirt": 6, "Duck": 1.0, "Duck time": 340, "Level": -3.9},
         ["deep", "dark", "wet"], ["dub", "hypnotic", "techno"], ["breakdown", "intro"], 3,
         "A large, slow room that swells up between the hits, for long intros and for turning a lone kick into a whole floor."),
    ]),
    "fx-rumble": ("reverb", "room", [
        ("Rumble / Dark Roll",
         {"Rhythm": "3 x 16th", "Rumble": 0.8, "Tone": 110, "Tail": 0.8, "Room": 0.55, "Dirt": 8, "Duck": 0.95, "Duck time": 190},
         ["dark", "deep"], ["techno", "hypnotic"], ["drop"], 3,
         "Puts three dark sixteenths behind whatever kick is playing, the standard rolling floor of hypnotic techno."),
        ("Rumble / Gallop",
         {"Rhythm": "Gallop", "Rumble": 1.0, "Tone": 160, "Tail": 0.6, "Room": 0.5, "Dirt": 16, "Duck time": 160},
         ["punchy", "dirty"], ["schranz", "hard_techno"], ["drop", "build"], 5,
         "A driven tail that gallops into the next kick, to push a running kick towards schranz."),
        ("Rumble / Schranz Dirt",
         {"Rumble": 0.9, "Tone": 240, "Tail": 0.5, "Room": 0.4, "Dirt": 26, "Duck": 0.92, "Duck time": 170, "Low cut": 38},
         ["aggressive", "dirty", "thick"], ["schranz", "hard_techno", "techno"], ["drop"], 5,
         "A short, hard saturated tail with harmonics that carry on small speakers, for a kick that is too polite."),
        ("Rumble / Hypnotic Sub",
         {"Rhythm": "Offbeat", "Rumble": 0.9, "Tone": 80, "Tail": 1.3, "Room": 0.8, "Dirt": 4, "Duck": 0.95, "Duck time": 230},
         ["deep", "dark", "smooth"], ["hypnotic", "minimal", "techno"], ["drop", "mixdown"], 3,
         "A deep note on the offbeat made from the kick itself, for a bass floor without playing a bass."),
        ("Rumble / Dub Room",
         {"Rumble": 0.75, "Tone": 130, "Tail": 1.8, "Room": 1.2, "Dirt": 3, "Duck": 0.85, "Duck time": 280, "Focus": 300},
         ["warm", "deep", "wet"], ["dub", "deep_house"], ["breakdown", "intro"], 2,
         "A wide, slow room that takes a little of the snare with it, a warm dub tail for records and loops."),
        ("Rumble / Peak",
         {"Rhythm": "3 x 16th", "Rumble": 1.4, "Tone": 190, "Tail": 0.9, "Room": 0.7, "Dirt": 18, "Duck": 0.97, "Duck time": 210},
         ["thick", "punchy", "dirty"], ["hard_techno", "techno", "rave"], ["build", "drop"], 5,
         "The loud version for the peak: a thick driven tail that is as strong as the kick and still gets out of its way."),
    ]),
    "fx-press": ("saturation", "distortion", [
        ("Press / Steel Drums",
         {"Press": 0.7, "Drive": 20, "Bite": 5, "Tone": 11000, "Pump": 0.6, "Room": 0.12, "Width": 0.4, "Low cut": 160},
         ["dirty", "punchy", "tight"], ["schranz", "hard_techno"], ["drop"], 5,
         "The plain schranz wall on a drum bus: driven, dense and pumping on every quarter, the kick below stays clean."),
        ("Press / Steel Metal",
         {"Press": 0.75, "Drive": 26, "Bite": 8, "Tone": 14000, "Character": "Fold", "Pump": 0.45, "Room": 0.08, "Width": 0.6,
          "Low cut": 250},
         ["aggressive", "metallic", "bright"], ["schranz", "techno"], ["drop", "build"], 5,
         "Folds percussion into clanging metal with a hard mid bite, for loops that need to cut through a thick kick."),
        ("Press / Wall",
         {"Press": 0.95, "Drive": 30, "Bite": 4, "Tone": 9000, "Pump": 0.75, "Room": 0.3, "Width": 0.7, "Low cut": 130},
         ["thick", "aggressive", "wet"], ["schranz", "hard_techno", "rave"], ["build", "drop"], 5,
         "Everything above the bass pressed flat with a short room that breathes in the pump, a solid wall for the peak."),
        ("Press / Cogwheel",
         {"Press": 0.65, "Drive": 18, "Bite": 6, "Tone": 8000, "Character": "Crush", "Pump": 0.8, "Pump rate": "1/8", "Room": 0.1,
          "Width": 0.3, "Low cut": 200},
         ["dirty", "tight", "punchy"], ["schranz", "hypnotic", "techno"], ["drop", "transition"], 4,
         "Crushed and pumping in eighths, so that a simple loop turns like a gear and repeats without getting dull."),
        ("Press / Tech House Swing",
         {"Press": 0.4, "Drive": 12, "Bite": 2.5, "Tone": 16000, "Pump": 0.55, "Room": 0.16, "Width": 0.45, "Low cut": 140, "Mix": 0.8},
         ["punchy", "warm", "wide"], ["tech_house", "techno", "house"], ["drop", "mixdown"], 3,
         "A light press that thickens dry tech house drums and lets them breathe with the kick without flattening the swing."),
    ]),
}


def reglers_of(graph):
    g = json.load(open(basis.HIER / "demos" / f"{graph}.json"))
    by_nr = {}
    for k in g["knoten"]:
        if k["art"] == "regler":
            by_nr.setdefault(k["nr"], k)
    return {name: (int(nr), by_nr[int(nr)]) for nr, name in g["regler_namen"].items()}


def position(name, regler, value):
    if name in SELECTORS:
        options = SELECTORS[name]
        return round(options.index(value) / (len(options) - 1), 2)
    lo, hi = sorted((regler["min"], regler["max"]))
    assert lo <= value <= hi, (name, value, lo, hi)
    return basis.knopf_von(regler, value)


def main():
    for graph, (art, unterart, presets) in P.items():
        reglers = reglers_of(graph)
        for name, values, character, genres, uses, energy, text in presets:
            assert len(text) <= 160, (name, len(text))
            assert set(values) <= set(reglers), (name, set(values) - set(reglers))
            values = {**BASE.get(graph, {}), **values}
            knobs = {}
            for knob, (nr, regler) in sorted(reglers.items(), key=lambda kv: kv[1][0]):
                knobs[f"knob{nr}"] = position(knob, regler, values[knob]) if knob in values else regler.get("vorgabe", 0.5)
            preset = {"schema": 1, "name": name, "geraet_typ": "instrument", "geraet": "baukasten", "graph": graph, "werte": knobs,
                      "beschreibung": {"art": art, "unterart": unterart, "charakter": character, "genre": genres, "einsatz": uses,
                                       "energie": energy, "text": text},
                      "tags": [graph], "notiz": NOTE, "angelegt": DATE, "geaendert": DATE}
            path = basis.AUS / f"{graph}-{basis.slug(name.split(' / ')[1])}.preset.json"
            path.write_text(json.dumps(preset, indent=1, ensure_ascii=False) + "\n")
            print("wrote", graph, name)


if __name__ == "__main__":
    main()
