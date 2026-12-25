#!/usr/bin/env python3
"""Writes the factory presets of the Ping device into ui/presets/factory/modular/. Every preset names one job; all knobs are written out.
Values are physical units of the knobs (Hz, s, ms, ct, st, dB, 0..1) and option numbers for Ratio and Echo time.
Usage:  python3 build_ping_presets.py   then   node ui/presets/tool.ts bauen   (from djk/) to regenerate presets/register.json.
"""
from build_ping import K
from presets_basis import schreibe_presets

DATUM = "2026-12-24T00:00:00.000Z"

HALF, UNISON, ROOT2, TWICE, BELL, SEVEN_HALF, GLASS, METAL = range(8)      # Ratio
E8, E316, E4, E38 = range(4)                                                # Echo time

# Level per preset in dB: eight presets read the project level on the loudness phrase (C3 and C4 held 2 s, velocity 100). Wood Block and
# Metal Tick are too short for that rule and are trimmed by their peak instead (listed with a reason in lautheit.json).
PEGEL = {"Ping / Wood Block": 3.0, "Ping / Bongo": 0.0, "Ping / Log Drum": -2.5, "Ping / Mallet": -4.5, "Ping / Minimal Blip": 3.0,
         "Ping / Hypno Ride": -2.5, "Ping / Glass Bleep": -7.0, "Ping / Metal Tick": 4.0, "Ping / Dub Drop": -3.0, "Ping / Sub Knock": -1.0}

GRUND = {name: wert for _, _, name, _, _, _, _, wert, _ in K}


def s(**w):
    """GRUND with changes, by the short keys of the knobs."""
    kurz = {key: name for _, key, name, *_ in K}
    out = dict(GRUND)
    for k, v in w.items():
        out[kurz[k]] = v
    return out


# graph -> (art, unterart, [(name, {knob name: value}, charakter, genre, einsatz, energie, text)])
HOLZ = [
    ("Ping / Wood Block", s(tone=9000, index=0.42, fold=0.0, decay=0.09, body=0.35, drift=0.15, space=0.06, ratio=ROOT2, detune=0,
                            idec=0.012, strike=4, click=0.45, knock=3, pitch=12),
     ["dry", "tight", "punchy"], ["techno", "minimal", "tech_house", "hypnotic"], ["intro", "drop"], 3,
     "Dry hard wood block, a very short inharmonic knock: play it between the hats and let velocity make the accents."),
    ("Ping / Bongo", s(tone=3200, index=0.3, fold=0.0, decay=0.2, body=0.75, drift=0.3, space=0.1, ratio=UNISON, detune=18, idec=0.03,
                       strike=6, click=0.3, knock=7),
     ["warm", "punchy", "dry"], ["tech_house", "house", "minimal", "techno"], ["drop", "build"], 3,
     "Tuned hand drum with a short fall in pitch: write two or three notes a fourth apart and accent them."),
    ("Ping / Log Drum", s(tone=2400, index=0.38, fold=0.12, decay=0.5, body=0.7, drift=0.2, space=0.14, ratio=TWICE, detune=9, idec=0.04,
                          strike=9, click=0.2, knock=2, pitch=-12),
     ["warm", "deep", "dark"], ["deep_house", "downtempo", "dnb", "hypnotic"], ["intro", "breakdown", "drop"], 2,
     "A low hollow log: an octave under the keys, woody and round, for slow tuned percussion lines."),
]
FIGUREN = [
    ("Ping / Mallet", s(tone=4500, index=0.34, fold=0.0, decay=0.9, body=0.6, drift=0.12, space=0.22, ratio=SEVEN_HALF, detune=0, idec=0.02,
                        strike=8, click=0.12, etime=E316, fb=0.35),
     ["warm", "soft", "clean"], ["minimal", "deep_house", "ambient", "downtempo"], ["intro", "breakdown"], 2,
     "Soft mallet on wooden bars for melodies and two-note figures; harder notes ring brighter and longer."),
    ("Ping / Minimal Blip", s(tone=6000, index=0.3, fold=0.3, decay=0.16, body=0.2, drift=0.25, space=0.25, ratio=TWICE, detune=3, idec=0.05,
                              strike=12, click=0.0, pitch=12, etime=E316, fb=0.45),
     ["tight", "clean", "bright"], ["minimal", "hypnotic", "techno", "tech_house"], ["drop"], 3,
     "Short folded blip with a dotted echo: one note, sixteenths, and ride Fold and Decay slowly."),
    ("Ping / Hypno Ride", s(tone=1800, index=0.45, fold=0.4, decay=0.35, open=0.16, body=0.35, drift=0.45, space=0.28, ratio=UNISON,
                            detune=7, idec=0.25, strike=14, click=0.05, etime=E316, fb=0.55),
     ["dark", "evolving", "wet"], ["hypnotic", "techno", "minimal", "acid"], ["build", "drop"], 4,
     "One-note figure that lives from velocity: open Tone, Index, Fold or Open over 32 bars and the wood turns into a voice."),
]
GLAS = [
    ("Ping / Glass Bleep", s(tone=14000, index=0.4, fold=0.0, decay=1.1, body=0.45, drift=0.15, space=0.4, ratio=SEVEN_HALF, detune=12,
                             idec=0.5, strike=8, click=0.05, pitch=12, etime=E38, fb=0.5),
     ["bright", "wide", "airy", "wet"], ["hypnotic", "minimal", "ambient", "trance"], ["intro", "breakdown", "build"], 2,
     "Clear glassy bleep with long echoes; sparse hits over a bar, for the space between kick and hats."),
    ("Ping / Metal Tick", s(tone=16000, index=0.62, fold=0.2, decay=0.07, body=0.0, drift=0.5, space=0.1, ratio=METAL, detune=40,
                            idec=0.2, strike=3, click=0.5, pitch=19, etime=E8, fb=0.3),
     ["metallic", "bright", "tight", "thin"], ["techno", "schranz", "hard_techno", "minimal"], ["drop", "build"], 4,
     "Short inharmonic tick for hard sets that sits above the hats, a little different on every hit."),
    ("Ping / Dub Drop", s(tone=1400, index=0.28, fold=0.22, decay=0.3, body=0.5, drift=0.3, space=0.6, ratio=TWICE, detune=5, idec=0.09,
                          strike=10, click=0.1, knock=19, etime=E38, fb=0.66),
     ["dark", "wet", "deep"], ["dnb", "dub", "jungle", "techno"], ["breakdown", "drop"], 3,
     "A dark falling drip into long echoes: one hit every bar or two over drum and bass at 170."),
    ("Ping / Sub Knock", s(tone=900, index=0.34, fold=0.1, decay=0.25, body=0.9, drift=0.08, space=0.0, ratio=HALF, detune=0, idec=0.02,
                           strike=8, click=0.2, knock=24, pitch=-24),
     ["deep", "punchy", "mono", "dry"], ["techno", "minimal", "dnb", "hypnotic"], ["drop"], 4,
     "A tuned low knock two octaves down: a rolling bass pulse between the kicks, mono and dry."),
]

if __name__ == "__main__":
    for liste in PEGEL:
        assert any(liste == p[0] for p in HOLZ + FIGUREN + GLAS)
    gruppen = [("percussion", "conga", HOLZ), ("pluck", "mallet", FIGUREN[:1]), ("pluck", "synth", FIGUREN[1:] + GLAS)]
    for art, unterart, liste in gruppen:
        eintraege = [(n, {**w, "Level": PEGEL[n]}, *rest) for n, w, *rest in liste]
        schreibe_presets({"ping": (art, unterart, eintraege)}, DATUM, "Factory preset of the Ping device; measured offline, not heard by a person.")
