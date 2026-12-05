#!/usr/bin/env python3
"""Writes the three factory presets of the Cypher Diatonic Eight device (fx-diatonik-acht) into ui/presets/factory/modular/.
Settings are given in physical units and turned into knob positions with the ranges of the graph in demos/.
Usage:  python3 build_diatonik_acht_presets.py   then   node ui/presets/tool.ts bauen   (from djk/) to regenerate presets/register.json.
"""
import json
import pathlib

HIER = pathlib.Path(__file__).parent
AUS = HIER.parent.parent / "ui" / "presets" / "factory" / "modular"
DATUM = "2026-12-05T00:00:00.000Z"


def knopf_von(reglerknoten, wert):
    """Inverse of the regler mapping (centre value at 0.5, each half linear)."""
    lo, hi = reglerknoten["min"], reglerknoten["max"]
    mitte = reglerknoten.get("mitte", (lo + hi) / 2)
    if wert == mitte:
        return 0.5
    von, bis, off = (lo, mitte, 0.0) if wert < mitte else (mitte, hi, 0.5)
    return round(off + 0.5 * min(max((wert - von) / (bis - von), 0.0), 1.0), 4)


def satz(stimmen, key=0, source=0, scale=0, mix=0.6, loop_delay=500, loop_fb=0.25, zufall=0.2):
    """stimmen: up to eight (interval in scale steps, level dB, pan, delay ms); the rest stay off at -100 dB"""
    w = {"Input": 0.0, "Output": 0.0, "Mix": mix, "Loop Delay": loop_delay, "Loop Feedback": loop_fb, "Randomize": zufall,
         "Key": key, "Scale": scale, "Source": source}
    for v in range(1, 9):
        iv, lv, pn, dl = stimmen[v - 1] if v <= len(stimmen) else (0, -100, 0.0, 0)
        w.update({f"Interval {v}": iv, f"Level {v}": lv, f"Pan {v}": pn, f"Delay {v}": dl})
    return w


# device -> (art, unterart, [(name, {knob name: physical value}, charakter, genre, einsatz, energie, text)])
P = {
    "fx-diatonik-acht": ("delay", "multitap", [
        ("Diatonic Eight / Choir Stack",
         satz([(2, -6, -0.8, 0), (4, -6, 0.8, 40), (7, -8, -0.4, 80), (-3, -8, 0.4, 120), (9, -12, -0.9, 160), (-7, -12, 0.9, 200),
               (11, -14, -0.2, 240), (14, -14, 0.2, 280)], mix=0.55, loop_delay=0, loop_fb=0, zufall=0.35),
         ["warm", "wide", "smooth"], ["ambient", "house"], ["intro", "breakdown", "build"], 2,
         "Eight voices stacked in C major from the third up to two octaves above, panned wide and a few tens of milliseconds apart: a pad from one note."),
        ("Diatonic Eight / Rhythm Arp",
         satz([(0, -3, 0.0, 0), (2, -6, -0.5, 125), (4, -6, 0.5, 250), (7, -6, -0.5, 375), (4, -9, 0.5, 500), (2, -9, -0.5, 625),
               (4, -12, 0.5, 750), (7, -12, -0.5, 875)], key=0, scale=1, mix=0.5, loop_delay=1000, loop_fb=0.3, zufall=0.0),
         ["tight", "bright", "evolving"], ["trance", "techno", "progressive"], ["build", "drop"], 4,
         "A one-bar arpeggio in C minor: the voices step through the chord every 125 ms and a one-second loop echo repeats the figure without shifting it again."),
        ("Diatonic Eight / Dorian Shadows",
         satz([(-7, -4, -0.6, 0), (-4, -8, 0.6, 90), (2, -8, -0.3, 180), (-2, -10, 0.3, 270), (4, -12, -0.9, 360), (5, -12, 0.9, 450)],
              key=2, source=2, scale=2, mix=0.45, loop_delay=750, loop_fb=0.35, zufall=0.5),
         ["dark", "deep", "evolving"], ["downtempo", "ambient"], ["breakdown", "outro"], 2,
         "Dorian on D: voices an octave and a fifth below, a third and a sixth above, drifting a little out of tune and echoing in a loop of 750 ms."),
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
