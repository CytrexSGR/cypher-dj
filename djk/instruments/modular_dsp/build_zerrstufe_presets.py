#!/usr/bin/env python3
"""Writes the three factory presets of the Drive Stage `fx-zerrstufe` into ui/presets/factory/modular/.

    python3 build_zerrstufe_presets.py     # writes ../../ui/presets/factory/modular/fx-zerrstufe-*.preset.json

Each preset gives its knobs in physical units (Mix, Drive, Sag, octave levels 0..1, Sustain -1..1, Grit/Bass/Mids/Treble/In/Out dB, Mids freq Hz,
Threshold dB, Gate and Gate attack 0 or 1); the file holds the knob positions 0..1, computed with the inverse of the knob law of the graph, read
from the demo graph. Sustain is a plain -1..1 law, position 0.5 + 0.5 * value.
Usage afterwards (from djk/): node ui/presets/tool.ts bauen   # regenerates register.json; the coordinator does that once per wave.
"""
import json
import math
import pathlib

HIER = pathlib.Path(__file__).resolve().parent
ZIEL = HIER.parents[1] / "ui" / "presets" / "factory" / "modular"
GRAPH = "fx-zerrstufe"
NOTIZ = "Set by the knob ranges of the graph (2026-12-05); auditioned by the owner 2026-12-16 (Hoerbank)."
DATUM = "2026-12-05T00:00:00.000Z"
STUFEN = ("Gate", "Gate attack")


def position(k, v):
    """inverse of the regler law: the centre value at 0.5, each half linear or geometric"""
    lo, hi, mid = k["min"], k["max"], k.get("mitte")
    f = (lambda x: math.log(x)) if k.get("log") else (lambda x: x)
    if mid is None:
        t = (f(v) - f(lo)) / (f(hi) - f(lo))
    else:
        t = 0.5 + 0.5 * (f(v) - f(mid)) / (f(hi) - f(mid)) if (v - mid) * (hi - mid) >= 0 else 0.5 * (f(v) - f(lo)) / (f(mid) - f(lo))
    assert -1e-3 <= t <= 1 + 1e-3, (k["nr"], v)
    return round(min(max(t, 0.0), 1.0), 4) + 0.0


START = {"Mix": 0.8, "Drive": 0.4, "Sustain": 0.0, "Sag": 0.0, "Octave down": 0.0, "Octave up": 0.0, "Grit": 0.0, "Gate": 1, "Gate attack": 1,
         "Threshold": -50, "Bass": 0, "Mids": 0, "Mids freq": 1000, "Treble": 0, "In": 0, "Out": 0}

# (name, changes against START, charakter, genre, einsatz, energie, unterart, text)
PRESETS = [
    ("Sub Octave Bass", {"Mix": 0.7, "Drive": 0.5, "Sustain": 0.4, "Octave down": 0.5, "Grit": 4, "Bass": 3, "Mids": 3, "Mids freq": 700, "Treble": -6,
                         "Threshold": -45, "Out": -3},
     ["thick", "deep", "dirty"], ["techno", "acid", "electro"], ["drop", "mixdown"], 4, "distortion",
     "A bass line with a sub octave under it: Drive at half, compressed after the stage, Grit and Bass lifting the low end, Treble rolled off."),
    ("Singing Lead Fuzz", {"Mix": 1.0, "Drive": 0.8, "Sustain": -0.6, "Sag": 0.4, "Octave up": 0.25, "Mids": 6, "Mids freq": 2200, "Treble": -4,
                           "Gate attack": 0, "Threshold": -40, "Out": -4},
     ["aggressive", "smooth", "thick"], ["trance", "electro", "progressive"], ["drop", "breakdown"], 5, "distortion",
     "A lead that sings and sustains: compressed before a hard Drive, Sag letting each note sag, an octave above and a mid peak at 2.2 kHz."),
    ("Drum Bus Crunch", {"Mix": 0.4, "Drive": 0.6, "Sustain": 0.7, "Grit": 2, "Bass": 2, "Treble": 3, "Gate": 0, "Out": -2},
     ["punchy", "dirty", "tight"], ["breaks", "dnb", "techno"], ["drop", "build"], 4, "distortion",
     "A parallel crunch for a drum bus: 40 percent of a driven, hard-compressed copy under the clean drums, Treble lifted, gate off."),
]


def schreibe():
    g = json.load(open(HIER / "demos" / f"{GRAPH}.json"))
    reglers = {}
    for k in g["knoten"]:   # the first `regler` node of a number is the one the panel reads
        if k["art"] == "regler":
            reglers.setdefault(k["nr"], k)
    nr_von = {v: int(k) for k, v in g["regler_namen"].items()}
    assert set(START) == set(nr_von)
    for name, aend, charakter, genre, einsatz, energie, unterart, text in PRESETS:
        assert len(text) <= 160, (name, len(text))
        assert set(aend) <= set(START), (name, set(aend) - set(START))
        wert = {**START, **aend}
        werte = {}
        for kname, v in wert.items():
            nr = nr_von[kname]
            if kname in STUFEN:
                assert v in (0, 1), (name, kname, v)
                werte[f"knob{nr}"] = float(v)
            elif kname == "Sustain":
                assert -1 <= v <= 1, (name, v)
                werte[f"knob{nr}"] = round(0.5 + 0.5 * v, 4)
            else:
                werte[f"knob{nr}"] = position(reglers[nr], v)
        doc = {
            "schema": 1, "name": f"Drive Stage / {name}", "geraet_typ": "instrument", "geraet": "baukasten", "graph": GRAPH,
            "werte": dict(sorted(werte.items(), key=lambda kv: int(kv[0][4:]))),
            "beschreibung": {"art": "saturation", "unterart": unterart, "charakter": charakter, "genre": genre, "einsatz": einsatz,
                             "energie": energie, "text": text},
            "tags": [GRAPH], "notiz": NOTIZ, "angelegt": DATUM, "geaendert": DATUM,
        }
        datei = ZIEL / f"{GRAPH}-{name.lower().replace(' ', '-')}.preset.json"
        datei.write_text(json.dumps(doc, indent=1, ensure_ascii=False) + "\n")
        print("wrote", datei.name)


if __name__ == "__main__":
    schreibe()
