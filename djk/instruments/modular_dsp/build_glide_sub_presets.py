#!/usr/bin/env python3
"""Writes the factory presets of the Glide Sub into ui/presets/factory/modular/. Every preset names one job; all knobs are written out.
Values are physical units of the knobs (st, ms, Hz, dB; Click, Drive, Harmonics and Velocity 0..1).
Usage:  python3 build_glide_sub_presets.py   then   node ui/presets/tool.ts bauen   (from djk/) to regenerate presets/register.json.
"""
from presets_basis import schreibe_presets

DATUM = "2026-12-24T00:00:00.000Z"

# Level per preset in dB, towards -21.4 LUFS on the reference phrase (two notes held 2 s), never above +4.5 dB (peak reserve).
PEGEL = {"Glide Sub / Roller": 0.6, "Glide Sub / Halftime Weight": -4.5, "Glide Sub / Dub Floor": -4.9, "Glide Sub / Electro Knock": 4.3,
         "Glide Sub / Deep House Round": 1.8, "Glide Sub / Tech Roll": 4.5, "Glide Sub / Break Drop": -7.8, "Glide Sub / Hard Tail": -3.4,
         "Glide Sub / Small Speaker": -3.1, "Glide Sub / Long Slide": -6.4}

KURZ = ["Drop", "Click", "Length", "Glide", "Drive", "Harmonics", "Tone", "Level", "Hold", "Drop Time", "Release", "Velocity"]


def s(drop, click, length, glide, drive, harm, tone, hold, dtime, release, vel):
    """The knobs in their order on the panel; Level comes from PEGEL."""
    return dict(zip(KURZ, [drop, click, length, glide, drive, harm, tone, 0.0, hold, dtime, release, vel]))


# (name, knobs, character, genres, uses, energy, text)
LISTE = [
    ("Glide Sub / Roller", s(12, 0.12, 500, 0, 0.35, 0.35, 1400, 90, 40, 60, 0.6),
     ["deep", "tight", "mono", "warm"], ["dnb", "jungle"], ["drop"], 4,
     "Rolling bass at 170: every note knocks, then holds; turn Glide up for slides."),
    ("Glide Sub / Halftime Weight", s(18, 0.18, 2400, 130, 0.25, 0.3, 900, 220, 70, 140, 0.5),
     ["deep", "thick", "mono", "dark"], ["dnb", "dubstep", "dub"], ["drop", "breakdown"], 4,
     "Long halftime note that carries a bar at 170; hold a second note for a slow slide."),
    ("Glide Sub / Dub Floor", s(7, 0.0, 3000, 0, 0.1, 0.12, 400, 150, 90, 220, 0.4),
     ["deep", "clean", "mono", "soft"], ["dub", "dnb", "downtempo"], ["intro", "breakdown"], 2,
     "Nearly pure sine under a dub break: no click, soft drop, long tail."),
    ("Glide Sub / Electro Knock", s(30, 0.6, 260, 0, 0.3, 0.25, 5000, 20, 30, 40, 0.8),
     ["punchy", "tight", "dry", "mono"], ["electro", "breaks"], ["drop"], 4,
     "Short electro bass that knocks like a drum: hard click, deep fast drop, no slide."),
    ("Glide Sub / Deep House Round", s(5, 0.0, 700, 0, 0.12, 0.45, 700, 40, 40, 130, 0.7),
     ["warm", "smooth", "soft", "mono"], ["deep_house", "house"], ["drop", "intro"], 2,
     "Round bass without click for deep house; the octave above keeps the line readable."),
    ("Glide Sub / Tech Roll", s(7, 0.06, 220, 0, 0.5, 0.4, 1100, 30, 30, 35, 1.0),
     ["punchy", "tight", "dry", "thick"], ["tech_house", "techno", "house"], ["drop", "build"], 4,
     "Hard rolling sixteenths between the kicks at 132: short, a bit driven, follows the velocity."),
    ("Glide Sub / Break Drop", s(48, 0.1, 6000, 250, 0.3, 0.3, 1200, 200, 400, 2000, 0.0),
     ["deep", "evolving", "thick", "mono"], ["techno", "hard_techno", "dnb"], ["breakdown", "transition"], 5,
     "One key in the break: the pitch falls four octaves slowly onto the note and rings out."),
    ("Glide Sub / Hard Tail", s(24, 0.35, 600, 0, 0.95, 0.3, 2600, 90, 45, 50, 0.3),
     ["aggressive", "dirty", "thick", "mono"], ["hard_techno", "schranz", "rave"], ["drop"], 5,
     "Distorted kick tail played as a bass at 145 to 160, the sine stays clean underneath."),
    ("Glide Sub / Small Speaker", s(12, 0.15, 900, 0, 0.65, 1.0, 2500, 60, 50, 90, 0.5),
     ["bright", "thick", "mono", "dirty"], ["house", "techno", "dnb"], ["drop", "mixdown"], 3,
     "Full second harmonic and drive: the line is still there on a laptop or a phone."),
    ("Glide Sub / Long Slide", s(12, 0.08, 4000, 320, 0.2, 0.25, 600, 300, 60, 400, 0.3),
     ["deep", "smooth", "evolving", "mono"], ["hypnotic", "minimal", "techno"], ["intro", "breakdown"], 3,
     "Hold one note, press the next and keep it held: a slow long slide."),
]


def tabelle():
    liste = []
    for name, werte, *rest in LISTE:
        werte = dict(werte)
        werte["Level"] = PEGEL.get(name, 0.0)
        liste.append((name, werte, *rest))
    return {"glide-sub": ("bass", "sub", liste)}


if __name__ == "__main__":
    schreibe_presets(tabelle(), DATUM, "Glide Sub factory preset (build_glide_sub.py). Measured on renders, not heard yet.")
