#!/usr/bin/env python3
"""Writes the three factory presets of the Cypher Patch Bench device (fx-werkbank) into ui/presets/factory/modular/.
Settings are given in physical units and turned into knob positions with the ranges of the graph in demos/.
Usage:  python3 build_werkbank_presets.py   then   node ui/presets/tool.ts bauen   (from djk/) to regenerate presets/register.json.
"""
import json
import math
import pathlib

HIER = pathlib.Path(__file__).parent
AUS = HIER.parent.parent / "ui" / "presets" / "factory" / "modular"
DATUM = "2026-12-05T00:00:00.000Z"


def knopf_von(reglerknoten, wert):
    """Inverse of the regler mapping (centre value at 0.5, each half linear or geometric)."""
    lo, hi, log = reglerknoten["min"], reglerknoten["max"], reglerknoten.get("log") == 1
    mitte = reglerknoten.get("mitte", math.sqrt(lo * hi) if log else (lo + hi) / 2)
    if wert == mitte:
        return 0.5
    von, bis, off = (lo, mitte, 0.0) if wert < mitte else (mitte, hi, 0.5)
    t = math.log(wert / von) / math.log(bis / von) if log else (wert - von) / (bis - von)
    return round(off + 0.5 * min(max(t, 0.0), 1.0), 4)


def satz(d1, fb1, d2, fb2, hc, p1, pd1, p2, pd2, f1, f1t, q, f2, f2t, rate, tiefe, amod, route, mix):
    """one setting: delays (ms, feedback), High Cut, pitch (cent, delay ms), filters (Hz, type 0 low-pass 1 band-pass 2 high-pass), Q, LFO, routing"""
    return {"Mix": mix, "Input": 0.0, "Output": 0.0, "Delay 1": d1, "Feedback 1": fb1, "Delay 2": d2, "Feedback 2": fb2, "High Cut": hc,
            "Pitch 1": p1, "Pitch Delay 1": pd1, "Pitch 2": p2, "Pitch Delay 2": pd2, "Filter 1": f1, "Filter Q": q, "Filter 2": f2,
            "LFO Rate": rate, "LFO Depth": tiefe, "Amp Mod": amod, "Routing": route, "Filter 1 Type": f1t, "Filter 2 Type": f2t}


# device -> [(name, {knob name: physical value}, art, unterart, charakter, genre, einsatz, energie, text)]
P = {
    "fx-werkbank": [
        ("Patch Bench / Fifth Echo Chain",
         satz(240, 0.5, 480, 0.35, 6000, 700, 0, 1200, 0, 4000, 0, 1.0, 12000, 0, 0.3, 0.15, 0.0, 0, 0.4),
         "delay", "multitap", ["bright", "airy", "evolving"], ["trance", "progressive", "ambient"], ["build", "breakdown"], 3,
         "Echoes a fifth up, then an octave above those, each pass through a high cut; a slow LFO moves the first filter and the first shifter."),
        ("Patch Bench / Detune Doubler",
         satz(18, 0.0, 31, 0.0, 18000, 9, 0, -9, 0, 12000, 0, 0.7, 12000, 0, 0.4, 0.1, 0.0, 1, 0.5),
         "modulation", "chorus", ["wide", "smooth", "bright"], ["house", "progressive", "electro"], ["mixdown", "build"], 2,
         "Split into two short branches, nine cents up and nine down, 18 and 31 ms apart: a wide doubler that thickens a single voice."),
        ("Patch Bench / Filtered Rhythm Delay",
         satz(120, 0.7, 240, 0.45, 4000, 0, 0, 0, 0, 1200, 1, 3.0, 12000, 0, 0.25, 0.5, 0.5, 0, 0.45),
         "delay", "tape", ["dark", "evolving", "thick"], ["techno", "dubstep", "downtempo"], ["build", "breakdown"], 4,
         "Sixteenth and eighth note echoes at 125 BPM through a band-pass that an LFO sweeps and gates; the feedback and a 4 kHz high cut darken the tail."),
    ],
}


def slug(name):
    return name.lower().replace(" / ", "-").replace(" ", "-")


def main():
    for geraet, liste in P.items():
        g = json.load(open(HIER / "demos" / f"{geraet}.json"))
        reglers = {}
        for k in g["knoten"]:
            if k["art"] == "regler":
                reglers.setdefault(k["nr"], k)      # the first node of a number is the one the panel reads
        namen = {v: int(k) for k, v in g["regler_namen"].items()}
        for name, werte, art, unterart, charakter, genre, einsatz, energie, text in liste:
            assert len(text) <= 160, (name, len(text))
            assert set(werte) == set(namen), (name, set(namen) ^ set(werte))
            d = {
                "schema": 1, "name": name, "geraet_typ": "instrument", "geraet": "baukasten", "graph": geraet,
                "werte": {f"knob{namen[n]}": knopf_von(reglers[namen[n]], v) for n, v in werte.items()},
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
