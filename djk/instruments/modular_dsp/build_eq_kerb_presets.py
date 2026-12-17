#!/usr/bin/env python3
"""Writes the three factory presets of the Notch Set device `fx-eq-kerb` into ui/presets/factory/modular/.

    python3 build_eq_kerb_presets.py     # writes ../../ui/presets/factory/modular/fx-eq-kerb-*.preset.json

Each preset gives its knobs in physical units (Hz, cents, dB, Q of the width step, Notch/Peak, in/out 0/1); the file holds the knob positions 0..1, computed with the
inverse of the knob law of the graph (two segments around `mitte` where the graph has one, logarithmic where it says so), read from the demo graph.
Usage afterwards (from djk/): node ui/presets/tool.ts bauen   # regenerates register.json; the coordinator does that once per wave.
"""
import json
import math
import pathlib

HIER = pathlib.Path(__file__).resolve().parent
ZIEL = HIER.parents[1] / "ui" / "presets" / "factory" / "modular"
GRAPH = "fx-eq-kerb"
NOTIZ = "Set by the knob ranges of the graph (2026-12-05); auditioned by the owner 2026-12-16 (Hoerbank)."
DATUM = "2026-12-05T00:00:00.000Z"


def teil(a, b, v, log):
    return math.log(v / a) / math.log(b / a) if log else (v - a) / (b - a)


def position(k, v):
    lo, hi, log, mid = k["min"], k["max"], k.get("log") == 1, k.get("mitte")
    if mid is None:
        t = teil(lo, hi, v, log)
    else:
        t = 0.5 + 0.5 * teil(mid, hi, v, log) if (v - mid) * (hi - mid) >= 0 else 0.5 * teil(lo, mid, v, log)
    assert -1e-3 <= t <= 1 + 1e-3, (k["nr"], v)
    return round(min(max(t, 0.0), 1.0), 4) + 0.0


# name -> knob name -> physical value: Hz for frequencies and cuts, cents for the fine knobs, dB for a depth (read in the band's type: a notch
# takes it from 0 to 150 dB, a peak from 0 to 15 dB), Q for the width (18, 10 or 2: the three steps of the panel), "Notch"/"Peak", in 1/0.
START = {"High cut": 20000, "Low cut": 20,
         "Band 1 freq": 575, "Band 1 fine": 0, "Band 1 depth": 0, "Band 1 width": 10, "Band 1 type": "Notch", "Band 1 in": 1,
         "Band 2 freq": 3800, "Band 2 fine": 0, "Band 2 depth": 0, "Band 2 width": 10, "Band 2 type": "Notch", "Band 2 in": 1}
TIEFE_MAX = {"Notch": 150.0, "Peak": 15.0}

# (name, changes against START, charakter, genre, einsatz, energie, unterart, text)
PRESETS = [
    ("Mains Hum", {"Low cut": 25, "Band 1 freq": 50, "Band 1 depth": 60, "Band 1 width": 18, "Band 2 freq": 100, "Band 2 depth": 60, "Band 2 width": 18,
                   "High cut": 16000}, ["thin", "dry", "tight"],
     ["breaks", "electro", "idm"], ["mixdown", "transition"], 2, "corrective",
     "Two narrow 60 dB notches at 50 and 100 Hz for mains hum and its first harmonic; fine knobs tune them onto a drifting hum."),
    ("Peak Hunt", {"Low cut": 60, "Band 1 freq": 2500, "Band 1 depth": 12, "Band 1 width": 18, "Band 1 type": "Peak", "Band 2 freq": 2500,
                   "Band 2 depth": 40, "Band 2 width": 18, "Band 2 in": 0}, ["tight", "clean", "transparent"],
     ["techno", "house", "minimal"], ["mixdown", "intro"], 2, "corrective",
     "Search mode: band 1 is a narrow 12 dB peak to sweep until the whistle jumps out; band 2 is the matching 40 dB notch, switched out."),
    ("Vocal Clean Up", {"Low cut": 80, "Band 1 freq": 575, "Band 1 depth": 6, "Band 1 width": 2, "Band 2 freq": 3800, "Band 2 depth": 4, "Band 2 width": 2,
                        "High cut": 14000}, ["bright", "airy", "clean"],
     ["house", "disco", "progressive"], ["build", "drop"], 3, "tonal",
     "Low cut at 80 Hz, a wide 6 dB notch on the boxy 575 Hz and a wide 4 dB notch on the harsh 3.8 kHz; the rest stays put."),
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
            if kname.endswith("depth"):
                v = v / TIEFE_MAX[wert[kname.replace("depth", "type")]]   # the depth knob is a share of the travel of the type
            elif kname.endswith("type"):
                v = {"Notch": 0, "Peak": 1}[v]
            werte[f"knob{nr}"] = position(reglers[nr], v)
        doc = {
            "schema": 1, "name": f"Notch Set / {name}", "geraet_typ": "instrument", "geraet": "baukasten", "graph": GRAPH,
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
