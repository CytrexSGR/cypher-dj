#!/usr/bin/env python3
"""Writes the factory presets of `synth-golem` (Golem).

    python3 build_golem_presets.py     # writes ../../ui/presets/factory/modular/synth-golem-*.preset.json

Each preset gives its knobs by id (see the knob table K of build_golem.py) in the units of that table; a selector is given as its option
index (`obj`: 0 String .. 7 Plate; `exc`: 0 Strike, 1 Bow, 2 Breath). Everything else stays at the default. The file holds all knobs
normalised 0..1, so a later change of a default cannot change a preset.
Level: `vol` is the Volume default times the square root of PEGEL_FAKTOR, the factor from `lautheit_tabelle --presets` (rule of
docs/presets/LAUTHEIT.md: phrase at -21.4 LUFS +-1.5 dB, chord at velocity 127 at most -3 dBFS). A preset that the owner had reworked
after a listening bench carries its new knobs in the table and its remark and date in UEBERARBEITET.
The shipped files are the reference: tests/test_golem_presets.py holds this generator to them byte for byte.
"""
import json
import math
import pathlib

from build_golem import K, KK, OPTIONEN, NAME, VOL_VORGABE

from presets_basis import slug

ZIEL = pathlib.Path(__file__).resolve().parents[2] / "ui" / "presets" / "factory" / "modular"
NOTIZ = "Level matched by render (2026-12-15): about -21.4 LUFS on the test phrase, chord peak below -3 dBFS."
# Level of each preset as a factor on the amplitude gain of the Volume default (the knob is a squared curve: vol = default x sqrt(factor)),
# from `lautheit_tabelle --presets` (each factor times the linear deviation of its row, repeated until the row is on its aim); {} = none.
# The four short struck presets (Kalimba, Membrane Tom, Palm Mute, Steel Bar Bass) aim 0.8 dB under the target: the rest of the level
# they cannot have without squashing the first milliseconds further (the peak control of build_golem.py works above -9 dBFS).
# Membrane Tom is an exception to that aim: a tom is its attack, so its volume stops at 0.46 (factor 5.29), where the peak control takes at
# most 1 dB off the first 50 ms (0.76 dB measured on C2, C3, C4 at velocity 0.6 and 1.0); the loudness deficit is an exception in lautheit.json.
PEGEL_FAKTOR = {"Bowed Cello": 2.0, "Breath Pipe": 1.3803, "Glass Harp": 0.9016, "Harp": 0.9226, "Kalimba": 5.0421, "Marimba Hall": 2.0, "Membrane Tom": 5.29, "Nylon Guitar": 1.777, "Palm Mute": 11.2282, "Plate Shimmer": 2.0, "Singing Bowl": 1.7378, "Steel Bar Bass": 9.7037, "Steel Guitar": 1.0839, "Tuned Bell": 3.24, "Vibraphone": 1.6434}
# Reworked after the listening bench: {name: (appended to the note, date of the change)}. The text is the one in the shipped file.
UEBERARBEITET = {
    "Tuned Bell": ("Überarbeitet 2026-12-16 nach Hörbank (gewollt, nicht gekonnt): Glocken klingen zu lang (Decay 0,8, Release 3 s): beim nächsten "
                   "Akkord ist der vorige nur 14-16 dB leiser, die Akkorde überlagern sich zu Tiefmitten-Brei (85 % bei 200-500 Hz, Ausklang über 6 s) "
                   "-> Decay 0,80 -> 0,55, Release 3,0 -> 0,73 s, Volume 0,29 -> 0,36 (Ausgleich für den kürzeren Ausklang).",
                   "2026-12-16T16:00:00.000Z"),
}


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
    ("Nylon Guitar",
     {"obj": 0, "exc": 0, "hard": 0.3, "pos": 0.2, "decay": 0.6, "damp": 0.5, "noise": 0.15, "c_mix": 0.3, "chorus": 0.1},
     ("pluck", "string", ["warm", "soft", "clean"], ["downtempo", "ambient"], ["intro", "breakdown"], 2),
     "Nylon string guitar: a soft thumb pick near the sound hole and a warm wooden body behind it."),
    ("Steel Guitar",
     {"obj": 0, "exc": 0, "hard": 0.75, "pos": 0.16, "decay": 0.75, "damp": 0.3, "noise": 0.3, "c_mix": 0.6, "c_mat": 0.6, "chorus": 0.2, "width": 0.6},
     ("pluck", "string", ["bright", "clean", "wide"], ["downtempo", "deep_house"], ["intro", "drop"], 2),
     "Steel string acoustic guitar: a hard pick near the bridge, a long ring and a big wooden body."),
    ("Palm Mute",
     {"obj": 0, "exc": 0, "hard": 0.4, "pos": 0.12, "decay": 0.22, "damp": 0.9, "noise": 0.3, "c_mix": 0.4, "r": 0.2, "chorus": 0},
     ("pluck", "string", ["dry", "tight", "deep"], ["techno", "electro"], ["drop", "mixdown"], 3),
     "Guitar string muted with the palm: a dull, short chug that stays tight under other parts."),
    ("Harp",
     {"obj": 1, "exc": 0, "hard": 0.5, "pos": 0.25, "decay": 0.85, "damp": 0.3, "noise": 0.1, "c_mix": 0.5, "c_mat": 0.7, "chorus": 0.3, "width": 0.8, "r": 1.5},
     ("pluck", "string", ["airy", "wide", "smooth"], ["ambient", "downtempo"], ["intro", "breakdown"], 1),
     "Concert harp: a long, clean string with the soundboard of a harp, plucked with the fingertip."),
    ("Marimba Hall",
     {"obj": 3, "exc": 0, "hard": 0.4, "pos": 0.25, "decay": 0.7, "damp": 0.3, "c_mix": 0.5, "c_amt": 0.5, "c_mat": 0.7, "chorus": 0.3, "width": 0.7},
     ("keys", "mallet", ["warm", "wide", "soft"], ["deep_house", "downtempo"], ["intro", "mixdown"], 2),
     "Wooden bars struck with a soft mallet, a large resonant body adds a hall-like bloom."),
    ("Vibraphone",
     {"obj": 2, "exc": 0, "hard": 0.45, "pos": 0.25, "decay": 0.85, "damp": 0.15, "inh": 0.5, "c_mix": 0.3, "c_mat": 0.7, "chorus": 0.35, "width": 0.8, "r": 2.5},
     ("keys", "mallet", ["airy", "wide", "smooth"], ["downtempo", "ambient"], ["intro", "breakdown"], 2),
     "Metal bars with a long singing ring and a touch of chorus for the motor tremolo."),
    ("Kalimba",
     {"obj": 2, "exc": 0, "coarse": 12, "inh": 0.8, "hard": 0.8, "pos": 0.2, "decay": 0.45, "damp": 0.4, "c_mix": 0.25, "r": 0.5, "chorus": 0.2},
     ("pluck", "mallet", ["bright", "clean", "tight"], ["deep_house", "downtempo", "minimal"], ["intro", "drop"], 2),
     "Tuned metal tines plucked with a thumb: short, bright and clean, an octave up."),
    ("Steel Bar Bass",
     {"obj": 2, "exc": 0, "coarse": -12, "inh": 0.6, "hard": 0.5, "pos": 0.3, "decay": 0.4, "damp": 0.5, "c_mix": 0, "r": 0.4, "cut": 3500, "chorus": 0},
     ("bass", "pluck", ["deep", "tight", "mono"], ["deep_house", "downtempo"], ["drop", "mixdown"], 3),
     "Struck steel bar an octave down: a round pluck bass that dies away in half a second."),
    ("Tuned Bell",
     {"obj": 4, "exc": 0, "hard": 0.5, "pos": 0.6, "decay": 0.55, "damp": 0.25, "inh": 1.0, "c_mix": 0.2, "r": 0.02 * 400 ** 0.6, "chorus": 0.2},
     ("keys", "bell", ["metallic", "transparent", "wide"], ["ambient", "downtempo"], ["intro", "transition"], 2),
     "Church style bell cast to a tuned profile with hum, prime, tierce and nominal: chords stay in tune."),
    ("Glass Harp",
     {"obj": 5, "exc": 1, "size": 0.2, "inh": 0.8, "pos": 0.4, "hard": 0.5, "decay": 0.8, "damp": 0.3, "a": 0.3, "r": 2.5, "chorus": 0.35, "width": 0.7},
     ("pad", "atmosphere", ["airy", "smooth", "transparent"], ["ambient", "downtempo"], ["intro", "breakdown"], 1),
     "Bowed glass: the sound fades in slowly as the bow takes hold and rings long after the key is released."),
    ("Singing Bowl",
     {"obj": 5, "exc": 1, "size": -0.2, "inh": 0.5, "pos": 0.5, "hard": 0.4, "decay": 0.85, "damp": 0.2, "c_mix": 0.2, "a": 0.8, "r": 4, "vib": 8, "chorus": 0.3, "width": 0.7},
     ("pad", "drone", ["deep", "airy", "smooth"], ["ambient", "downtempo"], ["intro", "outro"], 1),
     "Glass bowl rubbed slowly with a mallet: a drone that blooms, with a breath of beating."),
    ("Breath Pipe",
     {"obj": 0, "exc": 2, "pos": 0.5, "hard": 0.5, "noise": 0.3, "decay": 0.5, "damp": 0.5, "c_mix": 0, "vib": 15, "a": 0.05, "r": 0.4, "cut": 7000},
     ("lead", "mono", ["airy", "soft", "dry"], ["ambient", "downtempo"], ["intro", "breakdown"], 2),
     "Airy pipe tone: breath noise shaped by the string, with a touch of turbulence."),
    ("Bowed Cello",
     {"obj": 0, "exc": 1, "coarse": -12, "pos": 0.15, "hard": 0.6, "decay": 0.7, "damp": 0.35, "c_mix": 0.2, "vib": 25, "a": 0.08, "r": 1.0, "cut": 6500},
     ("pad", "strings", ["warm", "thick", "smooth"], ["ambient", "progressive"], ["intro", "breakdown"], 2),
     "String driven by a bow with a little rosin noise, an octave down; the mod wheel adds vibrato."),
    ("Membrane Tom",
     {"obj": 6, "exc": 0, "size": 0.2, "inh": 1.0, "hard": 0.3, "pos": 0.5, "decay": 0.3, "damp": 0.6, "c_mix": 0.15, "r": 0.3, "coarse": -12},
     ("percussion", "tom", ["punchy", "dry", "deep"], ["techno", "electro"], ["drop", "build"], 3),
     "Struck membrane tuned low, short decay: play it on the keys for a pitched tom."),
    ("Plate Shimmer",
     {"c_mix": 0.1, "obj": 7, "exc": 1, "size": 0.3, "inh": 1.0, "pos": 0.35, "hard": 0.5, "decay": 0.85, "damp": 0.3, "a": 0.4, "r": 3.5, "chorus": 0.5, "width": 0.9, "cut": 9000},
     ("pad", "atmosphere", ["metallic", "wide", "evolving"], ["ambient", "idm"], ["intro", "breakdown"], 2),
     "Bowed metal plate: a slow swell of dense inharmonic partials, spread wide."),
]


def main():
    ZIEL.mkdir(parents=True, exist_ok=True)
    slugs = set()
    for name, ue, (art, unter, char, genre, eins, en), text in P:
        assert set(ue) <= set(KK), set(ue) - set(KK)
        assert 10 <= len(text) <= 160, (name, len(text))
        s = f"{NAME}-" + name.lower().replace(" ", "-")
        assert s not in slugs, s
        slugs.add(s)
        ue = dict(ue)
        ue["vol"] = ue.get("vol", VOL_VORGABE) * math.sqrt(PEGEL_FAKTOR.get(name, 1.0))
        assert ue["vol"] <= 0.9, (name, ue["vol"])
        werte = {f"knob{k[0]}": round(norm(k[1], ue[k[1]]) if k[1] in ue else vorgabe(k[1]), 5) for k in K}
        nachtrag, geaendert = UEBERARBEITET.get(name, ("", "2026-12-15T00:00:00.000Z"))
        doc = {"schema": 1, "name": name, "geraet_typ": "instrument", "geraet": "baukasten", "graph": NAME, "werte": werte,
               "beschreibung": {"art": art, "unterart": unter, "charakter": char, "genre": genre, "einsatz": eins, "energie": en, "text": text},
               "tags": [NAME, "physical-modeling"], "notiz": f"{NOTIZ} {nachtrag}".rstrip(),
               "angelegt": "2026-12-15T00:00:00.000Z", "geaendert": geaendert}
        (ZIEL / f"{s}.preset.json").write_text(json.dumps(doc, indent=1, ensure_ascii=False) + "\n")
    print(len(slugs), "presets in", ZIEL)


if __name__ == "__main__":
    main()
