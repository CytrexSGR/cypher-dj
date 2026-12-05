#!/usr/bin/env python3
"""Writes the three factory presets of the Cypher Diatonic Four device (fx-diatonik-vier) into ui/presets/factory/modular/.
Settings are given in physical units and turned into knob positions with the ranges of the graph in demos/.
Usage:  python3 build_diatonik_vier_presets.py   then   node ui/presets/tool.ts bauen   (from djk/) to regenerate presets/register.json.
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


def satz(stimmen, key=0, source=0, scale=0, mix=0.6, loop_delay=500, loop_fb=0.0, zufall=0.2, tempo=120, tune=0, glide=20, xfade=30):
    """stimmen: four (interval in scale steps, level dB, pan, delay ms, feedback, cents)"""
    w = {"Input": 0.0, "Output": 0.0, "Mix": mix, "Loop Delay": loop_delay, "Loop Feedback": loop_fb, "Randomize": zufall, "Key": key,
         "Scale": scale, "Source": source, "Tempo": tempo, "Master Tune": tune, "Glide": glide, "Crossfade": xfade}
    for v in range(1, 5):
        iv, lv, pn, dl, fb, ct = stimmen[v - 1]
        w.update({f"Interval {v}": iv, f"Level {v}": lv, f"Pan {v}": pn, f"Delay {v}": dl, f"Feedback {v}": fb, f"Cents {v}": ct})
    return w


# device -> (art, unterart, [(name, {knob name: physical value}, charakter, genre, einsatz, energie, text)])
P = {
    "fx-diatonik-vier": ("delay", "multitap", [
        ("Diatonic Four / Triad Pad",
         satz([(2, -6, -0.8, 0, 0.0, 0), (4, -6, 0.8, 30, 0.0, 6), (7, -8, -0.4, 60, 0.0, -6), (-3, -8, 0.4, 90, 0.0, 0)],
              mix=0.55, zufall=0.4, xfade=40),
         ["warm", "wide", "smooth"], ["ambient", "house"], ["intro", "breakdown", "build"], 2,
         "A C major triad from one note: third, fifth, octave and fourth below, panned wide a few milliseconds apart, slightly out of tune with each other."),
        ("Diatonic Four / Cascade Arp",
         satz([(2, -4, -0.5, 250, 0.55, 0), (4, -8, 0.5, 500, 0.4, 0), (7, -10, -0.3, 375, 0.35, 0), (0, -12, 0.3, 125, 0.3, 0)],
              key=0, scale=1, mix=0.5, zufall=0.0, glide=40),
         ["tight", "bright", "evolving"], ["trance", "techno", "progressive"], ["build", "drop"], 4,
         "C minor voices a sixteenth, an eighth, a dotted eighth and a quarter note apart at 120 BPM; each repeat is shifted again and climbs through the scale."),
        ("Diatonic Four / Dorian Echo",
         satz([(-7, -4, -0.6, 0, 0.0, 0), (-4, -8, 0.6, 90, 0.0, 0), (2, -8, -0.3, 180, 0.0, 0), (5, -10, 0.3, 270, 0.0, 0)],
              key=2, source=2, scale=2, mix=0.45, loop_delay=750, loop_fb=0.4, zufall=0.5, tempo=90, glide=80),
         ["dark", "deep", "evolving"], ["downtempo", "ambient"], ["breakdown", "outro"], 2,
         "Dorian on D at 90 BPM: an octave and a fifth below, a third and a fourth above, repeated by a loop echo that follows the tempo."),
    ]),
}


def slug(name):
    return name.lower().replace(" / ", "-").replace(" ", "-")


def main():
    for geraet, (art, unterart, liste) in P.items():
        g = json.load(open(HIER / "demos" / f"{geraet}.json"))
        reglers = {}
        for k in g["knoten"]:
            if k["art"] == "regler":
                reglers.setdefault(k["nr"], k)      # the first node of a number is the one the panel reads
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
