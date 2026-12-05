#!/usr/bin/env python3
"""Writes the three factory presets of the channel strip (fx-kanalzug) into ui/presets/factory/modular/.
Settings are given in physical units (dB, Hz, ms, ratio, 0/1 for the switches) and turned into knob positions with the ranges of
the graph in demos/. A knob the preset does not name stays at the flat strip: all sections off except the compressor and the EQ,
every band at its default frequency and 0 dB.
Usage:  python3 build_channel_strip_presets.py   then   node ui/presets/tool.ts bauen   (from djk/) to regenerate presets/register.json.
"""
import json
import math
import pathlib

HIER = pathlib.Path(__file__).parent
AUS = HIER.parent.parent / "ui" / "presets" / "factory" / "modular"
DATUM = "2026-12-05T00:00:00.000Z"
TITEL = "Channel Strip"


def knopf_von(k, wert):
    """Inverse of the regler mapping (centre value at 0.5, each half linear or geometric)."""
    lo, hi, log = k["min"], k["max"], bool(k.get("log"))
    mitte = k.get("mitte", (lo + hi) / 2 if not log else math.sqrt(lo * hi))
    if wert == mitte:
        return 0.5
    von, bis, off = (lo, mitte, 0.0) if wert < mitte else (mitte, hi, 0.5)
    t = math.log(wert / von) / math.log(bis / von) if log else (wert - von) / (bis - von)
    return round(off + 0.5 * min(max(t, 0.0), 1.0), 4)


# the flat strip, by knob name
FLACH = {
    "Input gain": 0, "Invert phase": 0, "Gate on": 0, "Gate threshold": -40, "Gate release": 100,
    "Comp on": 1, "Comp threshold": -24, "Comp ratio": 4.0, "Comp attack": 10, "Comp release": 120, "Comp makeup": 0,
    "Saturate": 0, "De-ess on": 0, "De-ess freq": 6500, "EQ on": 1,
    "Band 1 on": 1, "Band 1 freq": 100, "Band 1 gain": 0, "Band 1 Q": 0.707,
    "Band 2 on": 1, "Band 2 freq": 400, "Band 2 gain": 0, "Band 2 Q": 1.0,
    "Band 3 on": 1, "Band 3 freq": 2000, "Band 3 gain": 0, "Band 3 Q": 1.0,
    "Band 4 on": 1, "Band 4 freq": 6000, "Band 4 gain": 0, "Band 4 Q": 1.0,
    "Band 5 on": 1, "Band 5 freq": 10000, "Band 5 gain": 0, "Band 5 Q": 0.707,
    "Output gain": 0, "Transformer": 0,
}

# (name, changes to the flat strip, charakter, genre, einsatz, energie, text up to 160 characters)
PRESETS = [
    ("Vocal Polish",
     {"Comp threshold": -24, "Comp ratio": 3, "Comp attack": 10, "Comp release": 120, "Comp makeup": 4, "Saturate": 0,
      "De-ess on": 1, "De-ess freq": 6500, "Band 1 freq": 100, "Band 1 gain": -4, "Band 2 freq": 300, "Band 2 gain": -2,
      "Band 3 freq": 3000, "Band 3 gain": 3, "Band 4 on": 0, "Band 5 freq": 10000, "Band 5 gain": 2.5, "Transformer": 0.3},
     ["clean", "smooth", "airy"], ["house", "deep_house", "disco"], ["mixdown", "intro"], 2,
     "Compressor 3:1 from -24 dB, +4 dB make-up, de-esser at 6.5 kHz, -4 dB at 100 Hz, +3 dB presence at 3 kHz, top shelf +2.5 dB; a vocal ready for the mix."),
    ("Drum Bus Punch",
     {"Comp threshold": -18, "Comp ratio": 4, "Comp attack": 30, "Comp release": 80, "Comp makeup": 3, "Saturate": 1,
      "Band 1 freq": 60, "Band 1 gain": 3, "Band 2 freq": 400, "Band 2 gain": -3, "Band 2 Q": 1.2,
      "Band 3 freq": 4000, "Band 3 gain": 2, "Band 3 Q": 0.8, "Band 4 on": 0, "Band 5 freq": 12000, "Band 5 gain": 2,
      "Transformer": 0.6},
     ["punchy", "thick", "tight"], ["techno", "tech_house", "breaks"], ["drop", "mixdown"], 4,
     "Compressor 4:1, slow 30 ms attack lets the hits through, Saturate on, +3 dB at 60 Hz, 3 dB out of the boxy 400 Hz; a punchy drum bus."),
    ("Bass Tighten",
     {"Gate on": 1, "Gate threshold": -45, "Gate release": 80, "Comp threshold": -20, "Comp ratio": 5, "Comp attack": 5,
      "Comp release": 150, "Comp makeup": 2, "Saturate": 1, "Band 1 freq": 50, "Band 1 gain": 2,
      "Band 2 freq": 250, "Band 2 gain": -4, "Band 2 Q": 1.5, "Band 3 freq": 1200, "Band 3 gain": 2, "Band 4 on": 0,
      "Band 5 freq": 5000, "Band 5 gain": -6, "Transformer": 0.4},
     ["tight", "deep", "dark"], ["techno", "deep_house", "dnb"], ["mixdown", "drop"], 3,
     "Gate at -45 dB cuts the tail, 5:1 compression, Saturate on, +2 dB at 50 Hz, 4 dB out of the mud at 250 Hz, top shelf -6 dB; a steady bass line."),
]


def slug(name):
    return name.lower().replace(" ", "-")


def main():
    g = json.load(open(HIER / "demos" / "fx-kanalzug.json"))
    erste = {}
    for k in g["knoten"]:
        if k["art"] == "regler":
            erste.setdefault(k["nr"], k)   # the first regler per knob number is the one the panel reads
    namen = {v: int(k) for k, v in g["regler_namen"].items()}
    assert set(FLACH) == set(namen), set(FLACH) ^ set(namen)
    for name, aend, charakter, genre, einsatz, energie, text in PRESETS:
        assert len(text) <= 160, (name, len(text))
        assert set(aend) <= set(FLACH), (name, set(aend) - set(FLACH))
        werte = {**FLACH, **aend}
        d = {
            "schema": 1, "name": f"{TITEL} / {name}", "geraet_typ": "instrument", "geraet": "baukasten", "graph": "fx-kanalzug",
            "werte": {f"knob{namen[n]}": knopf_von(erste[namen[n]], v) for n, v in sorted(werte.items(), key=lambda a: namen[a[0]])},
            "beschreibung": {"art": "compressor", "unterart": "channel", "charakter": charakter, "genre": genre, "einsatz": einsatz,
                             "energie": energie, "text": text},
            "tags": ["fx-kanalzug"],
            "notiz": "Set by the knob ranges of the graph, not yet heard (2026-12-05).",
            "angelegt": DATUM, "geaendert": DATUM,
        }
        (AUS / f"fx-kanalzug-{slug(name)}.preset.json").write_text(json.dumps(d, indent=1, ensure_ascii=False) + "\n")
        print("wrote", name)


if __name__ == "__main__":
    main()
