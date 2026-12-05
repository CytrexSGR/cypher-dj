#!/usr/bin/env python3
"""Writes the three factory presets of the Nine Rooms device (fx-hall-typen: `vocal plate`, `drum room`, `big hall with echo`) into ui/presets/factory/modular/.
Settings are given in physical units and turned into knob positions with the ranges of the graph in demos/ (the first knob node of each number is
the one the panel shows; Input and Output in dB).
Usage:  python3 build_reverb_types_presets.py   then   node ui/presets/tool.ts bauen   (from djk/) to regenerate presets/register.json.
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


# Type: Hall 0, Chamber 0.25, Room 0.5, Plate 0.75, Ambience 1 (selector positions); Variant 1 = 0, 2 = 1; Position selectors: Pre 0, Off 0.5, Post 1.
ALLE0 = {"Type": 0.5, "Variant": 0, "Decay": 2, "Room Size": 0.5, "Glide": 0.5, "Mod Depth": 0.3, "Mod Rate": 0.5, "Lo-Fi": 0, "Predelay": 20, "Diffusion": 0.5,
         "Early Level": -6, "Tail Level": 0, "Mix": 0.3, "Input": 0, "Output": 0, "Delay Left": 0, "Delay Right": 0, "Delay Level": -60, "Delay Feedback": 0,
         "Delay Position": 0.5, "Comp Position": 0.5, "Comp Threshold": -18, "Comp Ratio": 4, "Comp Attack": 10, "Comp Release": 120, "Comp Gain": 0,
         "EQ Low Gain": 0, "EQ Low Freq": 120, "EQ Mid Gain": 0, "EQ Mid Freq": 1000, "EQ Mid Q": 1, "EQ High Gain": 0, "EQ High Freq": 6000,
         "Predelay On": 1, "Diffusion On": 1}
# device -> (art, unterart, [(name, {knob name: physical value}, charakter, genre, einsatz, energie, text)])
P = {
    "fx-hall-typen": ("reverb", "plate", [
        ("Nine Rooms / vocal plate", {**ALLE0, "Type": 0.75, "Variant": 0, "Decay": 1.6, "Predelay": 25, "Mix": 0.22, "EQ Low Gain": -3, "EQ Low Freq": 150,
                                      "EQ High Gain": 1.5, "EQ High Freq": 8000},
         ["bright", "smooth", "thick"], ["house", "deep_house", "downtempo"], ["intro", "breakdown"], 2,
         "A bright plate for a voice: decay 1.6 s, 25 ms pre-delay, lows trimmed 3 dB, a little air above 8 kHz, mix 22 %."),
        ("Nine Rooms / drum room", {**ALLE0, "Type": 0.5, "Variant": 1, "Decay": 0.6, "Predelay": 4, "Mix": 0.3, "Early Level": -2, "Tail Level": -4,
                                    "Comp Position": 1, "Comp Threshold": -24, "Comp Ratio": 6, "Comp Attack": 2, "Comp Release": 150, "Comp Gain": 2,
                                    "EQ Low Gain": -4, "EQ Low Freq": 200},
         ["tight", "punchy", "wet"], ["techno", "tech_house", "breaks"], ["drop", "build"], 3,
         "A short, close room for a kit: decay 0.6 s, strong early part, squeezed after the reverb at ratio 6, lows taken down 4 dB, mix 30 %."),
        ("Nine Rooms / big hall with echo", {**ALLE0, "Type": 0, "Variant": 1, "Decay": 5.5, "Predelay": 40, "Mix": 0.35, "Mod Depth": 0.4, "Tail Level": 1,
                                             "Delay Left": 375, "Delay Right": 500, "Delay Level": -14, "Delay Feedback": 0.35, "Delay Position": 0,
                                             "EQ High Gain": -3, "EQ High Freq": 6000},
         ["wide", "deep", "soft"], ["ambient", "progressive", "downtempo"], ["breakdown", "outro"], 2,
         "A large hall from far back: decay 5.5 s, 40 ms pre-delay, a dotted echo (375 and 500 ms) feeding the hall, highs softened 3 dB, mix 35 %."),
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
