#!/usr/bin/env python3
"""Writes the two factory presets of the Cypher FDN device (fx-fdn: `raum` and `schwarz`) into ui/presets/factory/modular/.
Settings are given in physical units and turned into knob positions with the ranges of the graph in demos/.
Usage:  python3 build_fdn_presets.py   then   node ui/presets/tool.ts bauen   (from djk/) to regenerate presets/register.json.
"""
import json
import math
import pathlib

HIER = pathlib.Path(__file__).parent
AUS = HIER.parent.parent / "ui" / "presets" / "factory" / "modular"
DATUM = "2026-12-04T00:00:00.000Z"


def knopf_von(reglerknoten, wert):
    """Inverse of the regler mapping (centre value at 0.5, each half linear or geometric)."""
    lo, hi, log = reglerknoten["min"], reglerknoten["max"], bool(reglerknoten.get("log"))
    mitte = reglerknoten.get("mitte", (lo + hi) / 2 if not log else math.sqrt(lo * hi))
    if wert == mitte:
        return 0.5
    von, bis, off, span = (lo, mitte, 0.0, 0.5) if wert < mitte else (mitte, hi, 0.5, 0.5)
    t = math.log(wert / von) / math.log(bis / von) if log else (wert - von) / (bis - von)
    return round(off + span * min(max(t, 0.0), 1.0), 4)


# device -> (art, unterart, [(name, {knob name: physical value}, charakter, genre, einsatz, energie, text)])
P = {
    "fx-fdn": ("reverb", "room", [
        ("FDN / raum", {"Mix": 0.3, "Decay": 1.2, "Size": 1.0, "Damp": 6000, "Mod": 0.3, "Predelay": 12},
         ["clean", "tight", "airy"], ["house", "techno", "tech_house"], ["mixdown", "drop"], 2,
         "A small, even room: decay 1.2 s, size 1, damping at 6 kHz, light modulation, 12 ms pre-delay, mix 30 %."),
        ("FDN / schwarz", {"Mix": 0.45, "Decay": 30, "Size": 3.0, "Damp": 2500, "Mod": 0.6, "Predelay": 40},
         ["dark", "deep", "evolving"], ["ambient", "downtempo", "dubstep"], ["breakdown", "intro"], 2,
         "A huge black space: decay 30 s, size 3, damping at 2.5 kHz, strong modulation, 40 ms pre-delay, mix 45 %; the tail never quite ends."),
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
                "notiz": "Set by the knob ranges of the graph, not yet heard (2026-12-04).",
                "angelegt": DATUM, "geaendert": DATUM,
            }
            (AUS / f"{geraet}-{slug(name.split(' / ')[1])}.preset.json").write_text(json.dumps(d, indent=1, ensure_ascii=False) + "\n")
            print("wrote", geraet, name)


if __name__ == "__main__":
    main()
