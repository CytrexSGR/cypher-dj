#!/usr/bin/env python3
"""Writes the three factory presets of the Dynamics Reverser `fx-dynamik-wende` into ui/presets/factory/modular/.

    python3 build_dynamik_wende_presets.py     # writes ../../ui/presets/factory/modular/fx-dynamik-wende-*.preset.json

Each preset gives its knobs in physical units (Function slope code, Threshold dB, Attack ms, Release ms, limits dB, cal steps 0..3, Bass cut 0/1); the
file holds the knob positions 0..1, computed with the inverse of the knob law of the graph, read from the demo graph. The cal knobs and the bass cut
are steps: step i of the four sits at position i/3, the bass cut at 0 or 1.
Usage afterwards (from djk/): node ui/presets/tool.ts bauen   # regenerates register.json; the coordinator does that once per wave.
"""
import json
import math
import pathlib

HIER = pathlib.Path(__file__).resolve().parent
ZIEL = HIER.parents[1] / "ui" / "presets" / "factory" / "modular"
GRAPH = "fx-dynamik-wende"
NOTIZ = "Set by the knob ranges of the graph (2026-12-05); auditioned by the owner 2026-12-16 (Hoerbank)."
DATUM = "2026-12-05T00:00:00.000Z"
STUFEN = ("Input cal", "Output cal", "Bass cut")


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


START = {"Function": 0, "Threshold": -20, "Attack": 5, "Release": 100, "Atten limit": 20, "Gain limit": 12, "Input cal": 0, "Output cal": 0, "Bass cut": 0}

# (name, changes against START, charakter, genre, einsatz, energie, unterart, text)
PRESETS = [
    ("Cymbal Reverse", {"Function": 2, "Threshold": -30, "Attack": 0.1, "Release": 20, "Atten limit": 30}, ["aggressive", "dirty", "wide"],
     ["breaks", "idm", "electro"], ["breakdown", "transition"], 4, "channel",
     "Reversal at slope -1 with the fastest attack: a hit is cut hard and its tail swells up under it, so cymbals and hats sound backwards."),
    ("Vocal Limiter", {"Function": 1, "Threshold": -14, "Attack": 1, "Release": 80, "Bass cut": 1}, ["tight", "clean", "punchy"],
     ["house", "tech_house", "electro"], ["mixdown", "drop"], 2, "channel",
     "Infinite compression: nothing gets louder than the threshold, with up to 20 dB of cut; the bass cut keeps low notes from steering it."),
    ("Drum Punch", {"Function": -1, "Threshold": -18, "Attack": 0.5, "Release": 60, "Gain limit": 6}, ["punchy", "tight", "dry"],
     ["techno", "house", "breaks"], ["mixdown", "drop"], 3, "channel",
     "Expansion upward: everything over the threshold is pushed up with a slope of 2, capped at 6 dB, so hits stand out of the loop."),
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
            if kname in ("Input cal", "Output cal"):
                assert v in (0, 1, 2, 3), (name, kname, v)
                werte[f"knob{nr}"] = round(v / 3, 4)
            elif kname == "Bass cut":
                assert v in (0, 1), (name, v)
                werte[f"knob{nr}"] = float(v)
            else:
                werte[f"knob{nr}"] = position(reglers[nr], v)
        doc = {
            "schema": 1, "name": f"Dynamics Reverser / {name}", "geraet_typ": "instrument", "geraet": "baukasten", "graph": GRAPH,
            "werte": dict(sorted(werte.items(), key=lambda kv: int(kv[0][4:]))),
            "beschreibung": {"art": "compressor", "unterart": unterart, "charakter": charakter, "genre": genre, "einsatz": einsatz,
                             "energie": energie, "text": text},
            "tags": [GRAPH], "notiz": NOTIZ, "angelegt": DATUM, "geaendert": DATUM,
        }
        datei = ZIEL / f"{GRAPH}-{name.lower().replace(' ', '-')}.preset.json"
        datei.write_text(json.dumps(doc, indent=1, ensure_ascii=False) + "\n")
        print("wrote", datei.name)


if __name__ == "__main__":
    schreibe()
