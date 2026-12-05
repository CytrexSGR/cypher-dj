#!/usr/bin/env python3
"""Writes the three factory presets of the Cypher Three Mic Room device (fx-drei-mikro: `vocal swell`, `drum room swell`, `long dark hall`) into ui/presets/factory/modular/.
Settings are given in physical units and turned into knob positions with the ranges of the graph in demos/ (the first knob node of each number is
the one the panel shows).
Usage:  python3 build_three_mikro_presets.py   then   node ui/presets/tool.ts bauen   (from djk/) to regenerate presets/register.json.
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
    von, bis, off, span = (lo, mitte, 0.0, 0.5) if (wert - mitte) * (lo - mitte) > 0 else (mitte, hi, 0.5, 0.5)
    t = math.log(wert / von) / math.log(bis / von) if log else (wert - von) / (bis - von)
    return round(off + span * min(max(t, 0.0), 1.0), 4)


ALLE0 = {"Mic 2 Distance": 0.4, "Mic 2 Lateral": -0.5, "Mic 3 Distance": 0.8, "Mic 3 Lateral": 0.5, "Gate Threshold": -30, "Gate Release": 300,
         "Gate Hold": 400, "Gate Pre": 0, "Comp Threshold": -20, "Comp Ratio": 5, "Comp Release": 100, "Comp Gain": 6, "Room Decay": 2,
         "Diffusion": 0.5, "High Frequency Gain": -3, "Low Frequency Gain": 0, "Room Mic Fader": -6, "Mix": 0.5}
# device -> (art, unterart, [(name, {knob name: physical value}, charakter, genre, einsatz, energie, text)])
P = {
    "fx-drei-mikro": ("reverb", "room", [
        ("Three Mic Room / vocal swell", {**ALLE0, "Gate Threshold": -28, "Gate Pre": 1, "Gate Hold": 500, "Gate Release": 400, "Mic 2 Distance": 0.45,
                                          "Mic 2 Lateral": -0.6, "Mic 3 Distance": 0.85, "Mic 3 Lateral": 0.6, "Comp Threshold": -24, "Comp Ratio": 4,
                                          "Comp Release": 120, "Room Decay": 2.4, "Diffusion": 0.6, "High Frequency Gain": -4, "Low Frequency Gain": -2,
                                          "Room Mic Fader": -4, "Mix": 0.6},
         ["wide", "smooth", "soft"], ["house", "deep_house", "downtempo"], ["intro", "breakdown"], 2,
         "A close voice that stays dry in quiet lines: the room mics open on the loud ones, hold half a second, then close; decay 2.4 s, mix 60 %."),
        ("Three Mic Room / drum room swell", {**ALLE0, "Gate Threshold": -18, "Gate Pre": 1, "Gate Hold": 120, "Gate Release": 150, "Mic 2 Distance": 0.2,
                                              "Mic 2 Lateral": -0.8, "Mic 3 Distance": 0.6, "Mic 3 Lateral": 0.8, "Comp Threshold": -26, "Comp Ratio": 8,
                                              "Comp Release": 60, "Comp Gain": 9, "Room Decay": 1.2, "Diffusion": 0.8, "High Frequency Gain": -2,
                                              "Low Frequency Gain": 3, "Room Mic Fader": -3, "Mix": 0.8},
         ["punchy", "wet", "tight"], ["techno", "tech_house", "breaks"], ["drop", "build"], 4,
         "Hard hits open two wide room mics for 120 ms and shut them again: a crushed close mic with a short room that breathes with the kit; mix 80 %."),
        ("Three Mic Room / long dark hall", {**ALLE0, "Gate Threshold": -40, "Gate Hold": 1200, "Gate Release": 900, "Mic 2 Distance": 0.7,
                                             "Mic 2 Lateral": -0.3, "Mic 3 Distance": 0.95, "Mic 3 Lateral": 0.3, "Comp Threshold": -16, "Comp Ratio": 3,
                                             "Comp Release": 200, "Comp Gain": 3, "Room Decay": 5.5, "Diffusion": 0.4, "High Frequency Gain": -10,
                                             "Low Frequency Gain": -3, "Room Mic Fader": -2, "Mix": 0.5},
         ["deep", "wide", "soft"], ["ambient", "progressive", "downtempo"], ["breakdown", "outro"], 2,
         "Far room mics behind a slow gate: the hall opens when the sound is clear of the floor, rings 5.5 s with the highs taken down, mix 50 %."),
    ]),
}


def slug(name):
    return name.lower().replace(" / ", "-").replace(" ", "-")


def main():
    for geraet, (art, unterart, liste) in P.items():
        g = json.load(open(HIER / "demos" / f"{geraet}.json"))
        erste = {}
        for k in g["knoten"]:
            if k["art"] == "regler":
                erste.setdefault(k["nr"], k)   # the first node of a number is the one the panel shows
        namen = {v: int(k) for k, v in g["regler_namen"].items()}
        for name, werte, charakter, genre, einsatz, energie, text in liste:
            assert len(text) <= 160, (name, len(text))
            assert set(werte) == set(namen), (name, set(namen) ^ set(werte))
            d = {
                "schema": 1, "name": name, "geraet_typ": "instrument", "geraet": "baukasten", "graph": geraet,
                "werte": {f"knob{namen[n]}": knopf_von(erste[namen[n]], v) for n, v in sorted(werte.items(), key=lambda kv: namen[kv[0]])},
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
