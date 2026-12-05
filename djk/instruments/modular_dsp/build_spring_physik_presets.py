#!/usr/bin/env python3
"""Writes the three factory presets of the Cypher Spring Lab device (fx-feder-physik) into ui/presets/factory/modular/.
Mix, Decay, Low Damp, High Damp and Tremolo Speed (free rate) are given in physical units and turned into knob positions with the ranges of the
graph in demos/. Tension, Resonance, Tremolo Depth and Modulation are knob positions (0 .. 1). Springs (1, 2, 3), Tank (Small, Large), Tremolo
Position (Pre, Post) and Tempo Sync (Off, Sync) are switch positions; with Tempo Sync on, Tremolo Speed is given as the note length it picks.
Usage:  python3 build_spring_physik_presets.py   then   node ui/presets/tool.ts bauen   (from djk/) to regenerate presets/register.json.
"""
import json
import math
import pathlib

HIER = pathlib.Path(__file__).parent
AUS = HIER.parent.parent / "ui" / "presets" / "factory" / "modular"
DATUM = "2026-12-05T00:00:00.000Z"
GERAET = "fx-feder-physik"

# knob name -> the range node that carries its physical unit
PHYSIK = {"Mix": "mix", "Decay": "decay", "Low Damp": "low", "High Damp": "hoch", "Tremolo Speed": "rate"}
POSITION = ("Tension", "Resonance", "Tremolo Depth", "Modulation")
SCHALTER = {"Springs": {"1": 0.0, "2": 0.5, "3": 1.0}, "Tank": {"Small": 0.0, "Large": 1.0}, "Tremolo Position": {"Pre": 0.0, "Post": 1.0},
            "Tempo Sync": {"Off": 0.0, "Sync": 1.0}}
# note lengths a synced Tremolo Speed can pick, in the order of the rate section (1/16 note to four bars)
NOTEN = ["1/16", "1/8", "1/4", "1/2", "1 bar", "2 bars", "4 bars"]


def note(text):
    """Knob position that makes the synced modulator pick the note length `text` (the graph maps position p to (0.125 + 0.875 p) * 7 rounded)"""
    return round(((NOTEN.index(text) + 1) / 7 - 0.125) / 0.875, 4)


def knopf_von(reglerknoten, wert):
    """Inverse of the regler mapping (centre value at 0.5, each half linear or geometric)."""
    lo, hi, log = reglerknoten["min"], reglerknoten["max"], bool(reglerknoten.get("log"))
    mitte = reglerknoten.get("mitte", (lo + hi) / 2 if not log else math.sqrt(lo * hi))
    if wert == mitte:
        return 0.5
    von, bis, off, span = (lo, mitte, 0.0, 0.5) if wert < mitte else (mitte, hi, 0.5, 0.5)
    t = math.log(wert / von) / math.log(bis / von) if log else (wert - von) / (bis - von)
    return round(off + span * min(max(t, 0.0), 1.0), 4)


# (name, values, charakter, genre, einsatz, energie, text)
LISTE = [
    ("Spring Lab / surf guitar",
     {"Mix": 0.4, "Decay": 2.5, "Tension": 0.6, "Springs": "3", "Low Damp": 120, "High Damp": 6500, "Resonance": 0.4, "Tremolo Depth": 0.5,
      "Tremolo Speed": 5, "Modulation": 0.1, "Tank": "Large", "Tremolo Position": "Pre", "Tempo Sync": "Off"},
     ["wet", "bright", "metallic"], ["garage", "breaks", "electro"], ["build", "drop"], 3,
     "Three springs in the large tank with a 5 Hz tremolo in front: the dripping surf sound, decay 2.5 s, resonance 40 %, mix 40 %."),
    ("Spring Lab / tight snare",
     {"Mix": 0.25, "Decay": 0.8, "Tension": 0.3, "Springs": "1", "Low Damp": 300, "High Damp": 4500, "Resonance": 0.5, "Tremolo Depth": 0,
      "Tremolo Speed": 2, "Modulation": 0, "Tank": "Small", "Tremolo Position": "Pre", "Tempo Sync": "Off"},
     ["wet", "tight", "metallic"], ["breaks", "electro", "dnb"], ["drop", "mixdown"], 3,
     "One spring in the small tank, decay 0.8 s, lows damped at 300 Hz and a metal peak at 4.5 kHz: a short boing behind a snare or a rim."),
    ("Spring Lab / pulsing wash",
     {"Mix": 0.5, "Decay": 4, "Tension": 0.5, "Springs": "2", "Low Damp": 150, "High Damp": 5000, "Resonance": 0.2, "Tremolo Depth": 0.7,
      "Tremolo Speed": "1/8", "Modulation": 0.4, "Tank": "Large", "Tremolo Position": "Post", "Tempo Sync": "Sync"},
     ["wet", "wide", "evolving"], ["ambient", "downtempo", "breaks"], ["breakdown", "transition"], 2,
     "Large tank, decay 4 s and a modulated tail, the tremolo behind the tank on the beat (eighth note, depth 70 %): a pulsing wash for chords."),
]


def slug(name):
    return name.lower().replace(" / ", "-").replace(" ", "-")


def main():
    g = json.load(open(HIER / "demos" / f"{GERAET}.json"))
    reglers = {k["id"]: k for k in g["knoten"] if k["art"] == "regler"}
    namen = {v: int(k) for k, v in g["regler_namen"].items()}
    for name, werte, charakter, genre, einsatz, energie, text in LISTE:
        assert len(text) <= 160, (name, len(text))
        assert set(werte) == set(namen), (name, set(namen) ^ set(werte))
        knobs = {}
        for n, v in werte.items():
            if n in SCHALTER:
                knobs[f"knob{namen[n]}"] = SCHALTER[n][v]
            elif n == "Tremolo Speed" and isinstance(v, str):
                knobs[f"knob{namen[n]}"] = note(v)
            elif n in POSITION:
                knobs[f"knob{namen[n]}"] = round(v, 4)
            else:
                knobs[f"knob{namen[n]}"] = knopf_von(reglers[PHYSIK[n]], v)
        d = {
            "schema": 1, "name": name, "geraet_typ": "instrument", "geraet": "baukasten", "graph": GERAET,
            "werte": dict(sorted(knobs.items(), key=lambda kv: int(kv[0][4:]))),
            "beschreibung": {"art": "reverb", "unterart": "spring", "charakter": charakter, "genre": genre, "einsatz": einsatz,
                             "energie": energie, "text": text},
            "tags": [GERAET],
            "notiz": "Set by the knob ranges of the graph, not yet heard (2026-12-05).",
            "angelegt": DATUM, "geaendert": DATUM,
        }
        (AUS / f"{GERAET}-{slug(name.split(' / ')[1])}.preset.json").write_text(json.dumps(d, indent=1, ensure_ascii=False) + "\n")
        print("wrote", name, knobs)


if __name__ == "__main__":
    main()
