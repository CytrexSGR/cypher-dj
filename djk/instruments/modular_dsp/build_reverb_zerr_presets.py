#!/usr/bin/env python3
"""Writes the three factory presets of the Cypher Torn Hall device (fx-hall-zerr) into ui/presets/factory/modular/.
Knobs with one range are given in physical units and turned into knob positions with the ranges of the graph in demos/.
Drive, Wobble and Tempo Sync drive several range nodes at once, so they are given as knob positions (0 .. 1).
Usage:  python3 build_reverb_zerr_presets.py   then   node ui/presets/tool.ts bauen   (from djk/) to regenerate presets/register.json.
"""
import json
import math
import pathlib

HIER = pathlib.Path(__file__).parent
AUS = HIER.parent.parent / "ui" / "presets" / "factory" / "modular"
DATUM = "2026-12-05T00:00:00.000Z"
GERAET = "fx-hall-zerr"

# knob name -> the range node that carries its physical unit (the others of the same number are secondary ranges)
PHYSIK = {"Mix": "mix", "Decay": "decay", "Size": "size", "Pre-Delay": "pre_ms", "Lows": "lows", "Highs": "highs",
          "Level": "level", "Freq": "freq", "Mids": "mids"}
POSITION = ("Drive", "Wobble", "Tempo Sync")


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
    ("Torn Hall / reverse riser",
     {"Mix": 0.55, "Decay": 0.6, "Size": 1.5, "Pre-Delay": 0, "Lows": -3, "Highs": 2, "Mids": 0, "Freq": 750, "Level": 0,
      "Drive": 0.15, "Wobble": 0.3, "Tempo Sync": 0},
     ["wet", "evolving", "airy"], ["techno", "trance", "progressive"], ["build", "transition"], 4,
     "Fully reversed tail that swells into the next beat: decay 0.6 s, size 1.5, light drive and wobble, mix 55 %, made for a snare or a vocal."),
    ("Torn Hall / burnt guitar tail",
     {"Mix": 0.4, "Decay": 4, "Size": 1.2, "Pre-Delay": 60, "Lows": -4, "Highs": -6, "Mids": 3, "Freq": 900, "Level": -3,
      "Drive": 0.75, "Wobble": 0.4, "Tempo Sync": 0},
     ["dirty", "dark", "thick"], ["ambient", "downtempo", "idm"], ["breakdown", "intro"], 3,
     "A long dark tail run through the overdrive: decay 4 s, 60 ms pre-delay, highs cut, mids up, slow wobble, mix 40 %."),
    ("Torn Hall / drum bus crush",
     {"Mix": 0.25, "Decay": 3.1, "Size": 0.4, "Pre-Delay": 0, "Lows": 2, "Highs": 4, "Mids": -2, "Freq": 1500, "Level": -6,
      "Drive": 0.95, "Wobble": 0.0, "Tempo Sync": 0},
     ["aggressive", "dirty", "metallic"], ["techno", "hardstyle", "breaks"], ["drop", "mixdown"], 5,
     "A small hard room pushed into heavy overdrive: size 0.4, drive nearly full, highs up, mix 25 %, blended under a drum bus."),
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
            knobs[f"knob{namen[n]}"] = v if n in POSITION else knopf_von(reglers[PHYSIK[n]], v)
        d = {
            "schema": 1, "name": name, "geraet_typ": "instrument", "geraet": "baukasten", "graph": GERAET,
            "werte": dict(sorted(knobs.items(), key=lambda kv: int(kv[0][4:]))),
            "beschreibung": {"art": "reverb", "unterart": "hall", "charakter": charakter, "genre": genre, "einsatz": einsatz,
                             "energie": energie, "text": text},
            "tags": [GERAET],
            "notiz": "Set by the knob ranges of the graph, not yet heard (2026-12-05).",
            "angelegt": DATUM, "geaendert": DATUM,
        }
        (AUS / f"{GERAET}-{slug(name.split(' / ')[1])}.preset.json").write_text(json.dumps(d, indent=1, ensure_ascii=False) + "\n")
        print("wrote", name, knobs)


if __name__ == "__main__":
    main()
