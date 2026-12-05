#!/usr/bin/env python3
"""Writes the three factory presets of the Cypher Vast device (fx-hall-weit: `cathedral`, `swell`, `drone`) into ui/presets/factory/modular/.
Settings are given in physical units and turned into knob positions with the ranges of the graph in demos/ (the first knob node of each number is
the one the panel shows; Decay is the bipolar -1 .. +1 value).
Usage:  python3 build_reverb_weit_presets.py   then   node ui/presets/tool.ts bauen   (from djk/) to regenerate presets/register.json.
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


ALLE0 = {"Mod depth": 0.3, "Mod rate": 0.5, "Resonance": 0.707, "Freeze": 0, "Kill": 0}
# device -> (art, unterart, [(name, {knob name: physical value}, charakter, genre, einsatz, energie, text)])
P = {
    "fx-hall-weit": ("reverb", "hall", [
        ("Vast / cathedral", {**ALLE0, "Mix": 0.4, "Decay": 0.75, "Size": 2.0, "Predelay": 80, "Low": -3, "High": -6, "Mod depth": 0.5, "Mod rate": 0.3, "Feedback": 0.4},
         ["soft", "wide", "deep"], ["ambient", "downtempo", "deep_house"], ["breakdown", "intro"], 2,
         "A large soft hall: decay about 12 s, size 2, 80 ms pre-delay, highs taken down 6 dB, slow loop modulation, mix 40 %."),
        ("Vast / swell", {**ALLE0, "Mix": 0.5, "Decay": -0.7, "Size": 1.5, "Predelay": 0, "Low": 0, "High": -3, "Mod depth": 0.3, "Mod rate": 0.2, "Feedback": 0.2, "Resonance": 1.0},
         ["evolving", "wet", "smooth"], ["ambient", "trance", "breaks"], ["build", "transition"], 3,
         "The left half of Decay: the tail is played backward and swells towards a peak about two seconds after each hit, mix 50 %."),
        ("Vast / drone", {**ALLE0, "Mix": 0.4, "Decay": 0.9, "Size": 3.0, "Predelay": 40, "Low": 3, "High": -9, "Mod depth": 0.0, "Mod rate": 0.0, "Feedback": 1.0, "Resonance": 1.5},
         ["dark", "deep", "thick"], ["ambient", "downtempo", "minimal"], ["breakdown", "intro"], 2,
         "Feedback at the top and no modulation: the tail hardly ends, dark and thick; press Freeze to hold it with the input muted."),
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
