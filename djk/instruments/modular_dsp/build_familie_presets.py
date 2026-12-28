#!/usr/bin/env python3
"""Writes the factory presets of the `stromsvf` family in Mono Synth and Neuro Bass (Part 2 of the LOWLINE plan, spec 5).

    python3 build_familie_presets.py [--ziel <folder>]     # default ../../ui/presets/factory/modular
    Then rebuild the register: node ../../ui/presets/tool.ts bauen

Every preset sets the family switch (Mono k64, Neuro k58) to position 1, "Current", and gives the knobs that make its sound; every other
knob starts at the graph's default (the page and `lautheit` do the same for the knobs a preset does not carry). Values are written as
knob positions 0..1: `nat` turns a value in the unit of the knob's range into its position, `sel` a selector index. The knobs the family
reads as plain positions (cutoff, resonance, sub level, drive mix) are given as positions. The situations are those of spec 5; where the
synth has no knob for one, the nearest one is used and the text says so: neither synth has an audio-rate LFO (Mono tops out at 40 Hz,
Neuro at 20 Hz), a detune of the stromsvf chain lives in the second oscillator, and Neuro has no accent knob, so its accent is velocity.
Level: neither synth has a volume knob. Each preset is set to the loudness target of `lautheit.json` (window +-1.5 dB, measured with
`lautheit_tabelle --presets`) through the knobs that belong to its sound; the figures are in the commit message of the change.
The amp sustain of the pluck presets (Short Env) stays low, so Mono Short Env sits 3.6 dB under the target and has an `ausnahmen` entry.
"""
import argparse
import json
import math
import pathlib

HIER = pathlib.Path(__file__).resolve().parent
ZIEL = HIER.parents[1] / "ui" / "presets" / "factory" / "modular"
DATUM = "2026-12-08T00:00:00.000Z"
NOTIZ = "Measured by level on render (2026-12-08); auditioned by the owner 2026-12-16 (Hoerbank)."

SCHALTER = {"synth-mono": 64, "synth-neuro": 58}   # the family switch knob of each graph (patch_familie.py)


def bereiche(graph):
    """{knob number: (min, max, log)} of the regler node that gives a knob its range; a knob with several different ranges is absent."""
    d = json.loads((HIER / "demos" / f"{graph}.json").read_text(encoding="utf-8"))
    r = {}
    for n in d["knoten"]:
        if n["art"] == "regler" and "min" in n and "max" in n:
            r.setdefault(n["nr"], set()).add((n["min"], n["max"], bool(n.get("log"))))
    return {nr: next(iter(s)) for nr, s in r.items() if len(s) == 1}


def nat(bereich, nr, wert):
    """Position 0..1 of `wert` (the unit of the knob's range) on knob `nr`."""
    lo, hi, log = bereich[nr]
    assert lo <= wert <= hi, (nr, wert, lo, hi)
    return math.log(wert / lo) / math.log(hi / lo) if log else (wert - lo) / (hi - lo)


def sel(i, n):
    """Position of option `i` of a selector with `n` options."""
    assert 0 <= i < n
    return i / (n - 1)


MN = bereiche("synth-mono")
NE = bereiche("synth-neuro")


def mn(nr, wert):
    return nat(MN, nr, wert)


def ne(nr, wert):
    return nat(NE, nr, wert)


# graph, name, {knob: position}, (art, unterart, charakter, genre, einsatz, energie), text (160 characters at most)
P = [
    ("synth-mono", "Mono Current Deep Saw",
     {14: sel(1, 3), 8: 0.15, 9: 0.8, 1: 0.3, 2: 0.2, 3: mn(3, 24), 4: mn(4, 0.25), 20: mn(20, 1.2), 21: 0.517},
     ("bass", "sub", ["deep", "dark", "smooth"], ["deep_house", "techno"], ["drop", "mixdown"], 3),
     "Current filter, a saw with the diode-pump sub under it and the cutoff nearly closed: a round, dark low end that holds a long note."),
    ("synth-mono", "Mono Current Full Reso",
     {14: sel(1, 3), 8: 0.1, 9: 0.2, 1: 0.3, 2: 0.92, 3: mn(3, 40), 4: mn(4, 0.3), 20: mn(20, 0.8), 21: 0.353},
     ("bass", "acid", ["aggressive", "tight", "thin"], ["acid", "techno"], ["drop", "build"], 4),
     "Current filter with the resonance almost at its limit: the corner whistles on every note and the envelope sweeps it through the saw."),
    ("synth-mono", "Mono Current Drive Half",
     {14: sel(1, 3), 8: 0.1, 9: 0.3, 1: 0.5, 2: 0.35, 3: mn(3, 36), 4: mn(4, 0.2), 20: mn(20, 1.0), 21: 0.452, 30: 0.5},
     ("bass", "analog", ["dirty", "thick", "punchy"], ["techno", "house"], ["drop", "mixdown"], 4),
     "Current filter and the Out drive knob at half: half of the signal goes through the input clamp, the peaks grow edges, the rest stays clean."),
    ("synth-mono", "Mono Current Fast LFO",
     {14: sel(1, 3), 8: 0.1, 9: 0.3, 1: 0.45, 2: 0.4, 3: mn(3, 24), 4: mn(4, 0.3), 20: mn(20, 1.0), 21: 0.457,
      24: mn(24, 30.0), 25: sel(3, 5), 26: mn(26, 12.0)},
     ("bass", "fm", ["metallic", "dirty", "evolving"], ["electro", "idm"], ["drop", "transition"], 4),
     "Current filter with the LFO at 30 Hz, the top of its range, as a square on the cutoff: a buzzing growl that follows the key (no audio rate here)."),
    ("synth-mono", "Mono Current Detune",
     {14: sel(1, 3), 15: sel(0, 3), 8: 0.5, 11: mn(11, 12.0), 9: 0.4, 1: 0.45, 2: 0.25, 3: mn(3, 30), 4: mn(4, 0.3), 20: mn(20, 1.4), 21: 0.55},
     ("bass", "reese", ["wide", "thick", "warm"], ["deep_house", "house"], ["drop", "breakdown"], 3),
     "Current filter on two saws, the second 12 cent apart: a slow beating shimmer around the note with the diode-pump sub underneath."),
    ("synth-mono", "Mono Current Short Env",
     {14: sel(2, 3), 8: 0.1, 9: 1.0, 1: 0.7, 2: 0.35, 3: mn(3, 60), 4: mn(4, 0.08), 20: mn(20, 0.25), 21: 0.3, 23: 0.0},
     ("bass", "pluck", ["tight", "punchy", "dry"], ["techno", "tech_house"], ["drop"], 4),
     "Current filter with both envelopes short and the amp sustain low: a clipped pulse pluck with a quick filter snap, made for eighth notes."),
    ("synth-mono", "Mono Current Accent",
     {14: sel(1, 3), 8: 0.1, 9: 0.2, 1: 0.3, 2: 0.6, 3: mn(3, 50), 4: mn(4, 0.2), 20: mn(20, 0.7), 21: 0.748, 19: 1.0, 30: 0.2},
     ("bass", "acid", ["aggressive", "punchy", "tight"], ["acid", "techno"], ["drop", "build"], 5),
     "Current filter with Accent at the top: an accented note is louder and opens the filter further, with a little clamp drive for the edge."),
    ("synth-mono", "Mono Current Drone",
     {14: sel(1, 3), 15: sel(0, 3), 8: 0.3, 11: mn(11, 6.0), 9: 0.15, 1: 0.16, 2: 0.3, 3: mn(3, 12), 4: 1.0, 20: 1.0, 21: 1.0, 22: 1.0,
      24: mn(24, 0.15), 25: sel(1, 5), 26: mn(26, 12.0)},
     ("bass", "sub", ["deep", "dark", "evolving"], ["ambient", "downtempo"], ["intro", "breakdown"], 2),
     "Current filter on long notes: amp decay and release at their maximum, the sustain open, a slow LFO on the cutoff and a little detune."),

    ("synth-neuro", "Neuro Current Deep Saw",
     {24: 0.5, 8: 0.8, 1: 0.3, 9: 0.2, 10: 0.35, 14: sel(1, 3), 26: ne(26, 2.0), 27: 0.586},
     ("bass", "sub", ["deep", "dark", "smooth"], ["deep_house", "techno"], ["drop", "mixdown"], 3),
     "Current filter, a saw with the diode-pump sub under it and the cutoff nearly closed: a round, dark low end that holds a long note."),
    ("synth-neuro", "Neuro Current Full Reso",
     {24: 0.5, 8: 0.2, 1: 0.3, 9: 0.92, 10: 0.6, 14: sel(1, 3), 26: ne(26, 1.0), 27: 0.867},
     ("bass", "acid", ["aggressive", "tight", "thin"], ["acid", "techno"], ["drop", "build"], 4),
     "Current filter with the resonance almost at its limit: the corner whistles on every note and the envelope sweeps it through the saw."),
    ("synth-neuro", "Neuro Current Drive Half",
     {24: 0.5, 8: 0.3, 1: 0.5, 9: 0.35, 10: 0.5, 14: sel(0, 3), 59: 0.5, 26: ne(26, 1.0), 27: 0.7},
     ("bass", "analog", ["dirty", "thick", "punchy"], ["techno", "house"], ["drop", "mixdown"], 4),
     "Current filter and the Clamp drive knob at half: half of the signal goes through the input clamp, the peaks grow edges, the rest stays clean."),
    ("synth-neuro", "Neuro Current Fast LFO",
     {24: 0.5, 8: 0.637, 1: 0.45, 9: 0.4, 10: 0.4, 14: sel(1, 3), 26: ne(26, 1.0), 27: 0.8,
      32: ne(32, 18.0), 33: sel(3, 4), 35: sel(0, 5), 36: 0.85},
     ("bass", "fm", ["metallic", "dirty", "evolving"], ["electro", "idm"], ["drop", "transition"], 4),
     "Current filter with LFO 2 at 18 Hz, the top of its range, as a square on the cutoff: a buzzing growl that follows the key (no audio rate here)."),
    ("synth-neuro", "Neuro Current Detune",
     {24: 0.5, 6: ne(6, 20.0), 28: 0.5, 31: ne(31, 12.0), 8: 0.696, 1: 0.45, 9: 0.25, 10: 0.4, 14: sel(1, 3), 26: ne(26, 1.4), 27: 1.0},
     ("bass", "reese", ["wide", "thick", "warm"], ["deep_house", "house"], ["drop", "breakdown"], 3),
     "Current filter on two detuned oscillators, 20 and 12 cent: a slow beating shimmer around the note with the diode-pump sub underneath."),
    ("synth-neuro", "Neuro Current Short Env",
     {24: 0.5, 8: 1.0, 1: 1.0, 9: 0.35, 10: 0.75, 14: sel(0, 3), 26: ne(26, 0.35), 27: 0.3},
     ("bass", "pluck", ["tight", "punchy", "dry"], ["techno", "tech_house"], ["drop"], 4),
     "Current filter with both envelopes short and the amp sustain low: a clipped pluck with a quick filter snap, made for eighth notes."),
    ("synth-neuro", "Neuro Current Accent",
     {24: 0.5, 8: 0.2, 1: 0.563, 9: 0.6, 10: 0.7, 14: sel(0, 3), 26: ne(26, 0.7), 27: 1.0, 38: 1.0, 39: 0.75, 59: 0.2},
     ("bass", "acid", ["aggressive", "punchy", "tight"], ["acid", "techno"], ["drop", "build"], 5),
     "Current filter with velocity as the accent: a hard note is louder and opens the filter further (Neuro has no accent knob), a little clamp drive."),
    ("synth-neuro", "Neuro Current Drone",
     {24: 0.5, 31: ne(31, 6.0), 28: 0.3, 8: 0.799, 1: 0.25, 9: 0.3, 10: 0.2, 14: 1.0, 26: 1.0, 27: 1.0, 22: 1.0,
      32: ne(32, 0.15), 33: sel(2, 4), 35: sel(0, 5), 36: 0.75},
     ("bass", "sub", ["deep", "dark", "evolving"], ["ambient", "downtempo"], ["intro", "breakdown"], 2),
     "Current filter on long notes: amp decay and release at their maximum, the sustain open, a slow LFO on the cutoff and a little detune."),
]


# reworked by hand after the listening bench (359ce3154): the shipped file is the source, the table above holds the values before it
REWORKED = ("mono-current-deep-saw", "mono-current-detune", "neuro-current-drive-half")


def schreibe(ziel):
    ziel = pathlib.Path(ziel)
    ziel.mkdir(parents=True, exist_ok=True)
    for graph, name, ue, (art, unter, char, genre, eins, en), text in P:
        assert len(text) <= 160, (name, len(text))
        werte = dict(ue)
        werte[SCHALTER[graph]] = 1.0
        assert all(0.0 <= v <= 1.0 for v in werte.values()), name
        doc = {"schema": 1, "name": name, "geraet_typ": "instrument", "geraet": "baukasten", "graph": graph,
               "werte": {f"knob{nr}": round(werte[nr], 4) for nr in sorted(werte)},
               "beschreibung": {"art": art, "unterart": unter, "charakter": char, "genre": genre, "einsatz": eins, "energie": en, "text": text},
               "tags": [graph, "stromsvf-family"], "notiz": NOTIZ, "angelegt": DATUM, "geaendert": DATUM}
        stamm = name.lower().replace(' ', '-')
        if stamm in REWORKED:
            continue
        datei = ziel / f"{stamm}.preset.json"
        datei.write_text(json.dumps(doc, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    return len(P) - len(REWORKED)


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--ziel", default=str(ZIEL), help="folder of the preset files")
    a = ap.parse_args()
    print(schreibe(a.ziel), "presets in", a.ziel)
