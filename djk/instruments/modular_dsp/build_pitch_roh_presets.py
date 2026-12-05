#!/usr/bin/env python3
"""Writes the three factory presets of the Raw Shifter (fx-pitch-roh): `doubler`, `slapback` and `drone`, into ui/presets/factory/modular/.
Settings are given in physical units and turned into knob positions with the ranges of the graph in demos/.
Usage:  python3 build_pitch_roh_presets.py   then   node ui/presets/tool.ts bauen   (from djk/) to regenerate presets/register.json.
"""
import json
import math
import pathlib

HIER = pathlib.Path(__file__).parent
AUS = HIER.parent.parent / "ui" / "presets" / "factory" / "modular"
DATUM = "2026-12-05T00:00:00.000Z"
STEUERUNG = {"Manual": 0.0, "Both": 0.5, "Sweep": 1.0}   # the Control selector stores position i of 3 as i / 2


def knopf_von(reglerknoten, wert):
    """Inverse of the regler mapping (centre value at 0.5, each half linear or geometric)."""
    lo, hi, log = reglerknoten["min"], reglerknoten["max"], bool(reglerknoten.get("log"))
    mitte = reglerknoten.get("mitte", (lo + hi) / 2 if not log else math.sqrt(lo * hi))
    if wert == mitte:
        return 0.5
    von, bis, off, span = (lo, mitte, 0.0, 0.5) if wert < mitte else (mitte, hi, 0.5, 0.5)
    t = math.log(wert / von) / math.log(bis / von) if log else (wert - von) / (bis - von)
    return round(off + span * min(max(t, 0.0), 1.0), 4)


# name -> (settings by knob name, character, genre, use, energy, text); "Control" is one of Manual, Both, Sweep
P = {
    "doubler": ({"Input": 0, "Pitch": 0, "Sweep": 20, "Delay": 15, "Feedback": 0, "Mix": 0.5, "Control": "Sweep"},
                ["wide", "thin", "metallic"], ["house", "electro", "breaks"], ["mixdown", "intro"], 2,
                "No interval, a slow 20 cent sweep up and down, 15 ms delay, no feedback, mix 50 %; a seasick double that fattens a snare or a vocal."),
    "slapback": ({"Input": 0, "Pitch": 3, "Sweep": 0, "Delay": 60, "Feedback": 0.2, "Mix": 0.4, "Control": "Manual"},
                 ["dirty", "bright", "metallic"], ["techno", "electro", "breaks"], ["build", "drop"], 3,
                 "A minor third up, 60 ms delay, feedback 20 %, mix 40 %; a rough pitched slap that climbs a little with every repeat."),
    "drone": ({"Input": 3, "Pitch": -12, "Sweep": 35, "Delay": 67.5, "Feedback": 0.9, "Mix": 0.7, "Control": "Both"},
              ["dark", "evolving", "wet"], ["ambient", "idm", "downtempo"], ["breakdown", "outro"], 3,
              "An octave down on every round trip, 67.5 ms delay, feedback 90 %, a 35 cent sweep, mix 70 %; the loop sinks into a mechanical drone."),
}


def slug(name):
    return name.lower().replace(" ", "-")


def main():
    geraet = "fx-pitch-roh"
    g = json.load(open(HIER / "demos" / f"{geraet}.json"))
    reglers = {k["nr"]: k for k in g["knoten"] if k["art"] == "regler"}
    namen = {v: int(k) for k, v in g["regler_namen"].items()}
    for name, (werte, charakter, genre, einsatz, energie, text) in P.items():
        assert len(text) <= 160, (name, len(text))
        assert set(werte) == set(namen), (name, werte)
        knoepfe = {f"knob{namen[n]}": (STEUERUNG[v] if n == "Control" else knopf_von(reglers[namen[n]], v)) for n, v in werte.items()}
        d = {
            "schema": 1, "name": f"Raw Shifter / {name}", "geraet_typ": "instrument", "geraet": "baukasten", "graph": geraet,
            "werte": dict(sorted(knoepfe.items())),
            "beschreibung": {"art": "delay", "unterart": "simple", "charakter": charakter, "genre": genre, "einsatz": einsatz, "energie": energie, "text": text},
            "tags": [geraet],
            "notiz": "Set by the knob ranges of the graph, not yet heard (2026-12-05).",
            "angelegt": DATUM, "geaendert": DATUM,
        }
        (AUS / f"{geraet}-{slug(name)}.preset.json").write_text(json.dumps(d, indent=1, ensure_ascii=False) + "\n")
        print("wrote", geraet, name)


if __name__ == "__main__":
    main()
