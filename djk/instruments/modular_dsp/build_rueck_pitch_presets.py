#!/usr/bin/env python3
"""Writes the three factory presets of the Cypher Reverse Shards device (fx-rueck-pitch) into ui/presets/factory/modular/.
Settings are given in physical units and turned into knob positions with the ranges of the graph in demos/.
Usage:  python3 build_rueck_pitch_presets.py   then   node ui/presets/tool.ts bauen   (from djk/) to regenerate presets/register.json.
"""
import json
import math
import pathlib

HIER = pathlib.Path(__file__).parent
AUS = HIER.parent.parent / "ui" / "presets" / "factory" / "modular"
DATUM = "2026-12-05T00:00:00.000Z"


def knopf_von(reglerknoten, wert):
    """Inverse of the regler mapping (centre value at 0.5, each half linear or geometric)."""
    lo, hi, log = reglerknoten["min"], reglerknoten["max"], bool(reglerknoten.get("log"))
    mitte = reglerknoten.get("mitte", (lo + hi) / 2 if not log else math.sqrt(lo * hi))
    if wert == mitte:
        return 0.5
    von, bis, off, span = (lo, mitte, 0.0, 0.5) if wert < mitte else (mitte, hi, 0.5, 0.5)
    t = math.log(wert / von) / math.log(bis / von) if log else (wert - von) / (bis - von)
    return round(off + span * min(max(t, 0.0), 1.0), 4)


def satz(pa, pb, da, db, fa, fb, rev, decay, mix, balance=0.0, oktave=0.0):
    return {"In": 0.0, "Out": 0.0, "Mix": mix, "Balance": balance, "Pitch A": pa, "Pitch B": pb, "Delay A": da, "Delay B": db,
            "Feedback A": fa, "Feedback B": fb, "Reverb Mix": rev, "Decay": decay, "Octave up": oktave}


# device -> (art, unterart, [(name, {knob name: physical value}, charakter, genre, einsatz, energie, text)])
P = {
    "fx-rueck-pitch": ("delay", "multitap", [
        ("Reverse Shards / Fifth Cascade", satz(700, -500, 500, 750, 0.55, 0.4, 0.25, 4, 0.5),
         ["airy", "wet", "evolving"], ["trance", "progressive", "house"], ["build", "breakdown"], 3,
         "Reversed echoes climb a fifth with every repeat on voice A while voice B sinks a fourth; a short reverb joins them, half wet."),
        ("Reverse Shards / Octave Swell", satz(1200, 0, 1200, 1800, 0.4, 0.3, 0.4, 8, 0.45, balance=0.2),
         ["bright", "airy", "smooth"], ["ambient", "downtempo", "trance"], ["intro", "breakdown"], 2,
         "Slow reversed swells an octave up, the same swells at pitch behind them, and a long reverb; Balance leans to the lower voice."),
        ("Reverse Shards / Dark Cave", satz(-1200, -700, 900, 1500, 0.5, 0.45, 0.5, 20, 0.4, balance=-0.2),
         ["dark", "deep", "evolving"], ["ambient", "dubstep", "downtempo"], ["breakdown", "outro"], 2,
         "Every repeat falls, voice A an octave and voice B a fifth per pass, into a 20 s reverb: a descending cave that swallows the beat."),
    ]),
}


def slug(name):
    return name.lower().replace(" / ", "-").replace(" ", "-")


def main():
    for geraet, (art, unterart, liste) in P.items():
        g = json.load(open(HIER / "demos" / f"{geraet}.json"))
        reglers = {k["nr"]: k for k in g["knoten"] if k["art"] == "regler"}
        namen = {v: int(k) for k, v in g["regler_namen"].items()}
        for name, werte, charakter, genre, einsatz, energie, text in liste:
            assert len(text) <= 160, (name, len(text))
            assert set(werte) == set(namen), (name, werte)
            d = {
                "schema": 1, "name": name, "geraet_typ": "instrument", "geraet": "baukasten", "graph": geraet,
                "werte": {f"knob{namen[n]}": knopf_von(reglers[namen[n]], v) for n, v in werte.items()},
                "beschreibung": {"art": art, "unterart": unterart, "charakter": charakter, "genre": genre, "einsatz": einsatz,
                                 "energie": energie, "text": text},
                "tags": [geraet],
                "notiz": "Set by the knob ranges of the graph, not yet heard (2026-12-05).",
                "angelegt": DATUM, "geaendert": DATUM,
            }
            (AUS / f"{geraet}-{slug(name.split(' / ')[1])}.preset.json").write_text(json.dumps(d, indent=1, ensure_ascii=False) + "\n")
            print("wrote", geraet, name)


if __name__ == "__main__":
    main()
