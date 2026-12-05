#!/usr/bin/env python3
"""Writes the three factory presets of the Cypher Stereo Room device (fx-hall-stereoraum: `vocal`, `drum room`, `concert hall`) into ui/presets/factory/modular/.
Settings are given in physical units and turned into knob positions with the ranges of the graph in demos/ (the first knob node of each number is
the one the panel shows; Input and Output in dB).
Usage:  python3 build_reverb_stereoraum_presets.py   then   node ui/presets/tool.ts bauen   (from djk/) to regenerate presets/register.json.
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


ALLE0 = {"Input": 0, "Output": 0, "Kill": 0, "Low Frequency": 150, "High Frequency": 3000}
# device -> (art, unterart, [(name, {knob name: physical value}, charakter, genre, einsatz, energie, text)])
P = {
    "fx-hall-stereoraum": ("reverb", "room", [
        ("Stereo Room / vocal", {**ALLE0, "Mix": 0.22, "Predelay": 28, "Decay": 1.4, "Position": 0.45, "Diffusion": 0.7, "Low Gain": -3, "High Gain": -2},
         ["clean", "smooth", "transparent"], ["house", "deep_house", "downtempo"], ["intro", "breakdown"], 2,
         "A clear room for a voice: decay 1.4 s, 28 ms pre-delay, lows trimmed 3 dB, mix 22 %, close enough to stay in front of the mix."),
        ("Stereo Room / drum room", {**ALLE0, "Mix": 0.3, "Predelay": 4, "Decay": 0.65, "Position": 0.15, "Diffusion": 0.9, "Low Gain": -5, "High Gain": -1,
                                     "Low Frequency": 200, "High Frequency": 5000},
         ["tight", "punchy", "wet"], ["techno", "tech_house", "breaks"], ["drop", "build"], 3,
         "A short, dense room close to the front: decay 0.65 s, strong early reflections, lows taken down 5 dB, mix 30 %, makes a kit bigger."),
        ("Stereo Room / concert hall", {**ALLE0, "Mix": 0.35, "Predelay": 42, "Decay": 3.2, "Position": 0.85, "Diffusion": 0.5, "Low Gain": 1, "High Gain": -4,
                                        "High Frequency": 2500},
         ["wide", "deep", "soft"], ["ambient", "progressive", "downtempo"], ["breakdown", "outro"], 2,
         "A large hall from far back: decay 3.2 s, 42 ms pre-delay, late reflections ahead of the early ones, highs softened above 2.5 kHz, mix 35 %."),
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
