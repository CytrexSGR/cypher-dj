#!/usr/bin/env python3
"""Writes the three factory presets of the Chaos Filter (fx-filter-chaos) into ui/presets/factory/modular/.
Settings are given in physical units (Hz, semitones, 0..1) and turned into knob positions with the ranges of the graph in demos/.
Usage:  python3 build_filter_chaos_presets.py   then   node ui/presets/tool.ts bauen   (from djk/) to regenerate presets/register.json.
"""
import json
import pathlib

from build_multitap_presets import DATUM
from presets_basis import AUS, knopf_von

HIER = pathlib.Path(__file__).parent
GERAET = "fx-filter-chaos"

# knob names of the graph, in physical units: Rate (Hz-like, 1 = about 1.5 swings per second), Depth (semitones of cutoff movement),
# Cutoff (Hz), Resonance, Mix, Stereo (0 = both sides move together, 1 = two different curves)
BASIS = {"Rate": 1.0, "Depth": 18, "Cutoff": 800, "Resonance": 0.3, "Mix": 1.0, "Stereo": 0.5}

# (name, changes to BASIS, charakter, genre, einsatz, energie, text)
P = [
    ("Chaos Filter / slow drift", {"Rate": 0.15, "Depth": 14, "Cutoff": 600, "Resonance": 0.2, "Stereo": 0.7},
     ["soft", "evolving", "wide"], ["deep_house", "downtempo", "ambient"], ["intro", "breakdown"], 2,
     "The cutoff drifts around 600 Hz over many seconds and never takes the same path twice, the two sides float apart; for pads and slow bass."),
    ("Chaos Filter / roaming bass", {"Rate": 1.0, "Depth": 20, "Cutoff": 700, "Resonance": 0.35, "Stereo": 0.3},
     ["deep", "evolving", "thick"], ["techno", "tech_house", "dnb"], ["build", "drop"], 3,
     "About one swing per second, the cutoff roams two octaves around 700 Hz with some resonance: a bass line that opens and closes without a pattern."),
    ("Chaos Filter / nervous", {"Rate": 7.0, "Depth": 26, "Cutoff": 1400, "Resonance": 0.45, "Mix": 0.85, "Stereo": 1.0},
     ["aggressive", "bright", "dirty"], ["electro", "breaks", "idm"], ["drop", "transition"], 4,
     "A fast attractor, 26 semitones deep around 1.4 kHz, resonant, each side with its own curve and 15 % dry: a jittery filter that never settles."),
]


def slug(name):
    return name.split(" / ")[1].lower().replace(" ", "-")


def main():
    g = json.load(open(HIER / "demos" / f"{GERAET}.json"))
    reglers = {k["nr"]: k for k in g["knoten"] if k["art"] == "regler"}
    namen = {v: int(k) for k, v in g["regler_namen"].items()}
    for name, aender, charakter, genre, einsatz, energie, text in P:
        assert len(text) <= 160, (name, len(text))
        werte = {**BASIS, **aender}
        assert set(werte) == set(namen), (name, werte)
        d = {
            "schema": 1, "name": name, "geraet_typ": "instrument", "geraet": "baukasten", "graph": GERAET,
            "werte": {f"knob{namen[n]}": knopf_von(reglers[namen[n]], v) for n, v in werte.items()},
            "beschreibung": {"art": "filter", "unterart": "sweep", "charakter": charakter, "genre": genre, "einsatz": einsatz,
                             "energie": energie, "text": text},
            "tags": [GERAET],
            "notiz": "Set by the knob ranges of the graph (2026-12-08); auditioned by the owner 2026-12-16 (Hoerbank).",
            "angelegt": DATUM, "geaendert": DATUM,
        }
        (AUS / f"{GERAET}-{slug(name)}.preset.json").write_text(json.dumps(d, indent=1, ensure_ascii=False) + "\n")
        print("wrote", name)


if __name__ == "__main__":
    main()
