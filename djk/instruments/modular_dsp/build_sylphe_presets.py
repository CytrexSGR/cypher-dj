#!/usr/bin/env python3
"""Writes the ten factory presets of `synth-sylphe` (Sylphe).

    python3 build_sylphe_presets.py     # writes ../../ui/presets/factory/modular/synth-sylphe-*.preset.json

Each preset gives its knobs by id (see the knob table K of build_sylphe.py) in the units of that table; a selector is given as its option
index (`src`: 0 file, 1 vowels, 2 noise; `shape`: 0 tukey, 1 trapezoid, 2 raised cosine; `freeze`: 0 / 1). Everything else stays at the
default. The file holds all knobs normalised 0..1, so a later change of a default cannot change a preset. The presets that use the file
play the starter sample `orchester-schlag-schichten.f32` (three detuned slices of an orchestral hit, 0.6 s each: position 0..1 runs over
them). They are measured by render (`examples/preset_messung.rs`: peak, RMS, DC, finite; `examples/lautheit_messung.rs`: LUFS, true peak, crest, octave bands) and by the knob analyser.
Level: the presets sit at about -20 LUFS (BS.1770, phrase of tests/sylphe_pegel.rs), the median of the synth-hydra presets, with the output limiter of the graph (ceiling -1.5 dBFS) taking only the grain peaks.
"""
import json
import math
import pathlib

from build_sylphe import K, KK, OPTIONEN, NAME, SRC_TRIM

from presets_basis import slug

ZIEL = pathlib.Path(__file__).resolve().parents[2] / "ui" / "presets" / "factory" / "modular"
NOTIZ = "Level matched to synth-hydra by render (2026-12-03): about -20 LUFS on the test phrase, output limiter at -1.5 dBFS."
# Level of each preset as a factor on the value in the table, from `lautheit_tabelle --presets` (lautheit.json rule); {} = none
PEGEL_FAKTOR = {"Drift Scan": 2.0654, "Dust Texture": 0.7763, "Frozen Choir": 1.5136, "Glass Shimmer": 2.2131, "Grain Pluck": 0.9886, "Low Rumble": 0.7674, "Orchestra Cloud": 1.9275, "Rhythmic Stutter": 1.0715, "Slow Bloom": 2.3442, "Vowel Swarm": 0.8414}


def norm(kid, wert):
    _, _, _, lo, hi, log, *_ = KK[kid]
    if kid in OPTIONEN:
        return wert / (len(OPTIONEN[kid]) - 1)
    assert lo <= wert <= hi, (kid, wert)
    return (math.log(wert / lo) / math.log(hi / lo)) if log else (wert - lo) / (hi - lo)


def vorgabe(kid):
    return norm(kid, KK[kid][6])


# name, overrides by knob id, (art, unterart, charakter, genre, einsatz, energie), text
P = [
    ("Orchestra Cloud",
     {"src": 0, "pos": 0.25, "scan_d": 0.2, "scan_r": 0.12, "size": 140, "dens": 28, "edge": 0.3, "j_pos": 0.06, "j_pan": 0.8, "j_int": 0.4,
      "a": 1.2, "r": 2.5, "cut": 5000, "f_env": 6, "m_dens": 1, "vol": 0.1912},
     ("pad", "granular", ["warm", "wide", "evolving"], ["ambient", "progressive"], ["intro", "breakdown"], 1),
     "Slow pad from the orchestral hit: long grains scan the three detuned slices and spread wide over the stereo field."),
    ("Glass Shimmer",
     {"src": 0, "pos": 0.2, "scan_d": 0.3, "scan_r": 0.2, "size": 45, "dens": 90, "coarse": 12, "j_pit": 25, "j_pos": 0.08, "j_pan": 0.9,
      "a": 0.8, "r": 3, "cut": 9000, "f_env": 0, "shape": 2, "m_dens": 1, "vol": 0.2358},
     ("pad", "atmosphere", ["bright", "airy", "wide"], ["ambient", "downtempo"], ["intro", "breakdown"], 2),
     "Bright cloud an octave up: short raised-cosine grains with a little pitch spread, band-limited so the top stays clean."),
    ("Frozen Choir",
     {"src": 1, "freeze": 1, "pos": 0.4, "scan_d": 0.1, "scan_r": 0.08, "size": 220, "dens": 22, "j_pos": 0.02, "j_pit": 12, "j_pan": 0.7,
      "a": 1.5, "r": 3.5, "cut": 4000, "f_env": 0, "m_dens": 1, "vol": 0.036},
     ("pad", "choir", ["smooth", "airy", "warm"], ["ambient", "progressive"], ["breakdown", "intro"], 1),
     "Vowel choir held in place: freeze keeps the vowel position, a little pitch spread makes the voices."),
    ("Rhythmic Stutter",
     {"src": 0, "pos": 0.1, "scan_d": 0, "size": 55, "dens": 8, "j_int": 0, "j_pos": 0, "j_pan": 0.2, "j_pit": 0, "shape": 1, "edge": 0.15,
      "a": 0.002, "d": 0.2, "s": 0.7, "r": 0.1, "cut": 6000, "f_env": 12, "m_dec": 0.15, "m_sus": 0, "m_dens": 0, "m_pos": 0, "vol": 0.3478},
     ("pluck", "synth", ["tight", "punchy", "bright"], ["techno", "tech_house"], ["drop", "build"], 4),
     "Stutter from fixed-interval trapezoid grains: eight regular grains per second, no jitter, the filter snaps on each key."),
    ("Dust Texture",
     {"src": 2, "size": 18, "dens": 14, "j_int": 1, "j_pan": 1, "j_pit": 300, "shape": 2, "a": 0.6, "r": 2, "cut": 7000, "f_env": 0, "m_dens": 1, "vol": 0.1565},
     ("pad", "granular", ["airy", "thin", "dry"], ["ambient", "idm"], ["intro", "transition"], 1),
     "Sparse noise grains at random intervals, pans and pitches: a crackling texture under the key pitch."),
    ("Drift Scan",
     {"src": 0, "pos": 0.5, "scan_d": 0.5, "scan_r": 0.5, "size": 80, "dens": 45, "j_pos": 0.03, "j_pan": 0.6,
      "a": 0.4, "r": 1.2, "cut": 3500, "f_env": 12, "m_pos": 0.3, "m_dens": 1, "vol": 0.3265},
     ("pad", "granular", ["evolving", "wide", "warm"], ["progressive", "downtempo"], ["build", "breakdown"], 2),
     "The position sweeps across all three slices of the sample once every two seconds; the mod envelope pushes it further on each key."),
    ("Low Rumble",
     {"src": 0, "pos": 0.15, "scan_d": 0.1, "scan_r": 0.1, "size": 260, "dens": 16, "coarse": -12, "j_pit": 15, "j_pan": 0.5, "shape": 2,
      "a": 1.0, "r": 3, "cut": 1400, "reso": 0.2, "f_env": 12, "m_dens": 1, "vol": 0.8298},
     ("pad", "drone", ["dark", "deep", "thick"], ["ambient", "techno"], ["intro", "mixdown"], 2),
     "Dark drone an octave down: long overlapping grains through a low filter that opens a little on each key."),
    ("Vowel Swarm",
     {"src": 1, "pos": 0.3, "scan_d": 0.6, "scan_r": 0.25, "size": 70, "dens": 60, "j_pit": 60, "j_pos": 0.1, "j_pan": 1, "j_int": 0.6,
      "a": 0.5, "r": 1.5, "cut": 5000, "f_env": 0, "m_dens": 1, "vol": 0.0401},
     ("pad", "choir", ["evolving", "wide", "bright"], ["trance", "progressive"], ["build", "breakdown"], 3),
     "A swarm of vowel grains: the vowel moves across the table while pitch and pan scatter every grain."),
    ("Grain Pluck",
     {"src": 0, "pos": 0.05, "scan_d": 0, "size": 25, "dens": 120, "j_pos": 0.02, "j_pan": 0.5, "shape": 1, "edge": 0.3,
      "a": 0.002, "d": 0.35, "s": 0, "r": 0.3, "cut": 2500, "f_env": 24, "m_dec": 0.25, "m_sus": 0, "m_dens": 0, "m_pos": 0, "vol": 0.3535},
     ("pluck", "synth", ["bright", "tight", "thin"], ["house", "idm"], ["drop", "intro"], 3),
     "Short pluck from a dense stream of 25 ms trapezoid grains that dies within a third of a second."),
    ("Slow Bloom",
     {"src": 0, "pos": 0.6, "scan_d": 0.15, "scan_r": 0.06, "size": 180, "dens": 35, "edge": 0.2, "coarse": 7, "j_pit": 8, "j_pan": 0.9,
      "a": 3, "d": 1, "s": 0.9, "r": 5, "cut": 3000, "f_env": 18, "m_dec": 3, "m_sus": 0.5, "m_dens": 3, "m_pos": 0.1, "vol": 0.3484},
     ("pad", "atmosphere", ["smooth", "warm", "wide"], ["ambient", "downtempo"], ["intro", "outro"], 1),
     "Pad that blooms over three seconds: a fifth up, long grains, the mod envelope thickens the cloud as the filter opens."),
]


def main():
    ZIEL.mkdir(parents=True, exist_ok=True)
    slugs = set()
    for name, ue, (art, unter, char, genre, eins, en), text in P:
        assert set(ue) <= set(KK), set(ue) - set(KK)
        assert 10 <= len(text) <= 160, (name, len(text))
        slug = f"{NAME}-" + name.lower().replace(" ", "-")
        assert slug not in slugs, slug
        slugs.add(slug)
        # The vol values in the table were matched by render before the graph got a level trim per source (SRC_TRIM): dividing by the trim
        # keeps each preset exactly as loud as it was (vowel and noise presets would otherwise drop by up to 22 dB).
        ue = dict(ue, vol=ue["vol"] / SRC_TRIM[ue.get("src", 0)] * PEGEL_FAKTOR.get(name, 1.0))
        werte = {f"knob{k[0]}": round(norm(k[1], ue[k[1]]) if k[1] in ue else vorgabe(k[1]), 5) for k in K}
        doc = {"schema": 1, "name": name, "geraet_typ": "instrument", "geraet": "baukasten", "graph": NAME, "werte": werte,
               "beschreibung": {"art": art, "unterart": unter, "charakter": char, "genre": genre, "einsatz": eins, "energie": en, "text": text},
               "tags": [NAME, "granular"], "notiz": NOTIZ,
               "angelegt": "2026-12-03T00:00:00.000Z", "geaendert": "2026-12-03T00:00:00.000Z"}
        (ZIEL / f"{slug}.preset.json").write_text(json.dumps(doc, indent=1, ensure_ascii=False) + "\n")
    print(len(slugs), "presets in", ZIEL)


if __name__ == "__main__":
    main()
