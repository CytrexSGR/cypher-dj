#!/usr/bin/env python3
"""Writes the three factory presets of the Filter Voices device (fx-filterstimmen) into ui/presets/factory/modular/.
Settings are given in physical units (ms, Hz, Q, dB, semitones, 0..1, -1..1, the filter type index 0..4) and turned into knob positions
with the ranges of the graph in demos/. A knob the preset does not name stays at the device start: Mix 0.5, times 250/500/750/1000 ms,
frequencies 250/500/1000/2000 Hz, Q 4, level -6 dB, Delay scale 1, no frequency offset, Q scale 1, Pan +1 (full width), feedback 500 ms at
0.25, input and output 0 dB, band pass.
Usage:  python3 build_filterstimmen_presets.py   then   node ui/presets/tool.ts bauen   (from djk/) to regenerate presets/register.json.
"""
import json
import math
import pathlib

HIER = pathlib.Path(__file__).parent
AUS = HIER.parent.parent / "ui" / "presets" / "factory" / "modular"
DATUM = "2026-12-05T00:00:00.000Z"
TITEL = "Filter Voices"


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
START = {"Mix": 0.5, "Delay scale": 1, "Frequency offset": 0, "Q scale": 1, "Pan": 1, "Feedback time": 500, "Feedback": 0.25,
         "Input level": 0, "Output level": 0,
         "Time 1": 250, "Time 2": 500, "Time 3": 750, "Time 4": 1000,
         "Frequency 1": 250, "Frequency 2": 500, "Frequency 3": 1000, "Frequency 4": 2000,
         "Q 1": 4, "Q 2": 4, "Q 3": 4, "Q 4": 4, "Level 1": -6, "Level 2": -6, "Level 3": -6, "Level 4": -6, "Filter type": 0}

# (name, changes to the start, art, unterart, charakter, genre, einsatz, energie, text up to 160 characters)
PRESETS = [
    ("Chord Echoes",
     {"Mix": 0.4, "Feedback": 0.3, "Feedback time": 375, "Time 1": 375, "Time 2": 750, "Time 3": 1125, "Time 4": 1500,
      "Frequency 1": 220, "Frequency 2": 261.63, "Frequency 3": 329.63, "Frequency 4": 392, "Q 1": 14, "Q 2": 14, "Q 3": 14, "Q 4": 14,
      "Level 1": -4, "Level 2": -4, "Level 3": -4, "Level 4": -4},
     ("delay", "multitap"), ["wide", "wet", "evolving"], ["deep_house", "downtempo", "ambient"], ["intro", "breakdown"], 2,
     "Four narrow band passes on A, C, E and G, dotted eighths at 120 BPM, repeats fed back through the chord: a drum loop starts to ring as a minor seventh."),
    ("Dub Fade",
     {"Mix": 0.35, "Feedback": 0.55, "Feedback time": 480, "Time 1": 240, "Time 2": 480, "Time 3": 720, "Time 4": 960,
      "Frequency 1": 3200, "Frequency 2": 1600, "Frequency 3": 800, "Frequency 4": 400, "Q 1": 1.2, "Q 2": 1.2, "Q 3": 1.2, "Q 4": 1.2,
      "Filter type": 1},
     ("delay", "dub"), ["dark", "wet", "smooth"], ["downtempo", "techno", "garage"], ["breakdown", "transition"], 3,
     "Low pass echoes at 1/8 to 1/2 notes of 125 BPM, each voice darker than the one before, 55 percent feedback: a dub tail that sinks into the low end."),
    ("Hat Rattle",
     {"Mix": 0.4, "Feedback": 0.35, "Feedback time": 240, "Time 1": 120, "Time 2": 240, "Time 3": 360, "Time 4": 480,
      "Frequency 1": 3000, "Frequency 2": 4500, "Frequency 3": 6000, "Frequency 4": 8000, "Q 1": 10, "Q 2": 10, "Q 3": 10, "Q 4": 10},
     ("delay", "multitap"), ["bright", "tight", "wide"], ["techno", "tech_house", "minimal"], ["build", "transition"], 4,
     "Band passes from 3 to 8 kHz on sixteenth note echoes of 125 BPM, spread over the stereo field: hats and shakers turn into a fast, ringing rattle."),
]


def slug(name):
    return name.lower().replace(" ", "-")


def main():
    g = json.load(open(HIER / "demos" / "fx-filterstimmen.json"))
    erste = {}
    for k in g["knoten"]:
        if k["art"] == "regler":
            erste.setdefault(k["nr"], k)   # the first regler per knob number is the one the panel reads
    namen = {v: int(k) for k, v in g["regler_namen"].items()}
    assert set(START) == set(namen), set(START) ^ set(namen)
    for name, aend, kind, charakter, genre, einsatz, energie, text in PRESETS:
        assert len(text) <= 160, (name, len(text))
        assert set(aend) <= set(START), (name, set(aend) - set(START))
        werte = {**START, **aend}
        d = {
            "schema": 1, "name": f"{TITEL} / {name}", "geraet_typ": "instrument", "geraet": "baukasten", "graph": "fx-filterstimmen",
            "werte": {f"knob{namen[n]}": knopf_von(erste[namen[n]], v) for n, v in sorted(werte.items(), key=lambda a: namen[a[0]])},
            "beschreibung": {"art": kind[0], "unterart": kind[1], "charakter": charakter, "genre": genre, "einsatz": einsatz,
                             "energie": energie, "text": text},
            "tags": ["fx-filterstimmen"],
            "notiz": "Set by the knob ranges of the graph, not yet heard (2026-12-05).",
            "angelegt": DATUM, "geaendert": DATUM,
        }
        (AUS / f"fx-filterstimmen-{slug(name)}.preset.json").write_text(json.dumps(d, indent=1, ensure_ascii=False) + "\n")
        print("wrote", name)


if __name__ == "__main__":
    main()
