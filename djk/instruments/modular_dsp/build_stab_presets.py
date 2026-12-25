#!/usr/bin/env python3
"""Writes the factory presets of the Stab device into ui/presets/factory/modular/. Every preset names one job; all knobs are written out.
Values are physical units of the knobs (Hz, st, s, dB, ct) and option numbers for Chord, Inversion, Spread and Echo time.
Usage:  python3 build_stab_presets.py   then   node ui/presets/tool.ts bauen   (from djk/) to regenerate presets/register.json.
"""
from presets_basis import schreibe_presets

DATUM = "2026-12-23T00:00:00.000Z"

MIN, MIN7, MIN9, SUS4, SUS2, MAJ7, FIFTH, FOURTHS, OCTAVE = range(9)
ROOT, INV1, INV2, INV3 = range(4)
CLOSE, OPEN, WIDE, DEEP = range(4)
E8, E316, E4, E38 = range(4)
SAW, PULSE, ORGAN = 0.0, 0.5, 1.0

# Level per preset in dB so that every preset reads the project level (-21.4 LUFS) on the same played figure: a sixteenth on every off-beat, A3,
# 132 BPM (tests/stab.rs `every_preset_plays_the_off_beat_figure_at_the_project_level`). A held chord would say little about a stab.
PEGEL = {"Stab / Dub Chord": -0.4, "Stab / Deep Dub": -5.0, "Stab / Detroit": 0.8, "Stab / Deep House": 1.1, "Stab / Offbeat Hard": 3.7,
         "Stab / Tech House Pluck": 5.7, "Stab / Rave": -2.3, "Stab / Rave Fall": -7.1, "Stab / Sampled": 1.5, "Stab / Jungle Dub": -0.2,
         "Stab / Hypnotic Fourths": 1.5, "Stab / Sus Lift": -5.5, "Stab / Organ Bubble": -1.6, "Stab / Organ Bass": -2.1}

GRUND = {"Chord": MIN, "Cutoff": 900, "Resonance": 0.3, "Env amount": 28, "Decay": 0.35, "Echo": 0.3, "Feedback": 0.45, "Drive": 6,
         "Wave": SAW, "Inversion": ROOT, "Spread": CLOSE, "Shift": 0, "Detune": 9, "Hold": 0.0, "Pitch drop": 0, "Pitch fall": 0,
         "Grit": 0.1, "Echo time": E316, "Echo tone": 2500, "Spring": 0.12, "Level": 0}


def s(**w):
    """GRUND with changes; `env` and the like are the short keys of the knob names."""
    kurz = {"chord": "Chord", "cutoff": "Cutoff", "reso": "Resonance", "env": "Env amount", "decay": "Decay", "echo": "Echo", "fb": "Feedback",
            "drive": "Drive", "wave": "Wave", "inv": "Inversion", "spread": "Spread", "shift": "Shift", "detune": "Detune", "hold": "Hold",
            "drop": "Pitch drop", "fall": "Pitch fall", "grit": "Grit", "etime": "Echo time", "etone": "Echo tone", "spring": "Spring",
            "level": "Level"}
    out = dict(GRUND)
    for k, v in w.items():
        out[kurz[k]] = v
    return out


# graph -> (art, unterart, [(name, {knob name: value}, charakter, genre, einsatz, energie, text)])
STAB = [
    ("Stab / Dub Chord", s(chord=MIN7, cutoff=650, reso=0.42, env=26, decay=0.28, echo=0.55, fb=0.62, etone=1700, spring=0.25, drive=5,
                           grit=0.2),
     ["dark", "wet", "deep"], ["dub", "techno", "minimal", "deep_house"], ["drop", "breakdown"], 3,
     "Dub techno minor seventh: short and dark, into dotted-eighth echo and spring; play the off-beat and ride Cutoff and Feedback."),
    ("Stab / Deep Dub", s(chord=MIN9, cutoff=520, reso=0.5, env=24, decay=0.6, echo=0.65, fb=0.7, etime=E38, etone=1100, spring=0.35, drive=4,
                          detune=6, spread=OPEN),
     ["dark", "wet", "deep", "warm"], ["dub", "techno", "ambient"], ["intro", "breakdown"], 2,
     "A slow, sunk minor ninth with long dotted-quarter echoes and spring; one hit every bar or two is enough."),
    ("Stab / Detroit", s(chord=MIN9, cutoff=1300, reso=0.22, env=18, decay=0.55, echo=0.22, fb=0.35, etime=E8, etone=4000, inv=INV2,
                         detune=15, drive=3, spring=0.1),
     ["warm", "wide", "bright"], ["techno", "house"], ["drop", "build"], 3,
     "Detroit minor ninth in second inversion, two detuned saws per tone, warm and wide; step the chord for movement."),
    ("Stab / Deep House", s(chord=MAJ7, cutoff=1100, reso=0.2, env=20, decay=0.5, echo=0.18, fb=0.35, wave=0.72, inv=INV1, detune=7,
                            drive=4, spring=0.14, etime=E316),
     ["warm", "soft", "smooth"], ["deep_house", "house"], ["drop", "intro"], 2,
     "Soft major seventh between pulse and organ, first inversion: the warm deep house chord on the two-and."),
    ("Stab / Offbeat Hard", s(chord=MIN, cutoff=1500, reso=0.45, env=38, decay=0.13, echo=0.1, fb=0.3, etime=E8, drive=13, spread=OPEN,
                              detune=12, grit=0.15, spring=0.04),
     ["punchy", "tight", "aggressive", "dry"], ["techno", "tech_house", "hardstyle", "hard_techno", "schranz"], ["drop"], 5,
     "Short, hard minor off-beat with a snapping filter and drive: cuts through a hard kick from 135 to 155 BPM."),
    ("Stab / Tech House Pluck", s(chord=MIN7, cutoff=1100, reso=0.5, env=34, decay=0.12, echo=0.14, fb=0.3, etime=E316, wave=PULSE, drive=8,
                                  inv=INV1, spread=CLOSE, spring=0.08, grit=0.2),
     ["punchy", "tight", "dry"], ["tech_house", "house", "minimal"], ["drop", "build"], 4,
     "Tight pulse-wave minor seventh, resonant and dry, the rolling tech house figure; turn Resonance and Decay while it runs."),
    ("Stab / Rave", s(chord=FOURTHS, cutoff=3800, reso=0.35, env=22, decay=0.45, echo=0.25, fb=0.4, etime=E8, etone=5000, drive=11,
                      detune=26, drop=5, grit=0.55, spread=CLOSE, spring=0.15),
     ["bright", "dirty", "aggressive", "thick"], ["rave", "techno", "breaks", "hardstyle"], ["drop", "build"], 5,
     "Loud rave chord in stacked fourths, detuned, crushed, dropping into pitch at the strike."),
    ("Stab / Rave Fall", s(chord=FIFTH, cutoff=2600, reso=0.4, env=20, decay=0.8, echo=0.3, fb=0.45, etime=E316, etone=3000, drive=14,
                           detune=32, fall=7, grit=0.45, spring=0.2),
     ["dirty", "aggressive", "thick", "evolving"], ["rave", "techno", "hardstyle", "breaks"], ["transition", "drop"], 5,
     "Power chord that sags seven semitones as it dies: for the last hit of a phrase."),
    ("Stab / Sampled", s(chord=MIN, cutoff=2400, reso=0.15, env=12, decay=0.3, echo=0.12, fb=0.3, etime=E316, grit=0.8, drive=8, detune=14,
                         inv=INV1, spread=WIDE, spring=0.08),
     ["dirty", "punchy", "bright"], ["house", "techno", "breaks"], ["drop"], 4,
     "A chord as an old sampler plays it: low rate, few bits, wide voicing; Shift moves it like a pitched sample."),
    ("Stab / Jungle Dub", s(chord=MIN9, cutoff=950, reso=0.38, env=30, decay=0.24, echo=0.5, fb=0.58, etime=E316, etone=1400, spring=0.4,
                            drive=6, grit=0.35, spread=OPEN),
     ["dark", "wet", "deep"], ["jungle", "dnb", "breaks", "dub"], ["drop", "breakdown"], 3,
     "Dub chord for drum and bass at 170: a short minor ninth thrown into dotted echoes and a long spring."),
    ("Stab / Hypnotic Fourths", s(chord=FOURTHS, cutoff=520, reso=0.66, env=30, decay=0.16, echo=0.32, fb=0.52, etime=E316, etone=2200,
                                  drive=7, detune=5, wave=0.25, spring=0.1),
     ["dark", "tight", "metallic"], ["hypnotic", "minimal", "techno"], ["drop", "build"], 3,
     "A small resonant fourths blip for hypnotic loops: the same figure for minutes, Cutoff tells the story."),
    ("Stab / Sus Lift", s(chord=SUS4, cutoff=1300, reso=0.3, env=30, decay=0.9, echo=0.35, fb=0.45, etime=E4, etone=3500, spread=OPEN,
                          detune=18, spring=0.3, drive=4),
     ["wide", "bright", "wet"], ["techno", "trance", "progressive"], ["build", "breakdown"], 3,
     "Open suspended fourth with a long decay: holds the tension in a break until the drop."),
]

# the two organ sounds, filed with the keys
ORGEL = [
    ("Stab / Organ Bubble", s(chord=MIN, cutoff=2600, reso=0.12, env=6, decay=0.07, echo=0.12, fb=0.25, etime=E8, wave=ORGAN, detune=5,
                              hold=0.85, inv=INV1, drive=5, spring=0.22, grit=0.05),
     ["warm", "tight"], ["dub", "dnb", "breaks", "downtempo"], ["drop", "intro"], 2,
     "Reggae organ skank: short chords while the key is down; play eighth-note pairs between the beats."),
    ("Stab / Organ Bass", s(chord=OCTAVE, cutoff=650, reso=0.2, env=20, decay=0.22, echo=0.0, fb=0.0, wave=ORGAN, detune=3, hold=0.55,
                            drive=8, spring=0.0, grit=0.05),
     ["warm", "punchy", "dry"], ["house", "garage", "deep_house"], ["drop"], 4,
     "Organ bass in octaves with a click of filter at the front: play it low, one note per step."),
]

NOTIZ = "Measured offline in context (2026-12-23); not yet heard by a person."


def mit_pegel(liste):
    return [(name, {**werte, "Level": PEGEL[name]}, *rest) for name, werte, *rest in liste]


def main():
    schreibe_presets({"stab": ("pluck", "stab", mit_pegel(STAB))}, DATUM, NOTIZ)
    schreibe_presets({"stab": ("keys", "organ", mit_pegel(ORGEL))}, DATUM, NOTIZ)


if __name__ == "__main__":
    main()
