#!/usr/bin/env python3
"""Writes the three factory presets of the Channel Strip XL (fx-kanalzug-gross) into ui/presets/factory/modular/.
Settings are given in physical units (dB, Hz, ms, ratio, 0/1 for the switches) and turned into knob positions with the ranges of the
graph in demos/. A value ("pos", p) names the knob position itself: the delay time with Tempo sync on (it picks one of eight note
lengths), the feedback destination (the centre of its quarter) and the fractions of the Detune section. A knob a preset does not name
stays at the flat strip: compressor and EQ on, everything else off, every band at its default frequency and 0 dB.
Usage:  python3 build_channel_strip_gross_presets.py   then   node ui/presets/tool.ts bauen   (from djk/) to regenerate presets/register.json.
"""
import json
import math
import pathlib

HIER = pathlib.Path(__file__).parent
AUS = HIER.parent.parent / "ui" / "presets" / "factory" / "modular"
DATUM = "2026-12-05T00:00:00.000Z"
TITEL = "Channel Strip XL"
GRAPH = "fx-kanalzug-gross"
SIXTEENTEL = [1, 2, 3, 4, 6, 8, 12, 16]


def knopf_von(k, wert):
    """Inverse of the regler mapping (centre value at 0.5, each half linear or geometric)."""
    if isinstance(wert, tuple):
        return wert[1]
    lo, hi, log = k["min"], k["max"], bool(k.get("log"))
    mitte = k.get("mitte", (lo + hi) / 2 if not log else math.sqrt(lo * hi))
    if wert == mitte:
        return 0.5
    von, bis, off = (lo, mitte, 0.0) if wert < mitte else (mitte, hi, 0.5)
    t = math.log(wert / von) / math.log(bis / von) if log else (wert - von) / (bis - von)
    return round(off + 0.5 * min(max(t, 0.0), 1.0), 4)


def note(sechzehntel):
    """knob position of a note length (in sixteenths) on the time knob while Tempo sync is on"""
    return ("pos", round((SIXTEENTEL.index(sechzehntel) + 0.5) / 8, 4))


def ziel(i):
    """knob position of the feedback destination i (0 Input, 1 Gate, 2 Comp, 3 Squash)"""
    return ("pos", (i + 0.5) / 4)


def fb(anteil):
    """knob position of a feedback amount on the -0.475 .. 0.475 range (one line; the two lines add up in the loop)"""
    return ("pos", round((anteil / 0.475 + 1) / 2, 4))


# the flat strip, by knob name
FLACH = {
    "Input gain": 0, "Invert phase": 0, "Gate on": 0, "Gate threshold": -40, "Gate release": 100,
    "Comp on": 1, "Comp threshold": -24, "Comp ratio": 4.0, "Comp attack": 10, "Comp release": 120, "Comp makeup": 0,
    "Saturate": 0, "De-ess on": 0, "De-ess freq": 6500,
    "Squash on": 0, "Squash threshold": -20, "Squash ratio": 4.0, "Squash attack": 3, "Squash release": 80, "Squash makeup": 0,
    "Bass cut": 20, "EQ on": 1,
    "Band 1 on": 1, "Band 1 freq": 100, "Band 1 gain": 0, "Band 1 Q": 0.707,
    "Band 2 on": 1, "Band 2 freq": 400, "Band 2 gain": 0, "Band 2 Q": 1.0,
    "Band 3 on": 1, "Band 3 freq": 2000, "Band 3 gain": 0, "Band 3 Q": 1.0,
    "Band 4 on": 1, "Band 4 freq": 6000, "Band 4 gain": 0, "Band 4 Q": 1.0,
    "Band 5 on": 1, "Band 5 freq": 10000, "Band 5 gain": 0, "Band 5 Q": 0.707,
    "Detune on": 0, "Detune size": 0.3, "Detune width": 1.0, "Detune depth": 0.0, "Detune mix": 0.5,
    "Delays on": 0, "Delay L time": 250, "Delay R time": 375, "Delay L level": -12, "Delay R level": -12,
    "Delay L feedback": ("pos", 0.5), "Delay R feedback": ("pos", 0.5), "Delay L pan": -0.7, "Delay R pan": 0.7,
    "Tempo sync": 0, "Tempo": 120, "Feedback to": ziel(0), "Output gain": 0, "Transformer": 0,
}

# (name, changes to the flat strip, charakter, genre, einsatz, energie, text up to 160 characters)
PRESETS = [
    ("Vocal Throw",
     {"Comp threshold": -24, "Comp ratio": 3, "Comp makeup": 3, "De-ess on": 1, "De-ess freq": 6500,
      "Band 1 freq": 100, "Band 1 gain": -4, "Band 3 freq": 3000, "Band 3 gain": 2.5, "Band 5 freq": 10000, "Band 5 gain": 2,
      "Delays on": 1, "Tempo sync": 1, "Tempo": 120, "Delay L time": note(4), "Delay R time": note(6),
      "Delay L level": -14, "Delay R level": -18, "Delay L feedback": fb(0.45), "Delay R feedback": fb(0.35),
      "Delay L pan": -0.6, "Delay R pan": 0.6, "Feedback to": ziel(2), "Transformer": 0.2},
     ["clean", "smooth", "wide"], ["house", "deep_house", "progressive"], ["mixdown", "build"], 2,
     "Compressor 3:1, de-esser, presence lift; quarter and dotted eighth delays at 120 BPM, feedback through the compressor so the repeats duck under the voice."),
    ("Drum Smash",
     {"Gate on": 1, "Gate threshold": -48, "Gate release": 60,
      "Comp threshold": -18, "Comp ratio": 3, "Comp attack": 20, "Comp release": 90, "Saturate": 1,
      "Squash on": 1, "Squash threshold": -30, "Squash ratio": 20, "Squash attack": 1.5, "Squash release": 120, "Squash makeup": 10,
      "Bass cut": 150, "Band 1 freq": 60, "Band 1 gain": 2, "Band 2 freq": 350, "Band 2 gain": -3, "Band 5 freq": 12000, "Band 5 gain": 2,
      "Transformer": 0.5},
     ["punchy", "thick", "dirty"], ["breaks", "dnb", "techno"], ["drop", "mixdown"], 4,
     "Gate at -48 dB, 3:1 compression, then the heavy compressor at 20:1 with the bass cut at 150 Hz, +10 dB make-up and Saturate: a loud, dense drum room."),
    ("Wide Bass",
     {"Comp threshold": -20, "Comp ratio": 5, "Comp attack": 5, "Comp release": 150, "Comp makeup": 2,
      "Band 1 freq": 50, "Band 1 gain": 2, "Band 2 freq": 250, "Band 2 gain": -4, "Band 2 Q": 1.5, "Band 5 freq": 5000, "Band 5 gain": -5,
      "Detune on": 1, "Detune size": 0.5, "Detune width": 0.9, "Detune depth": 0.3, "Detune mix": 0.4, "Transformer": 0.4},
     ["thick", "wide", "deep"], ["techno", "deep_house", "dnb"], ["drop", "mixdown"], 3,
     "5:1 compression, +2 dB at 50 Hz, 4 dB out of the mud at 250 Hz, then a detune of 15 cents with width 90 % and 40 % mix: a bass line that fills the stereo field."),
]


def slug(name):
    return name.lower().replace(" ", "-")


def main():
    g = json.load(open(HIER / "demos" / f"{GRAPH}.json"))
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
            "schema": 1, "name": f"{TITEL} / {name}", "geraet_typ": "instrument", "geraet": "baukasten", "graph": GRAPH,
            "werte": {f"knob{namen[n]}": knopf_von(erste[namen[n]], v) for n, v in sorted(werte.items(), key=lambda a: namen[a[0]])},
            "beschreibung": {"art": "compressor", "unterart": "channel", "charakter": charakter, "genre": genre, "einsatz": einsatz,
                             "energie": energie, "text": text},
            "tags": [GRAPH],
            "notiz": "Set by the knob ranges of the graph, not yet heard (2026-12-05).",
            "angelegt": DATUM, "geaendert": DATUM,
        }
        (AUS / f"{GRAPH}-{slug(name)}.preset.json").write_text(json.dumps(d, indent=1, ensure_ascii=False) + "\n")
        print("wrote", name)


if __name__ == "__main__":
    main()
