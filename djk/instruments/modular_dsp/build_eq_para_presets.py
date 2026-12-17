#!/usr/bin/env python3
"""Writes the three factory presets of the Four Band EQ device `fx-eq-para` into ui/presets/factory/modular/.

    python3 build_eq_para_presets.py     # writes ../../ui/presets/factory/modular/fx-eq-para-*.preset.json

Each preset gives its knobs in physical units (Hz, dB, octaves of width, switch 0/1); the file holds the knob positions 0..1, computed with the
inverse of the knob law of the graph (two segments around `mitte` where the graph has one, logarithmic where it says so), read from the demo graph.
Usage afterwards (from djk/): node ui/presets/tool.ts bauen   # regenerates register.json; the coordinator does that once per wave.
"""
import json
import math
import pathlib

HIER = pathlib.Path(__file__).resolve().parent
ZIEL = HIER.parents[1] / "ui" / "presets" / "factory" / "modular"
GRAPH = "fx-eq-para"
NOTIZ = "Set by the knob ranges of the graph (2026-12-05); auditioned by the owner 2026-12-16 (Hoerbank)."
DATUM = "2026-12-05T00:00:00.000Z"


def q(oktaven):
    """Q of a bell `oktaven` wide between its half-gain points: 1/Q = 2 sinh(ln 2 / 2 x octaves)"""
    return 1 / (2 * math.sinh(math.log(2) / 2 * oktaven))


def teil(a, b, v, log):
    return math.log(v / a) / math.log(b / a) if log else (v - a) / (b - a)


def position(k, v):
    lo, hi, log, mid = k["min"], k["max"], k.get("log") == 1, k.get("mitte")
    if mid is None:
        t = teil(lo, hi, v, log)
    else:
        t = 0.5 + 0.5 * teil(mid, hi, v, log) if (v - mid) * (hi - mid) >= 0 else 0.5 * teil(lo, mid, v, log)
    assert -1e-3 <= t <= 1 + 1e-3, (k["nr"], v)
    return round(min(max(t, 0.0), 1.0), 4)


# name -> knob name -> physical value; widths in octaves. Order of the knobs is the knob number.
START = {"Low cut": 20, "Low freq": 60, "Low width": 1.0, "Low gain": 0, "Mid freq": 1000, "Mid width": 1.0, "Mid gain": 0,
         "High freq": 8000, "High width": 1.0, "High gain": 0, "Multi freq": 2000, "Multi width": 1.0, "Multi gain": 0, "High cut": 20000, "EQ in": 1}

# (name, changes against START, charakter, genre, einsatz, energie, unterart, text)
PRESETS = [
    ("Rumble Cut", {"Low cut": 40, "Multi freq": 300, "Multi width": 1.0, "Multi gain": -3, "High cut": 14000}, ["tight", "clean", "transparent"],
     ["techno", "house", "minimal"], ["mixdown", "intro"], 2, "corrective",
     "Low cut at 40 Hz and high cut at 14 kHz, 3 dB out of the boxy 300 Hz; clears sub rumble and top hiss from a loop."),
    ("Vocal Presence", {"Low cut": 90, "Low freq": 200, "Low width": 1.5, "Low gain": -2, "Mid freq": 3000, "Mid width": 1.0, "Mid gain": 4,
                        "High freq": 11000, "High width": 2.0, "High gain": 2.5}, ["bright", "airy", "clean"],
     ["house", "disco", "progressive"], ["build", "drop"], 3, "tonal",
     "Low cut at 90 Hz, 2 dB out of the mud at 200 Hz, 4 dB bell at 3 kHz and a broad 2.5 dB lift at 11 kHz."),
    ("Hum Notch", {"Low cut": 25, "Multi freq": 50, "Multi width": 0.25, "Multi gain": -15, "Low freq": 100, "Low width": 0.25, "Low gain": -9,
                   "High cut": 16000}, ["thin", "dry", "tight"],
     ["breaks", "electro", "idm"], ["mixdown", "transition"], 2, "corrective",
     "Two narrow cuts, 15 dB at 50 Hz and 9 dB at 100 Hz, for mains hum and its first harmonic; the rest of the sound stays put."),
]


def schreibe():
    g = json.load(open(HIER / "demos" / f"{GRAPH}.json"))
    reglers = {k["nr"]: k for k in g["knoten"] if k["art"] == "regler"}
    nr_von = {v: int(k) for k, v in g["regler_namen"].items()}
    assert set(START) == set(nr_von)
    for name, aend, charakter, genre, einsatz, energie, unterart, text in PRESETS:
        assert len(text) <= 160, (name, len(text))
        assert set(aend) <= set(START), (name, set(aend) - set(START))
        wert = {**START, **aend}
        werte = {}
        for kname, v in wert.items():
            nr = nr_von[kname]
            if kname.endswith("width"):
                v = q(v)
            werte[f"knob{nr}"] = position(reglers[nr], v)
        doc = {
            "schema": 1, "name": f"Four Band EQ / {name}", "geraet_typ": "instrument", "geraet": "baukasten", "graph": GRAPH,
            "werte": dict(sorted(werte.items(), key=lambda kv: int(kv[0][4:]))),
            "beschreibung": {"art": "eq", "unterart": unterart, "charakter": charakter, "genre": genre, "einsatz": einsatz,
                             "energie": energie, "text": text},
            "tags": [GRAPH], "notiz": NOTIZ, "angelegt": DATUM, "geaendert": DATUM,
        }
        datei = ZIEL / f"{GRAPH}-{name.lower().replace(' ', '-')}.preset.json"
        datei.write_text(json.dumps(doc, indent=1, ensure_ascii=False) + "\n")
        print("wrote", datei.name)


if __name__ == "__main__":
    schreibe()
