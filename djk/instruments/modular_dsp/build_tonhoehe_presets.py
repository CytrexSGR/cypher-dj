#!/usr/bin/env python3
"""Writes the factory presets of the Cypher Pitch devices (fx-micropitch, fx-harmonizer, fx-shimmer), three each, into
ui/presets/factory/modular/. Settings are given in physical units and turned into knob positions with the ranges of the graphs in demos/.
Usage:  python3 build_tonhoehe_presets.py   then   node ui/presets/tool.ts bauen   (from djk/) to regenerate presets/register.json.
"""
import json
import math
import pathlib

HIER = pathlib.Path(__file__).parent
AUS = HIER.parent.parent / "ui" / "presets" / "factory" / "modular"
DATUM = "2026-12-02T00:00:00.000Z"


def knopf_von(reglerknoten, wert):
    """Inverse of the regler mapping (centre value at 0.5, each half linear or geometric)."""
    lo, hi, log = reglerknoten["min"], reglerknoten["max"], bool(reglerknoten.get("log"))
    mitte = reglerknoten.get("mitte", (lo + hi) / 2 if not log else math.sqrt(lo * hi))
    if wert == mitte:
        return 0.5
    von, bis, off, span = (lo, mitte, 0.0, 0.5) if wert < mitte else (mitte, hi, 0.5, 0.5)
    t = math.log(wert / von) / math.log(bis / von) if log else (wert - von) / (bis - von)
    return round(off + span * min(max(t, 0.0), 1.0), 4)


# device -> (art, unterart, [(name, {knob name: physical value}, charakter, genre, einsatz, energie, text)])
P = {
    "fx-micropitch": ("modulation", "chorus", [
        ("MicroPitch / classic widener", {"Detune": 12, "Delay": 8, "Window": 30, "Wobble": 2, "Mix": 0.5},
         ["wide", "smooth", "subtle"], ["house", "techno", "progressive"], ["mixdown", "intro"], 2,
         "Voices at -12 and +12 cent, 8 ms on the right, 30 ms window, light wobble, mix 50 %; the classic vocal and pad widener."),
        ("MicroPitch / wide detune", {"Detune": 28, "Delay": 18, "Window": 40, "Wobble": 4, "Mix": 0.6},
         ["wide", "thick", "evolving"], ["trance", "progressive", "ambient"], ["drop", "breakdown"], 3,
         "Voices at -28 and +28 cent, 18 ms on the right, 40 ms window, wobble 4 cent, mix 60 %; a broad, slightly seasick unison."),
        ("MicroPitch / tight double", {"Detune": 7, "Delay": 4, "Window": 20, "Wobble": 0, "Mix": 0.4},
         ["tight", "clean", "subtle"], ["tech_house", "minimal", "garage"], ["mixdown"], 2,
         "Voices at -7 and +7 cent, 4 ms on the right, 20 ms window, no wobble, mix 40 %; a tight double that keeps the centre."),
    ]),
    "fx-harmonizer": ("delay", "simple", [
        ("Harmonizer / octave up", {"Pitch": 12, "Fine": 0, "Window": 50, "Delay": 40, "Feedback": 0.3, "Mix": 0.5},
         ["bright", "airy", "wet"], ["techno", "electro"], ["build", "transition"], 3,
         "One octave up, 50 ms window, 40 ms delay, feedback 30 % (repeats climb again), mix 50 %."),
        ("Harmonizer / fifth down", {"Pitch": -7, "Fine": 0, "Window": 80, "Delay": 120, "Feedback": 0.4, "Mix": 0.4},
         ["deep", "dark", "thick"], ["dubstep", "downtempo"], ["breakdown", "drop"], 3,
         "A fifth down, 80 ms window, 120 ms delay, feedback 40 % (repeats sink), mix 40 %; a dark echo that falls away."),
        ("Harmonizer / H910 detune", {"Pitch": 0, "Fine": 18, "Window": 25, "Delay": 12, "Feedback": 0.1, "Mix": 0.5},
         ["metallic", "thin", "wide"], ["electro", "breaks"], ["intro", "transition"], 2,
         "Zero interval with +18 cent fine, 25 ms window, 12 ms delay, feedback 10 %, mix 50 %; the glassy slap of the first harmonizers."),
    ]),
    "fx-shimmer": ("reverb", "shimmer", [
        ("Shimmer / octave bloom", {"Shift": 12, "Feedback": 0.45, "Window": 80, "Damp": 5000, "Mix": 0.4},
         ["airy", "wet", "wide"], ["ambient", "downtempo"], ["breakdown", "intro"], 2,
         "Reverb into +12 st, window 80 ms, feedback 45 %, damp 5 kHz, mix 40 %; each round trip stacks another octave of tail."),
        ("Shimmer / fifth rise", {"Shift": 7, "Feedback": 0.6, "Window": 100, "Damp": 3500, "Mix": 0.5},
         ["bright", "evolving", "wet"], ["ambient", "progressive", "idm"], ["build", "transition"], 3,
         "Reverb into +7 st, window 100 ms, feedback 60 %, damp 3.5 kHz, mix 50 %; the tail climbs by fifths and darkens as it goes."),
        ("Shimmer / dark fall", {"Shift": -12, "Feedback": 0.5, "Window": 120, "Damp": 2500, "Mix": 0.45},
         ["dark", "deep", "wet"], ["ambient", "downtempo", "dubstep"], ["breakdown", "outro"], 2,
         "Reverb into -12 st, window 120 ms, feedback 50 %, damp 2.5 kHz, mix 45 %; the tail sinks an octave each pass."),
    ]),
}


def slug(name):
    return name.lower().replace(" / ", "-").replace(" ", "-")


def main():
    for geraet, (art, unterart, liste) in P.items():
        g = json.load(open(HIER / "demos" / f"{geraet}.json"))
        reglers = {k["nr"]: k for k in g["knoten"] if k["art"] == "regler"}
        namen = {v: int(k) for k, v in g["regler_namen"].items()}
        for name, werte, charakter, genre, einsatz, energie, text in liste:
            assert len(text) <= 160, (name, len(text))
            assert set(werte) == set(namen), (name, werte)
            d = {
                "schema": 1, "name": name, "geraet_typ": "instrument", "geraet": "baukasten", "graph": geraet,
                "werte": {f"knob{namen[n]}": knopf_von(reglers[namen[n]], v) for n, v in werte.items()},
                "beschreibung": {"art": art, "unterart": unterart, "charakter": charakter, "genre": genre, "einsatz": einsatz, "energie": energie, "text": text},
                "tags": [geraet],
                "notiz": "Set by the knob ranges of the graph, not yet heard (2026-12-02).",
                "angelegt": DATUM, "geaendert": DATUM,
            }
            (AUS / f"{geraet}-{slug(name.split(' / ')[1])}.preset.json").write_text(json.dumps(d, indent=1, ensure_ascii=False) + "\n")
            print("wrote", geraet, name)


if __name__ == "__main__":
    main()
