#!/usr/bin/env python3
"""Writes the three factory presets of the Time Align device `fx-zeitausgleich` into ui/presets/factory/modular/.

    python3 build_zeitausgleich_presets.py     # writes ../../ui/presets/factory/modular/fx-zeitausgleich-*.preset.json

Each preset gives its knobs in physical units (Coarse ms, Fine us, Invert 0/1, Time ms, Samples, Distance m); the file holds the knob positions 0..1,
computed with the inverse of the knob law of the graph, read from the demo graph. The Invert knob runs from factor 1 to factor -1, so its position is
the 0/1 value itself.
Usage afterwards (from djk/): node ui/presets/tool.ts bauen   # regenerates register.json; the coordinator does that once per wave.
"""
import json
import pathlib

HIER = pathlib.Path(__file__).resolve().parent
ZIEL = HIER.parents[1] / "ui" / "presets" / "factory" / "modular"
GRAPH = "fx-zeitausgleich"
NOTIZ = "Set by the knob ranges of the graph (2026-12-05); auditioned by the owner 2026-12-16 (Hoerbank)."
DATUM = "2026-12-05T00:00:00.000Z"


def position(k, v):
    lo, hi, mid = k["min"], k["max"], k.get("mitte")
    if mid is None:
        t = (v - lo) / (hi - lo)
    else:
        t = 0.5 + 0.5 * (v - mid) / (hi - mid) if (v - mid) * (hi - mid) >= 0 else 0.5 * (v - lo) / (mid - lo)
    assert -1e-3 <= t <= 1 + 1e-3, (k["nr"], v)
    return round(min(max(t, 0.0), 1.0), 4) + 0.0


START = {"Coarse": 0, "Fine": 0, "Invert": 0, "Time": 0, "Samples": 0, "Distance": 0}

# (name, changes against START, charakter, genre, einsatz, energie, unterart, text)
PRESETS = [
    ("Far Cab Mic", {"Distance": -0.3, "Fine": -12}, ["tight", "thick", "clean"],
     ["techno", "electro", "breaks"], ["mixdown", "drop"], 2, "phase",
     "Pulls a far cab mic 0.3 m (0.87 ms) forward; the close mic track needs a Time Align at 0 too, or the pair stays 10.25 ms apart and combs."),
    ("Kick In Out", {"Coarse": -0.25, "Invert": 1}, ["punchy", "tight", "dry"],
     ["techno", "house", "tech_house"], ["mixdown", "drop"], 3, "phase",
     "Kick in and out: outside mic turned over and pulled 0.25 ms forward; the inside mic track needs a Time Align at 0 too, so both carry the lead."),
    ("Phase Hunt", {"Coarse": -1.5, "Invert": 1}, ["thin", "dry", "metallic"],
     ["breaks", "idm", "electro"], ["transition", "intro"], 2, "phase",
     "Search setting: polarity over, 1.5 ms forward; sweep Coarse and Fine for the deepest null, then Invert off; the other track needs a Time Align at 0."),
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
            werte[f"knob{nr}"] = float(v) if kname == "Invert" else position(reglers[nr], v)
        doc = {
            "schema": 1, "name": f"Time Align / {name}", "geraet_typ": "instrument", "geraet": "baukasten", "graph": GRAPH,
            "werte": dict(sorted(werte.items(), key=lambda kv: int(kv[0][4:]))),
            "beschreibung": {"art": "utility", "unterart": unterart, "charakter": charakter, "genre": genre, "einsatz": einsatz,
                             "energie": energie, "text": text},
            "tags": [GRAPH], "notiz": NOTIZ, "angelegt": DATUM, "geaendert": DATUM,
        }
        datei = ZIEL / f"{GRAPH}-{name.lower().replace(' ', '-')}.preset.json"
        datei.write_text(json.dumps(doc, indent=1, ensure_ascii=False) + "\n")
        print("wrote", datei.name)


if __name__ == "__main__":
    schreibe()
