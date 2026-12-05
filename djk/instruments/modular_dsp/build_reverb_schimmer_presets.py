#!/usr/bin/env python3
"""Writes the three factory presets of the Cypher Shimmer Hall device (fx-hall-schimmer) into ui/presets/factory/modular/.
Mix, Decay, Size and Delay are given in physical units and turned into knob positions with the ranges of the graph in demos/.
Pitch A, Pitch B, the three band levels, Feedback, Tempo Sync and Freeze are given as knob positions (0 .. 1); the two pitch selectors
hold eleven options, so option i sits at i / 10.
Usage:  python3 build_reverb_schimmer_presets.py   then   node ui/presets/tool.ts bauen   (from djk/) to regenerate presets/register.json.
"""
import json
import math
import pathlib

HIER = pathlib.Path(__file__).parent
AUS = HIER.parent.parent / "ui" / "presets" / "factory" / "modular"
DATUM = "2026-12-05T00:00:00.000Z"
GERAET = "fx-hall-schimmer"

# knob name -> the range node that carries its physical unit
PHYSIK = {"Mix": "mix", "Decay": "decay", "Size": "size", "Delay": "dly_ms"}
POSITION = ("Pitch A", "Pitch B", "Low Level", "Mid Level", "High Level", "Feedback", "Tempo Sync", "Freeze")
# pitch options in the order of the selector
OPTIONEN = ["-2 oct", "-oct-P5", "-1 oct", "-P5", "-P4", "Off", "P4", "P5", "1 oct", "oct+P5", "2 oct"]


def opt(text):
    return OPTIONEN.index(text) / 10


def knopf_von(reglerknoten, wert):
    """Inverse of the regler mapping (centre value at 0.5, each half linear or geometric)."""
    lo, hi, log = reglerknoten["min"], reglerknoten["max"], bool(reglerknoten.get("log"))
    mitte = reglerknoten.get("mitte", (lo + hi) / 2 if not log else math.sqrt(lo * hi))
    if wert == mitte:
        return 0.5
    von, bis, off, span = (lo, mitte, 0.0, 0.5) if wert < mitte else (mitte, hi, 0.5, 0.5)
    t = math.log(wert / von) / math.log(bis / von) if log else (wert - von) / (bis - von)
    return round(off + span * min(max(t, 0.0), 1.0), 4)


# (name, physical values and knob positions, charakter, genre, einsatz, energie, text)
LISTE = [
    ("Shimmer Hall / pad bloom",
     {"Mix": 0.4, "Decay": 10, "Size": 1.5, "Delay": 120, "Pitch A": opt("1 oct"), "Pitch B": opt("P5"), "Low Level": 0.35,
      "Mid Level": 0.5, "High Level": 0.6, "Feedback": 0.55, "Tempo Sync": 0, "Freeze": 0},
     ["wet", "airy", "evolving"], ["ambient", "progressive", "trance"], ["intro", "breakdown"], 3,
     "Long hall whose tail climbs in octaves and fifths: decay 10 s, size 1.5, feedback 55 %, mix 40 %, made for a held chord or a pad."),
    ("Shimmer Hall / breakdown rise",
     {"Mix": 0.5, "Decay": 6, "Size": 1.2, "Delay": 250, "Pitch A": opt("1 oct"), "Pitch B": opt("oct+P5"), "Low Level": 0.2,
      "Mid Level": 0.5, "High Level": 0.8, "Feedback": 0.8, "Tempo Sync": 1, "Freeze": 0},
     ["wet", "bright", "evolving"], ["trance", "progressive", "techno"], ["build", "transition"], 4,
     "Fast climbing shimmer for a build: octave and octave plus fifth, delay on a note value, feedback 80 %, highs up, mix 50 %."),
    ("Shimmer Hall / dark sub wash",
     {"Mix": 0.3, "Decay": 8, "Size": 2.0, "Delay": 300, "Pitch A": opt("-1 oct"), "Pitch B": opt("Off"), "Low Level": 0.7,
      "Mid Level": 0.45, "High Level": 0.15, "Feedback": 0.55, "Tempo Sync": 0, "Freeze": 0},
     ["wet", "dark", "thick"], ["ambient", "downtempo", "deep_house"], ["breakdown", "intro"], 2,
     "Tail that sinks an octave per round into a dark wash: decay 8 s, size 2, lows up, highs down, mix 30 %, made for a chord stab or a vocal."),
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
            knobs[f"knob{namen[n]}"] = round(v, 4) if n in POSITION else knopf_von(reglers[PHYSIK[n]], v)
        d = {
            "schema": 1, "name": name, "geraet_typ": "instrument", "geraet": "baukasten", "graph": GERAET,
            "werte": dict(sorted(knobs.items(), key=lambda kv: int(kv[0][4:]))),
            "beschreibung": {"art": "reverb", "unterart": "shimmer", "charakter": charakter, "genre": genre, "einsatz": einsatz,
                             "energie": energie, "text": text},
            "tags": [GERAET],
            "notiz": "Set by the knob ranges of the graph, not yet heard (2026-12-05).",
            "angelegt": DATUM, "geaendert": DATUM,
        }
        (AUS / f"{GERAET}-{slug(name.split(' / ')[1])}.preset.json").write_text(json.dumps(d, indent=1, ensure_ascii=False) + "\n")
        print("wrote", name, knobs)


if __name__ == "__main__":
    main()
