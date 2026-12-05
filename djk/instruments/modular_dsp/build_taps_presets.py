#!/usr/bin/env python3
"""Writes the three factory presets of the Taps device (fx-taps) into ui/presets/factory/modular/.
Settings are given in physical units (ms, 0..1, -1..1, the chop mode index 0..8, 0/1 for the sync switch) and turned into knob positions
with the ranges of the graph in demos/. A knob the preset does not name stays at the device start: Mix 0.5, Length 800 ms, 8 taps, no
pre-delay, even spread, flat taper, full width, flat tone, Slurm 0.3, chop off.
Usage:  python3 build_taps_presets.py   then   node ui/presets/tool.ts bauen   (from djk/) to regenerate presets/register.json.
"""
import json
import math
import pathlib

HIER = pathlib.Path(__file__).parent
AUS = HIER.parent.parent / "ui" / "presets" / "factory" / "modular"
DATUM = "2026-12-05T00:00:00.000Z"
TITEL = "Taps"


def knopf_von(k, wert):
    """Inverse of the regler mapping (centre value at 0.5, each half linear or geometric)."""
    lo, hi, log = k["min"], k["max"], bool(k.get("log"))
    mitte = k.get("mitte", (lo + hi) / 2 if not log else math.sqrt(lo * hi))
    if wert == mitte:
        return 0.5
    von, bis, off = (lo, mitte, 0.0) if wert < mitte else (mitte, hi, 0.5)
    t = math.log(wert / von) / math.log(bis / von) if log else (wert - von) / (bis - von)
    return round(off + 0.5 * min(max(t, 0.0), 1.0), 4)


# the device start, by knob name
START = {"Mix": 0.5, "Length": 800, "Taps": 8, "Pre-delay": 0, "Spread": 0, "Taper": 0, "Width": 1, "Tone": 0, "Slurm": 0.3,
         "Chop mode": 0, "Chop time": 0.5, "Tempo sync": 0}

# (name, changes to the start, art, unterart, charakter, genre, einsatz, energie, text up to 160 characters)
PRESETS = [
    ("Rolling Fill",
     {"Mix": 0.5, "Length": 700, "Taps": 16, "Taper": -0.8, "Slurm": 0.15},
     ["wide", "evolving", "wet"], ["techno", "progressive", "breaks"], ["build", "transition"], 3,
     "16 taps over 700 ms alternating left and right, rising toward the last one (taper -0.8), light smear; a drum roll that gathers up to a drop."),
    ("Ghost Hall",
     {"Mix": 0.45, "Length": 4000, "Taps": 48, "Spread": 0.3, "Taper": 0.6, "Tone": -0.4, "Slurm": 0.8},
     ["dark", "wide", "evolving"], ["ambient", "progressive", "deep_house"], ["intro", "transition"], 2,
     "48 taps over 4 s bunched toward the end, fading down, darker tone, heavy smear: a glitchy reverb-like cloud that loses its attacks."),
    ("Gated Pulse",
     {"Mix": 0.6, "Length": 750, "Taps": 6, "Pre-delay": 0, "Chop mode": 4, "Chop time": 0.21, "Tempo sync": 1, "Slurm": 0.0},
     ["tight", "punchy", "wide"], ["techno", "house", "electro"], ["drop", "breakdown"], 4,
     "A square chop locked to the host beat at 1/8 notes in front of 6 even taps over 750 ms: the echoes come as a gated pulse that sits on the grid."),
]


def slug(name):
    return name.lower().replace(" ", "-")


def main():
    g = json.load(open(HIER / "demos" / "fx-taps.json"))
    erste = {}
    for k in g["knoten"]:
        if k["art"] == "regler":
            erste.setdefault(k["nr"], k)   # the first regler per knob number is the one the panel reads
    namen = {v: int(k) for k, v in g["regler_namen"].items()}
    assert set(START) == set(namen), set(START) ^ set(namen)
    for name, aend, charakter, genre, einsatz, energie, text in PRESETS:
        assert len(text) <= 160, (name, len(text))
        assert set(aend) <= set(START), (name, set(aend) - set(START))
        werte = {**START, **aend}
        d = {
            "schema": 1, "name": f"{TITEL} / {name}", "geraet_typ": "instrument", "geraet": "baukasten", "graph": "fx-taps",
            "werte": {f"knob{namen[n]}": knopf_von(erste[namen[n]], v) for n, v in sorted(werte.items(), key=lambda a: namen[a[0]])},
            "beschreibung": {"art": "delay", "unterart": "multitap", "charakter": charakter, "genre": genre, "einsatz": einsatz,
                             "energie": energie, "text": text},
            "tags": ["fx-taps"],
            "notiz": "Set by the knob ranges of the graph, not yet heard (2026-12-05).",
            "angelegt": DATUM, "geaendert": DATUM,
        }
        (AUS / f"fx-taps-{slug(name)}.preset.json").write_text(json.dumps(d, indent=1, ensure_ascii=False) + "\n")
        print("wrote", name)


if __name__ == "__main__":
    main()
