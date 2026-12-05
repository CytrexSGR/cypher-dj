#!/usr/bin/env python3
"""Writes the three factory presets of Rotor (fx-rotor) into ui/presets/factory/modular/.
Settings are given in physical units (selectors as their knob position, index / 8 for the nine shapes of Mod Source) and turned into knob
positions with the ranges of the graph in demos/.
Usage:  python3 build_rotor_presets.py   then   node ui/presets/tool.ts bauen   (from djk/) to regenerate presets/register.json.
"""
import json
import math
import pathlib

from build_multitap_presets import DATUM

HIER = pathlib.Path(__file__).parent
AUS = HIER.parent.parent / "ui" / "presets" / "factory" / "modular"
GERAET = "fx-rotor"

# knob names of the graph; Mod Source as index / 8: Sine 0, Triangle 1, Peak 2, Random 3, Ramp 4, Square 5, S&H 6, Envelope 7, ADSR 8
BASIS = {"Mix": 0.9, "Type": 0, "Rotor Speed": 0.8, "Horn Speed": 6.5, "Balance": 0.0, "Hicut": 9565.0, "Mod Amount": 0.2, "Mod Rate": 1.0,
         "Mod Source": 0, "Slow": 0, "Brake": 0, "Retrigger": 0}

# (name, changes to BASIS, unterart, charakter, genre, einsatz, energie, text)
P = [
    ("Rotor / chorale", {"Rotor Speed": 0.7, "Horn Speed": 0.8, "Hicut": 12000.0, "Mod Amount": 0.1, "Mix": 0.9},
     "vibrato", ["warm", "smooth", "wide"], ["deep_house", "ambient", "downtempo"], ["intro", "breakdown"], 2,
     "Slow rotation, rotor 0.7 Hz and horn 0.8 Hz, balanced, a light speed drift; the slow position of an organ cabinet."),
    ("Rotor / fast spin", {"Rotor Speed": 5.7, "Horn Speed": 6.7, "Balance": 0.1, "Mod Amount": 0.15, "Mod Source": 1 / 8, "Mod Rate": 0.25,
                           "Hicut": 8000.0, "Mix": 0.95},
     "tremolo", ["wide", "punchy", "bright"], ["house", "disco", "garage"], ["build", "drop"], 4,
     "Fast rotation, rotor 5.7 Hz and horn 6.7 Hz, both speeds drifting slowly from a triangle; the fast position, a shimmering swirl."),
    ("Rotor / envelope swirl", {"Type": 1, "Rotor Speed": 1.5, "Horn Speed": 4.5, "Balance": 0.3, "Mod Source": 7 / 8, "Mod Amount": 0.7,
                                "Mod Rate": 1.5, "Hicut": 6000.0, "Mix": 0.8},
     "tremolo", ["airy", "evolving", "dark"], ["progressive", "downtempo", "idm"], ["transition", "build"], 3,
     "Giant cabinet, horn favoured, both speeds follow the playing level: loud notes spin up, quiet passages slow down."),
]


def knopf(r, v):
    """Inverse of the regler mapping of a knob without a centre value: linear, or geometric when `log` (min may be above max)."""
    lo, hi = r["min"], r["max"]
    t = math.log(v / lo) / math.log(hi / lo) if r.get("log") else (v - lo) / (hi - lo)
    assert -1e-9 <= t <= 1 + 1e-9, (r["id"], v)
    return round(min(max(t, 0.0), 1.0), 4)


def slug(name):
    return name.split(" / ")[1].lower().replace(" ", "-")


def main():
    g = json.load(open(HIER / "demos" / f"{GERAET}.json"))
    reglers = {k["nr"]: k for k in g["knoten"] if k["art"] == "regler"}
    namen = {v: int(k) for k, v in g["regler_namen"].items()}
    for name, aender, unterart, charakter, genre, einsatz, energie, text in P:
        assert len(text) <= 160, (name, len(text))
        werte = {**BASIS, **aender}
        assert set(werte) == set(namen), (name, werte)
        d = {
            "schema": 1, "name": name, "geraet_typ": "instrument", "geraet": "baukasten", "graph": GERAET,
            "werte": {f"knob{namen[n]}": knopf(reglers[namen[n]], v) for n, v in werte.items()},
            "beschreibung": {"art": "modulation", "unterart": unterart, "charakter": charakter, "genre": genre, "einsatz": einsatz,
                             "energie": energie, "text": text},
            "tags": [GERAET],
            "notiz": "Set by the knob ranges of the graph, not yet heard (2026-12-05).",
            "angelegt": DATUM, "geaendert": DATUM,
        }
        (AUS / f"{GERAET}-{slug(name)}.preset.json").write_text(json.dumps(d, indent=1, ensure_ascii=False) + "\n")
        print("wrote", name)


if __name__ == "__main__":
    main()
